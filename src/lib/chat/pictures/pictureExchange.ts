/**
 * Brings chat pictures from whoever has them, on direct links only.
 *
 * Everything here is sealed: a peer hands over bytes it may not be able to open
 * itself, and what arrives is kept only when its hash is the one asked for.
 * A peer that knows a picture from a room's chat but doesn't hold it fetches it
 * for whoever asks, because two people in a room may share no link.
 */
import { sharesFiles, waitToShare } from '@/lib/p2p/backgroundSharing';
import { networkScoped } from '@/lib/blockchain/network';
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/crypto';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { hashBytes } from '@/lib/sites/siteRecord';
import { MAX_SEALED_BYTES } from './pictureSeal';
import { hasPicture, putPicture, readPicture } from './pictureStore';

export const PICTURE_CHANNEL = networkScoped('chat-picture');

export interface PictureMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  /** Peers with a direct link. */
  getPeerIds: () => string[];
  onPeersChange: (handler: () => void) => () => void;
}

type Message =
  | { t: 'who'; hash: string }
  | { t: 'has'; hash: string }
  | { t: 'get'; hash: string }
  | { t: 'picture'; hash: string; data: string };

const HASH = /^[0-9a-f]{64}$/;
const MAX_MESSAGE_CHARS = Math.ceil(MAX_SEALED_BYTES / 3) * 4 + 256;
const MAX_FETCHING = 3;
const ANSWER_MS = 60_000;
/** Between two rounds of asking for a picture nobody had. Doubles up to the last. */
const ASK_AGAIN_MS = 30_000;
const ASK_AGAIN_MAX_MS = 5 * 60_000;
/** How long a picture is looked for on somebody else's behalf. */
const ERRAND_MS = 2 * 60_000;
const MAX_ERRANDS = 50;
const MAX_NAMED = 1000;
const MAX_ASKERS = 64;
/** Pictures one peer may take in one go, and how many a second after that. */
const BURST = 40;
const PER_SECOND = 0.5;

interface Wanted {
  /** Set when only this peer may be asked: a direct message is nobody else's business. */
  only?: string;
  keep: boolean;
  takers: Set<(sealed: Uint8Array) => void>;
  holders: string[];
  from: string | null;
  answerBy?: ReturnType<typeof setTimeout>;
  askAgain?: ReturnType<typeof setTimeout>;
  rounds: number;
}

function readMessage(raw: Record<string, unknown> | null): Message | null {
  if (!raw || typeof raw.hash !== 'string' || !HASH.test(raw.hash)) return null;
  const { t, hash, data } = raw;
  if (t === 'picture') return typeof data === 'string' ? { t, hash, data } : null;
  return t === 'who' || t === 'has' || t === 'get' ? { t, hash } : null;
}

export class PictureExchange {
  private readonly inbox = new PartInbox();
  private readonly wanted = new Map<string, Wanted>();
  /** Hashes that lines of room chats named. */
  private readonly named = new Set<string>();
  /** Who to tell once a picture is here. */
  private readonly askers = new Map<string, Set<string>>();
  private readonly allowances = new Map<string, { left: number; at: number }>();
  private readonly stops: (() => void)[];
  private errands = 0;
  private peers: Set<string>;

  constructor(private readonly mesh: PictureMesh) {
    this.peers = new Set(mesh.getPeerIds());
    this.stops = [
      mesh.onMessage(PICTURE_CHANNEL, (peerId, raw) => {
        if (!mesh.getPeerIds().includes(peerId)) return;
        const message = readMessage(this.inbox.take(peerId, raw, MAX_MESSAGE_CHARS));
        if (message) void this.receive(peerId, message).catch((error) => console.warn('[chat pictures] a message failed', error));
      }),
      mesh.onPeersChange(() => this.peersChanged()),
    ];
  }

  stop(): void {
    for (const stop of this.stops) stop();
    for (const hash of [...this.wanted.keys()]) this.forget(hash);
  }

  /** A room's chat named this picture, so it may be fetched for others in the room. */
  noteNamed(hash: string): void {
    this.named.delete(hash);
    this.named.add(hash);
    if (this.named.size > MAX_NAMED) this.named.delete(this.named.values().next().value!);
  }

  /** Look for a picture until it is here. Returns how to stop looking. */
  want(hash: string, take: (sealed: Uint8Array) => void, { only, keep = false }: { only?: string; keep?: boolean } = {}): () => void {
    let entry = this.wanted.get(hash);
    if (!entry) {
      entry = { only, keep, takers: new Set(), holders: [], from: null, rounds: 0 };
      this.wanted.set(hash, entry);
      this.ask(hash, entry);
    } else {
      entry.keep ||= keep;
      if (entry.only && entry.only !== only) { entry.only = undefined; this.ask(hash, entry); }
    }
    const { takers } = entry;
    takers.add(take);
    return () => {
      takers.delete(take);
      if (!takers.size && this.wanted.get(hash)?.takers === takers) this.forget(hash);
    };
  }

  /** The picture is here now, picked on this device or received. */
  private arrived(hash: string, sealed: Uint8Array): void {
    const takers = [...this.wanted.get(hash)?.takers ?? []];
    this.forget(hash);
    for (const take of takers) take(sealed);
    for (const peerId of this.askers.get(hash) ?? []) this.tell(peerId, { t: 'has', hash });
    this.askers.delete(hash);
  }

