/** SwarmOS's Personal Server (os/files/usr/lib/swarmos/personal-server-run) against the adapter that SWARM uses it with. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
