import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settle } from '@/test/settle';
import { CHAT_MESSAGE_MAX_LENGTH } from '../../chatLimits';
import { composeLine, hasPictures, linePreview, splitLine, type PictureRef } from '../pictureLine';
import { MAX_PICTURE_BYTES, openPicture, pictureTypeOf, preparePicture, sealPicture } from '../pictureSeal';
import { dropPicture, hasPicture, keepPictures, putPicture, readPicture } from '../pictureStore';
import { PictureExchange, PICTURE_CHANNEL, type PictureMesh } from '../pictureExchange';

const GIF = new Uint8Array([...'GIF89a'].map((c) => c.charCodeAt(0)).concat([1, 0, 1, 0, 0, 0, 0]));
const picture = async (extra = 0) => {
  const bytes = new Uint8Array(GIF.length + 4 + extra);
  bytes.set(GIF);
  crypto.getRandomValues(bytes.subarray(GIF.length, GIF.length + 4));
  return { bytes, ...await sealPicture({ bytes, type: 'gif', width: 40, height: 30 }) };
};
const ref = (n: number): PictureRef => ({ hash: n.toString(16).padStart(64, '0'), key: 'A'.repeat(43), type: 'png', width: 800, height: 600 });

describe('picture lines', () => {
  it('carries words and pictures there and back', () => {
    const line = composeLine('  look\nat this ', [ref(1), ref(2)]);
    expect(splitLine(line)).toEqual({ words: 'look\nat this', pictures: [ref(1), ref(2)] });
    expect(splitLine(composeLine('', [ref(1)]))).toEqual({ words: '', pictures: [ref(1)] });
  });

  it('cuts long words, never a picture', () => {
    const line = composeLine('x'.repeat(CHAT_MESSAGE_MAX_LENGTH), [ref(1), ref(2), ref(3), ref(4)]);
    expect(line.length).toBeLessThanOrEqual(CHAT_MESSAGE_MAX_LENGTH);
    expect(splitLine(line).pictures).toHaveLength(4);
  });

  it('leaves other Markdown alone and shows no more than four', () => {
    const plain = 'a ![cat](https://example.com/cat.png) b';
    expect(splitLine(plain)).toEqual({ words: plain, pictures: [] });
    expect(hasPictures('![Picture](swarm-picture:nothing)')).toBe(false);
    const crowd = Array.from({ length: 9 }, (_, i) => composeLine('', [ref(i)])).join('\n');
    expect(splitLine(crowd)).toEqual({ words: '', pictures: [ref(0), ref(1), ref(2), ref(3)] });
  });

  it('previews in words', () => {
    expect(linePreview(composeLine('hello', [ref(1)]))).toBe('hello');
    expect(linePreview(composeLine('', [ref(1)]))).toBe('Picture');
    expect(linePreview(composeLine('', [ref(1), ref(2)]))).toBe('2 pictures');
  });
});

describe('sealed pictures', () => {
  it('opens only with the key from the line', async () => {
    const { bytes, ref: named, sealed } = await picture();
    const opened = await openPicture(named, sealed);
    expect(opened?.type).toBe('image/gif');
    expect(opened?.size).toBe(bytes.length);
    expect(pictureTypeOf(sealed)).toBeNull();
    expect(await openPicture({ ...named, key: 'B'.repeat(43) }, sealed)).toBeNull();
  });

  it('refuses what is not a picture, whatever it is called', async () => {
    const page = new TextEncoder().encode('<svg onload="alert(1)">');
    const { ref: named, sealed } = await sealPicture({ bytes: page, type: 'png', width: 1, height: 1 });
    expect(await openPicture(named, sealed)).toBeNull();
    await expect(preparePicture(new File([page], 'cat.png', { type: 'image/png' }))).rejects.toThrow('cat.png can\'t be sent');
  });

  it('refuses a GIF over the limit', async () => {
    const big = new Uint8Array(MAX_PICTURE_BYTES + 1);
    big.set(GIF);
    await expect(preparePicture(new File([big], 'big.gif'))).rejects.toThrow('1 MB limit');
  });
});

describe('picture store', () => {
  it('makes room by letting the oldest of ordinary chat go first', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      for (const [i, hash] of ['kept', 'old', 'newer'].entries()) {
        now.mockReturnValue(1000 + i);
        await putPicture(hash, new Uint8Array(10));
      }
      await keepPictures(['kept', 'missing']);
      await putPicture('last', new Uint8Array(10), false, 30);
      expect(await Promise.all(['kept', 'old', 'newer', 'last'].map(hasPicture))).toEqual([true, false, true, true]);
      expect(await readPicture('old')).toBeNull();
    } finally {
      now.mockRestore();
      for (const hash of ['kept', 'newer', 'last']) await dropPicture(hash);
    }
  });
});

