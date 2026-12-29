/** SwarmOS's Personal Server (os/files/usr/lib/swarmos/personal-server-run) against the adapter that SWARM uses it with. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { httpsBlobDelete, httpsBlobGet, httpsBlobHead, httpsBlobHealth, httpsBlobPut } from '../httpsBlob';

const PROGRAM = path.resolve('os/files/usr/lib/swarmos/personal-server-run');
const creds = { token: 'a-good-password' };
let folder: string;
let server: ChildProcess;
let url: string;

const freePort = () => new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as AddressInfo;
    probe.close(() => resolve(port));
  });
});

function piece(size: number) {
  const bytes = new Uint8Array(randomBytes(size));
  return { body: bytes.buffer as ArrayBuffer, hash: createHash('sha256').update(bytes).digest('hex') };
}

beforeAll(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'personal-server-'));
  const secret = path.join(folder, 'secret');
  writeFileSync(secret, `${creds.token}\n`);
  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  server = spawn('python3', ['-I', PROGRAM, path.join(folder, 'Home'), String(port), secret], { stdio: 'inherit' });
  await vi.waitFor(async () => expect((await httpsBlobHealth(url, creds)).ok).toBe(true));
});

afterAll(() => {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
});

describe("SwarmOS's Personal Server", () => {
  it('keeps, finds, returns and deletes a piece, also the largest SWARM sends', async () => {
    for (const size of [1024, 20 * 1024 * 1024]) {
      const { body, hash } = piece(size);
      expect(await httpsBlobHead(url, creds, hash)).toBe(false);
      await httpsBlobPut(url, creds, hash, body);
      expect(await httpsBlobHead(url, creds, hash)).toBe(true);
      const got = await httpsBlobGet(url, creds, hash);
      expect(got && Buffer.from(got).equals(Buffer.from(body))).toBe(true);
      expect((await httpsBlobHealth(url, creds)).used).toBe(size);
      await httpsBlobDelete(url, creds, hash);
      expect(await httpsBlobGet(url, creds, hash)).toBeNull();
    }
  });

  it('refuses a piece that is not what its address says', async () => {
    const { body } = piece(64);
    await expect(httpsBlobPut(url, creds, piece(64).hash, body)).rejects.toThrow('400');
  });

  it('gives nothing without the password, and says that this is why', async () => {
    const { body, hash } = piece(64);
    await httpsBlobPut(url, creds, hash, body);
    await expect(httpsBlobGet(url, { token: 'wrong' }, hash)).rejects.toThrow('Credentials rejected');
    await expect(httpsBlobPut(url, { token: 'wrong' }, hash, body)).rejects.toThrow('Credentials rejected');
    expect((await httpsBlobHealth(url, { token: 'wrong' })).ok).toBe(false);
  });

  it('lets a page of another address ask, also from the internet to this computer', async () => {
    const res = await fetch(`${url}/chunks/${piece(8).hash}`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-private-network')).toBe('true');
    expect(res.headers.get('access-control-allow-headers')).toContain('Authorization');
    for (const method of ['GET', 'PUT', 'HEAD', 'DELETE']) {
      expect(res.headers.get('access-control-allow-methods')).toContain(method);
    }
  });
});

/**
 * The MintMe miner's way to its pool. The server is the real program with one thing changed from outside: where
 * its pool is, so that nothing here mines. It takes no such word itself.
 */