  private tell(peerId: string, message: Message): void {
    void sendInParts(this.mesh, PICTURE_CHANNEL, peerId, message);
  }

  private ask(hash: string, entry: Wanted): void {
    clearTimeout(entry.askAgain);
    for (const peerId of this.mesh.getPeerIds()) {
      if (!entry.only || entry.only === peerId) this.tell(peerId, { t: 'who', hash });
    }
    entry.askAgain = setTimeout(() => this.ask(hash, entry), Math.min(ASK_AGAIN_MAX_MS, ASK_AGAIN_MS * 2 ** entry.rounds++));
  }

  private forget(hash: string): void {
    const entry = this.wanted.get(hash);
    if (!entry) return;
    clearTimeout(entry.answerBy);
    clearTimeout(entry.askAgain);
    this.wanted.delete(hash);
    this.fetchNext();
  }

  /** Ask holders for the pictures themselves, a few at a time. */
  private fetchNext(): void {
    let fetching = [...this.wanted.values()].filter((w) => w.from).length;
    for (const [hash, entry] of this.wanted) {
      if (fetching >= MAX_FETCHING) return;
      if (entry.from) continue;
      const from = entry.holders.shift();
      if (!from) continue;
      entry.from = from;
      fetching++;
      entry.answerBy = setTimeout(() => this.giveUpOn(entry), ANSWER_MS);
      this.tell(from, { t: 'get', hash });
    }
  }

  private giveUpOn(entry: Wanted): void {
    clearTimeout(entry.answerBy);
    entry.from = null;
    this.fetchNext();
  }

  private peersChanged(): void {
    const here = new Set(this.mesh.getPeerIds());
    const left = [...this.peers].filter((peerId) => !here.has(peerId));
    const joined = [...here].filter((peerId) => !this.peers.has(peerId));
    this.peers = here;
    for (const peerId of left) {
      this.inbox.forget(peerId);
      this.allowances.delete(peerId);
      for (const waiting of this.askers.values()) waiting.delete(peerId);
      for (const entry of [...this.wanted.values()]) {
        entry.holders = entry.holders.filter((id) => id !== peerId);
        if (entry.from === peerId) this.giveUpOn(entry);
      }
    }
    for (const peerId of joined) {
      for (const [hash, entry] of this.wanted) if (!entry.only || entry.only === peerId) this.tell(peerId, { t: 'who', hash });
    }
  }

  private allowed(peerId: string): boolean {
    const now = Date.now();
    const known = this.allowances.get(peerId) ?? { left: BURST, at: now };
    const left = Math.min(BURST, known.left + Math.max(0, now - known.at) / 1000 * PER_SECOND);
    this.allowances.set(peerId, { left: left >= 1 ? left - 1 : left, at: now });
    return left >= 1;
  }

  private async receive(peerId: string, message: Message): Promise<void> {
    const { hash } = message;
    const entry = this.wanted.get(hash);
    if (message.t === 'who') {
      if (await hasPicture(hash)) { if (sharesFiles()) this.tell(peerId, { t: 'has', hash }); return; }
      if (!this.named.has(hash)) return;
      const waiting = this.askers.get(hash) ?? new Set();
      if (waiting.size < MAX_ASKERS) waiting.add(peerId);
      this.askers.set(hash, waiting);
      this.runErrand(hash);
    } else if (message.t === 'has') {
      if (!entry || (entry.only && entry.only !== peerId) || entry.from === peerId || entry.holders.includes(peerId)) return;
      entry.holders.push(peerId);
      this.fetchNext();
    } else if (message.t === 'get') {
      if (!this.allowed(peerId) || !sharesFiles()) return;
      const sealed = await readPicture(hash);
      if (sealed && await waitToShare(Math.ceil(sealed.length * 4 / 3))) this.tell(peerId, { t: 'picture', hash, data: arrayBufferToBase64(sealed.slice().buffer) });
    } else if (entry) {
      const sealed = await this.readSealed(message);
      if (this.wanted.get(hash) !== entry) return;
      if (!sealed) { if (entry.from === peerId) this.giveUpOn(entry); return; }
      // With no room left on the device the picture is still shown, just not kept.
      await putPicture(hash, sealed, entry.keep).catch((error) => console.warn('[chat pictures] could not keep a picture', error));
      this.arrived(hash, sealed);
    }
  }

  private async readSealed({ hash, data }: { hash: string; data: string }): Promise<Uint8Array | null> {
    try {
      const sealed = new Uint8Array(base64ToArrayBuffer(data));
      return sealed.length <= MAX_SEALED_BYTES && await hashBytes(sealed) === hash ? sealed : null;
    } catch { return null; }
  }

  private runErrand(hash: string): void {
    if (this.wanted.has(hash) || this.errands >= MAX_ERRANDS) return;
    this.errands++;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      this.errands--;
      clearTimeout(timer);
      release();
    };
    const timer = setTimeout(() => { finish(); this.askers.delete(hash); }, ERRAND_MS);
    const release = this.want(hash, finish);
  }
}