/** Devices share one store here, so a device that lacks a picture is one that isn't asked. */
class Net {
  private readonly handlers = new Map<string, (from: string, payload: unknown) => void>();
  private readonly watchers = new Set<() => void>();
  readonly links = new Set<string>();
  readonly sent: { from: string; to: string; text: string }[] = [];

  private linked(a: string, b: string) { return this.links.has(`${a}-${b}`) || this.links.has(`${b}-${a}`); }
  link(a: string, b: string) { this.links.add(`${a}-${b}`); for (const w of this.watchers) w(); }
  on(id: string, handler: (from: string, payload: unknown) => void) { this.handlers.set(id, handler); }
  deliver(from: string, to: string, payload: unknown) { this.handlers.get(to)?.(from, payload); }

  mesh(id: string): PictureMesh {
    return {
      send: async (_channel, to, payload) => {
        if (!this.linked(id, to)) return false;
        this.sent.push({ from: id, to, text: (payload as { text: string }).text });
        queueMicrotask(() => this.deliver(id, to, JSON.parse(JSON.stringify(payload))));
        return true;
      },
      onMessage: (channel, handler) => {
        expect(channel).toBe(PICTURE_CHANNEL);
        this.handlers.set(id, handler);
        return () => { this.handlers.delete(id); };
      },
      getPeerIds: () => ['a', 'b', 'c'].filter((p) => p !== id && this.linked(id, p)),
      onPeersChange: (watcher) => { this.watchers.add(watcher); return () => { this.watchers.delete(watcher); }; },
    };
  }
}

/** One message of the exchange, as a peer that isn't running it would send it. */
const packet = (message: object) => ({ id: crypto.randomUUID(), i: 0, of: 1, text: JSON.stringify(message) });

describe('picture exchange', () => {
  const running: PictureExchange[] = [];
  const start = (net: Net, id: string) => { const x = new PictureExchange(net.mesh(id)); running.push(x); return x; };
  afterEach(() => { for (const x of running.splice(0)) x.stop(); });

  it('brings a big picture from a peer that has it, once a link is there', async () => {
    const net = new Net();
    const { ref: { hash }, sealed } = await picture(300_000);
    const b = start(net, 'b');
    const got = vi.fn();
    b.want(hash, got);
    await settle();
    expect(net.sent).toHaveLength(0);
    start(net, 'a');
    await putPicture(hash, sealed);
    net.link('a', 'b');
    await vi.waitFor(() => expect(got).toHaveBeenCalledTimes(1));
    expect(got.mock.calls[0]![0]).toEqual(sealed);
  });

  it('refuses bytes that are not the picture asked for and tries the next holder', async () => {
    const net = new Net();
    const { ref: { hash }, sealed } = await picture();
    const forged = (await picture()).sealed;
    const b = start(net, 'b');
    const data = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
    const holder = (id: string, bytes: Uint8Array) => net.on(id, (from, payload) => {
      const { t } = JSON.parse((payload as { text: string }).text);
      if (t === 'who') net.deliver(id, from, packet({ t: 'has', hash }));
      if (t === 'get') net.deliver(id, from, packet({ t: 'picture', hash, data: data(bytes) }));
    });
    holder('a', forged);
    holder('c', sealed);
    net.link('a', 'b');
    net.link('b', 'c');
    const got = vi.fn();
    b.want(hash, got);
    await vi.waitFor(() => expect(got).toHaveBeenCalled());
    expect(got.mock.calls).toEqual([[sealed]]);
    expect([...await readPicture(hash) ?? []]).toEqual([...sealed]);
  });

  it('fetches for somebody else only what a room named', async () => {
    const net = new Net();
    const { ref: { hash }, sealed } = await picture();
    const b = start(net, 'b');
    const told: string[] = [];
    net.on('c', (_from, payload) => { told.push(JSON.parse((payload as { text: string }).text).t); });
    net.on('a', (from, payload) => {
      const { t } = JSON.parse((payload as { text: string }).text);
      if (t === 'who') net.deliver('a', from, packet({ t: 'has', hash }));
      if (t === 'get') net.deliver('a', from, packet({ t: 'picture', hash, data: btoa(String.fromCharCode(...sealed)) }));
    });
    net.link('a', 'b');
    net.link('b', 'c');
    net.deliver('c', 'b', packet({ t: 'who', hash }));
    await settle();
    expect(net.sent).toHaveLength(0);
    b.noteNamed(hash);
    net.deliver('c', 'b', packet({ t: 'who', hash }));
    await vi.waitFor(() => expect(told).toContain('has'));
  });

  it('asks only the other person for a direct message, and believes nobody else', async () => {
    const net = new Net();
    const { ref: { hash } } = await picture();
    const b = start(net, 'b');
    net.link('a', 'b');
    net.link('b', 'c');
    b.want(hash, vi.fn(), { only: 'a' });
    net.deliver('c', 'b', packet({ t: 'has', hash }));
    await settle();
    expect(net.sent.map((s) => s.to)).toEqual(['a']);
  });
});