describe("the Personal Server's MintMe bridge", () => {
  const POOL = 'pool.webchain.network:2222';
  const WITH_POOL_HERE = [
    'import importlib.machinery, importlib.util, sys',
    'sys.dont_write_bytecode = True',
    'program, pool = sys.argv[1], int(sys.argv[2])',
    "loader = importlib.machinery.SourceFileLoader('personal_server_run', program)",
    'server = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))',
    'loader.exec_module(server)',
    "assert server.POOL == 'pool.webchain.network:2222' and server.POOL_AT == ('pool.webchain.network', 2222)",
    "server.POOL_AT = ('127.0.0.1', pool)",
    'sys.argv = [program] + sys.argv[3:]',
    'server.main()',
  ].join('\n');

  let bridgeFolder: string;
  let bridge: ChildProcess;
  let port: number;
  let pool: Server;
  /** What the pool was sent, by the line, and its side of every line to it. */
  let poolHeard: string[];
  let poolLines: Socket[];
  const open: Socket[] = [];

  beforeAll(async () => {
    poolHeard = [];
    poolLines = [];
    pool = createServer((socket) => {
      poolLines.push(socket);
      socket.on('error', () => {});
      socket.on('data', (data) => poolHeard.push(...data.toString().split('\n').filter(Boolean)));
    });
    await new Promise<void>((done) => pool.listen(0, '127.0.0.1', done));
    bridgeFolder = mkdtempSync(path.join(tmpdir(), 'personal-server-bridge-'));
    const secret = path.join(bridgeFolder, 'secret');
    writeFileSync(secret, `${creds.token}\n`);
    port = await freePort();
    bridge = spawn('python3', ['-I', '-c', WITH_POOL_HERE, PROGRAM, String((pool.address() as AddressInfo).port),
      path.join(bridgeFolder, 'Home'), String(port), secret], { stdio: 'inherit' });
    await vi.waitFor(async () => expect((await httpsBlobHealth(`http://127.0.0.1:${port}`, creds)).ok).toBe(true));
  });

  afterEach(async () => {
    for (const socket of open.splice(0)) socket.destroy();
    // The server lets go of each line to the pool once its miner has gone, and so frees its place for the next test.
    await vi.waitFor(() => expect(poolLines.every((socket) => socket.destroyed || socket.readableEnded)).toBe(true));
    for (const socket of poolLines.splice(0)) socket.destroy();
    poolHeard.length = 0;
  });

  afterAll(() => {
    bridge.kill();
    pool.close();
    rmSync(bridgeFolder, { recursive: true, force: true });
  });

  /** Asks for the bridge as Swarm Browser does. Gives the answer's number, and the line if it became a WebSocket. */
  function dial({ token = creds.token as string | null, query = `?pool=${encodeURIComponent(POOL)}`, host = '127.0.0.1', upgrade = true } = {}) {
    const key = randomBytes(16).toString('base64');
    return new Promise<{ status: number; socket?: Socket; accepted?: boolean; said: string }>((resolve, reject) => {
      const req = request({
        host, port, path: `/mintme-bridge${query}`,
        headers: {
          ...(upgrade ? { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key } : {}),
          ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
        },
      });
      req.on('error', reject);
      req.on('response', (res) => {
        let said = '';
        res.on('data', (data) => { said += data; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, said }));
      });
      req.on('upgrade', (res, socket) => {
        open.push(socket);
        socket.on('error', () => {});
        const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        resolve({ status: res.statusCode ?? 0, socket, accepted: res.headers['sec-websocket-accept'] === accept, said: '' });
      });
      req.end();
    });
  }

  /** A frame as a browser sends it. `masked: false` is what no browser does. */
  function frame(kind: number, said: string | Buffer = '', { masked = true, last = true } = {}) {
    const body = Buffer.from(said);
    const size = body.length < 126 ? Buffer.from([body.length]) : Buffer.from([126, body.length >> 8, body.length & 255]);
    size[0] |= masked ? 0x80 : 0;
    const mask = masked ? randomBytes(4) : Buffer.alloc(0);
    return Buffer.concat([Buffer.from([(last ? 0x80 : 0) | kind]), size, mask, masked ? body.map((byte, at) => byte ^ mask[at % 4]) : body]);
  }

  /** The frames a line received so far, as [kind, text]. */
  function heardOn(socket: Socket) {
    const frames: [number, string][] = [];
    let waiting = Buffer.alloc(0);
    socket.on('data', (data) => {
      waiting = Buffer.concat([waiting, data]);
      for (;;) {
        if (waiting.length < 2) return;
        let size = waiting[1] & 0x7f;
        let at = 2;
        if (size === 126) { if (waiting.length < 4) return; size = waiting.readUInt16BE(2); at = 4; }
        if (waiting.length < at + size) return;
        const body = waiting.subarray(at, at + size);
        frames.push([waiting[0] & 0x0f, waiting[0] === 0x88 ? String(body.readUInt16BE(0)) : body.toString()]);
        waiting = waiting.subarray(at + size);
      }
    });
    return frames;
  }

  it('becomes a WebSocket and passes lines to the pool and back, each whole', async () => {
    const { status, socket, accepted } = await dial();
    expect([status, accepted]).toEqual([101, true]);
    const heard = heardOn(socket!);
    socket!.write(frame(1, '{"id":1,"method":"login"}\n'));
    // In two parts, and without the line's end, as a browser may send it.
    socket!.write(Buffer.concat([frame(1, '{"id":2,', { last: false }), frame(0, '"method":"submit"}')]));
    await vi.waitFor(() => expect(poolHeard).toEqual(['{"id":1,"method":"login"}', '{"id":2,"method":"submit"}']));
    expect(poolLines).toHaveLength(1);
    // The pool's lines arrive cut anywhere, and two at once.
    poolLines[0].write('{"id":1,"res');
    poolLines[0].write('ult":{}}\n{"method":"job"}\n{"half":');
    await vi.waitFor(() => expect(heard).toEqual([[1, '{"id":1,"result":{}}\n'], [1, '{"method":"job"}\n']]));
    socket!.write(frame(9, 'still there'));
    await vi.waitFor(() => expect(heard[2]).toEqual([10, 'still there']));
    socket!.write(frame(8, Buffer.from([0x03, 0xe8])));
    await vi.waitFor(() => expect(heard[3]).toEqual([8, '1000']));
    await vi.waitFor(() => expect(poolLines[0].destroyed || poolLines[0].readableEnded).toBe(true));
  });

  it('leads to its one pool only, and never dials for any other', async () => {
    for (const query of ['?pool=evil.example.org:2222', '?pool=pool.webchain.network:3333', '?pool=pool.webchain.network', '?pool=127.0.0.1:22', '',
      '?pool=', `?pool=${encodeURIComponent(POOL)}&pool=evil.example.org:2222`, `?pool=${encodeURIComponent(POOL)}&to=evil.example.org:2222`,
      `?pool=${encodeURIComponent(`${POOL}@evil.example.org`)}`, `?POOL=${encodeURIComponent(POOL)}`]) {
      const { status, said } = await dial({ query });
      expect([query, status, said]).toEqual([query, 400, `this server mines at ${POOL} only`]);
    }
    expect(poolLines).toHaveLength(0);
  });

  it('opens for nobody without the password', async () => {
    for (const token of [null, 'wrong', '']) expect((await dial({ token })).status).toBe(401);
    expect(poolLines).toHaveLength(0);
  });

  it('is a place for a WebSocket only', async () => {
    expect((await dial({ upgrade: false })).status).toBe(400);
    const posted = await fetch(`http://127.0.0.1:${port}/mintme-bridge?pool=${POOL}`, { method: 'PUT', headers: { Authorization: `Bearer ${creds.token}` }, body: 'x' });
    expect(posted.status).toBe(404);
    expect(poolLines).toHaveLength(0);
  });

  // Blob storage answers the home network. The bridge does not, even with the password.
  const lan = Object.values(networkInterfaces()).flat().find((each) => each && !each.internal && each.family === 'IPv4')?.address;
  it.skipIf(!lan)('turns away every computer but its own', async () => {
    expect((await httpsBlobHealth(`http://${lan}:${port}`, creds)).ok).toBe(true);
    const { status, said } = await dial({ host: lan });
    expect([status, said]).toEqual([403, 'only this computer mines through this server']);
    expect(poolLines).toHaveLength(0);
  });

  it('ends a line that is no text from a browser', async () => {
    for (const [wrong, code] of [[frame(2, 'bytes'), '1003'], [frame(1, 'not masked', { masked: false }), '1002'],
      [frame(0, 'a part of nothing'), '1002'], [frame(1, Buffer.from([0xff, 0xfe])), '1007']] as const) {
      const { socket } = await dial();
      const heard = heardOn(socket!);
      socket!.write(wrong);
      await vi.waitFor(() => expect(heard).toEqual([[8, code]]));
    }
    expect(poolHeard).toEqual([]);
  });

  it('lets only a few mine at once, and goes on keeping pieces meanwhile', async () => {
    const lines = [];
    for (let line = 0; line < 4; line++) lines.push(await dial());
    expect(lines.map((line) => line.status)).toEqual([101, 101, 101, 101]);
    const { status, said } = await dial();
    expect([status, said]).toEqual([503, 'too many are mining through this server']);
    expect(poolLines).toHaveLength(4);
    const { body, hash } = piece(4096);
    await httpsBlobPut(`http://127.0.0.1:${port}`, creds, hash, body);
    expect(await httpsBlobHead(`http://127.0.0.1:${port}`, creds, hash)).toBe(true);
    // A place is free again once a miner has gone.
    lines[0].socket!.destroy();
    await vi.waitFor(async () => expect((await dial()).status).toBe(101));
  });

  it('says so when the pool closes the line', async () => {
    const { socket } = await dial();
    const heard = heardOn(socket!);
    await vi.waitFor(() => expect(poolLines).toHaveLength(1));
    poolLines[0].end();
    await vi.waitFor(() => expect(heard).toEqual([[8, '1001']]));
  });
});
