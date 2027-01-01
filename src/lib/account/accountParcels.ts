/**
 * accountParcels — what a member did on one device reaches their others
 * through any peer, without the two ever being online together.
 *
 * Each device seals the state of its account into a parcel only that account
 * can open (`parcelSeal.ts`), and hands it to whoever is connected. They keep
 * the newest from each device, and hand it on to anyone who lacks it. A device
 * that comes online takes its own account's parcels from any peer that has
 * them and joins them in, just as if the other device had sent them itself
 * (`accountMirror.ts`), so a parcel that is old or comes twice does no harm.
 *
 *   hi      tell me what you hold (repeated until answered)
 *   have    [owner, device, at, size] of parcels held
 *   want    [owner, device] of those lacking here
 *   parcel  one of them
 */
import { networkScoped } from '@/lib/blockchain/network';
import { waitToShare } from '@/lib/p2p/backgroundSharing';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { networkNow } from '@/lib/time/networkClock';
import { canonicalJson } from '@/lib/utils/canonicalJson';
import type { AccountMesh } from './accountMirror';
import { isParcelGenuine, openParcel, sealParcel } from './parcelSeal';
import { parcelStore, type Parcel, type ParcelLine, type ParcelStore } from './parcelStore';

export const PARCEL_CHANNEL = networkScoped('account:parcels');
/** Kept for less time than a deleted post is remembered (30 days), or an old parcel would bring it back. */
export const PARCEL_LIMITS = { chars: 4_000_000, total: 40_000_000, count: 500, devices: 6, keptMs: 28 * 24 * 60 * 60 * 1000 };
const TICK_MS = 5_000;
/** Looking at everything the account holds takes a while: not on every tick. */
const LOOK_MS = 30_000;
/** Something is known to have changed: seal soon, but a burst together. */
const SOON_MS = 5_000;
const ASK_AGAIN_MS = 30_000;
/** Every carrier takes each new parcel: while the account keeps changing, seal it no oftener than this. */
const SEAL_GAP_MS = 60_000;
const HI_TIMES = 5;
const ASK_TIMES = 5;
/** Calls and chat go first: a parcel waits while this much is on its way to the peer. */
const BUFFER_CHARS = 1_000_000;
const BUFFER_WAIT_MS = 20_000;
const OFFERS = 2_000;
const LINES_PER_MESSAGE = 500;
const MAX_AHEAD_MS = 10 * 60 * 1000;

export interface ParcelDeps {
  /** The signed-in member; null for guests and signed-out visitors. */
  member: () => string | null;
  /** Everything this device would tell another of the account's. */
  state: (userId: string) => Promise<unknown>;
  /** What to leave for a direct link, one after another, while it is too much to hand over. */
  lighter?: ((state: unknown) => unknown)[];
  /** The state without what changes all the time, which alone is no reason to seal again. */
  steady?: (state: unknown) => unknown;
  /** Join in what another device of the account sealed. */
  accept: (userId: string, state: unknown) => Promise<void>;
  store?: ParcelStore;
  seal?: typeof sealParcel;
  open?: typeof openParcel;
  genuine?: typeof isParcelGenuine;
  now?: () => number;
}

const keyOf = (owner: string, device: string) => `${owner}|${device}`;
const isId = (raw: unknown): raw is string => typeof raw === 'string' && raw.length > 0 && raw.length <= 100;

/** Only what a parcel is made of, so nobody can hide more in one than its size says. */
function readParcel(raw: Parcel | undefined): Parcel | null {
  const short = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most;
  if (!raw || !isId(raw.owner) || !isId(raw.device) || typeof raw.data !== 'string' || !short(raw.iv, 24)) return null;
  const { publicKey, signedAt, signature } = raw.proof ?? {};
  if (!short(publicKey, 400) || !short(signedAt, 40) || !short(signature, 200)) return null;
  return { owner: raw.owner, device: raw.device, at: raw.at, iv: raw.iv, data: raw.data, proof: { publicKey, signedAt, signature } };
}

/** A short print of the state, so the same thing is not sealed twice. */
async function printOf(state: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(JSON.parse(JSON.stringify(state)))));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class AccountParcels {
  private readonly store: ParcelStore;
  private readonly seal: typeof sealParcel;
  private readonly open: typeof openParcel;
  private readonly genuine: typeof isParcelGenuine;
  private readonly now: () => number;
  private readonly inbox = new PartInbox();
  /** How often each peer was asked what it holds, and when; Infinity once it said. */
  private readonly greeted = new Map<string, { times: number; at: number }>();
  /** Who was last asked for a parcel, and who else has it. */
  private readonly asked = new Map<string, { peerId: string; at: number; times: number }>();
  private readonly offers = new Map<string, Set<string>>();
  /** When a parcel last went to a peer. */
  private readonly served = new Map<string, number>();
  private readonly queued = new Set<string>();
  /** Members met here: when there isn't room for everyone's, theirs stay longest. */
  private readonly met = new Set<string>();
  /** Which of the account's parcels were joined in, and when those were sealed. */
  private readonly opened = new Map<string, number>();
  private queue: Promise<unknown> = Promise.resolve();
  private sending: Promise<unknown> = Promise.resolve();
  private lookAt = 0;
  private leave = false;
  /** What was too much to seal, so it isn't tried again unchanged. */
  private refused = '';

  constructor(private readonly mesh: AccountMesh, private readonly deps: ParcelDeps) {
    this.store = deps.store ?? parcelStore;
    this.seal = deps.seal ?? sealParcel;
    this.open = deps.open ?? openParcel;
    this.genuine = deps.genuine ?? isParcelGenuine;
    this.now = deps.now ?? networkNow;
  }

  start(): () => void {
    const off = this.mesh.onMessage(PARCEL_CHANNEL, (peerId, raw) => { void this.receive(peerId, raw); });
    const timer = setInterval(() => { void this.tick(); }, TICK_MS);
    void this.tick();
    return () => { off(); clearInterval(timer); };
  }

  /** The account changed here: seal it shortly. */
  soon(): void { this.lookAt = Math.min(this.lookAt, this.now() + SOON_MS); }
  /** The page is going away: seal it at once if there is still time. */
  leaving(): void { this.lookAt = 0; this.leave = true; void this.tick(); }

  tick(): Promise<void> {
    return this.inTurn(async () => {
      const now = this.now();
      const here = this.mesh.getConnectedPeerIds();
      const isHere = new Set(here);
      this.inbox.keepOnly(isHere);
      for (const peerId of [...this.greeted.keys()]) if (!isHere.has(peerId)) this.greeted.delete(peerId);
      for (const [key, at] of this.served) if (now - at > ASK_AGAIN_MS) this.served.delete(key);
      for (const peerId of here) {
        const user = this.mesh.provenUserId(peerId);
        if (user) this.met.add(user);
        await this.greet(peerId);
      }
      await this.askNext(isHere);
      await this.openOwn();
      if (now >= this.lookAt) {
        this.lookAt = now + LOOK_MS;
        await this.sealOwn();
      }
    });
  }

  receive(peerId: string, raw: unknown): Promise<void> {
    const msg = this.inbox.take(peerId, raw, PARCEL_LIMITS.chars + 10_000);
    if (!msg) return Promise.resolve();
    return this.inTurn(async () => {
      if (msg.kind === 'hi') {
        if (this.once(`hi|${peerId}`)) await this.sayAll(peerId);
        await this.greet(peerId);
      } else if (msg.kind === 'have') {
        const greeted = this.greeted.get(peerId);
        if (greeted) greeted.times = HI_TIMES;
        await this.askFor(peerId, msg.lines);
      } else if (msg.kind === 'want' && Array.isArray(msg.of)) this.serve(peerId, msg.of.slice(0, LINES_PER_MESSAGE));
      else if (msg.kind === 'parcel') await this.take(peerId, msg.parcel as Parcel);
    });
  }

  /** Ask what a peer holds, until it says. It may have started before us or after. */
  private async greet(peerId: string): Promise<void> {
    const greeted = this.greeted.get(peerId) ?? { times: 0, at: -Infinity };
    if (greeted.times >= HI_TIMES || this.now() - greeted.at < ASK_AGAIN_MS) return;
    this.greeted.set(peerId, greeted);
    greeted.at = this.now();
    if (await sendInParts(this.mesh, PARCEL_CHANNEL, peerId, { kind: 'hi' })) greeted.times += 1;
  }

  private async sayAll(peerId: string): Promise<void> {
    const lines = (await this.store.list()).sort((a, b) => b.at - a.at);
    for (let i = 0; i === 0 || i < lines.length; i += LINES_PER_MESSAGE) await this.sayHave([peerId], lines.slice(i, i + LINES_PER_MESSAGE));
  }

  /** Not done in the last half minute: nobody can make this device send the same thing over and over. */
  private once(key: string): boolean {
    if (this.now() - (this.served.get(key) ?? -Infinity) < ASK_AGAIN_MS) return false;
    this.served.set(key, this.now());
    return true;
  }

  /** Send parcels one at a time, apart from the queue, so a slow peer holds up nobody's own. */
  private serve(peerId: string, wanted: unknown[]): void {
    for (const line of wanted) {
      if (!Array.isArray(line) || !isId(line[0]) || !isId(line[1])) continue;
      const [owner, device] = line as [string, string];
      const key = `${peerId}|${keyOf(owner, device)}`;
      if (this.queued.has(key)) continue;
      this.queued.add(key);
      this.sending = this.sending.then(async () => {
        this.queued.delete(key);
        if (!this.mesh.getConnectedPeerIds().includes(peerId) || !await this.hasDrained(peerId)) return;
        const parcel = await this.store.get(owner, device);
        // Somebody else's is carried for them, as files are. Who gets nothing asks again.
        if (parcel && owner !== this.deps.member() && !(await waitToShare(parcel.data.length))) return;
        // A newer one may follow at once.
        if (parcel && this.once(`${key}|${parcel.at}`)) await sendInParts(this.mesh, PARCEL_CHANNEL, peerId, { kind: 'parcel', parcel });
      }).catch((err) => { console.warn('[AccountParcels]', err); });
    }
  }

  private async hasDrained(peerId: string): Promise<boolean> {
    for (let waited = 0; (this.mesh.getBufferedAmount?.(peerId) ?? 0) > BUFFER_CHARS; waited += 250) {
      if (waited >= BUFFER_WAIT_MS) return false;
      await new Promise((r) => setTimeout(r, 250));
    }
    return true;
  }

  private async askFor(peerId: string, raw: unknown): Promise<void> {
    if (!Array.isArray(raw)) return;
    const lines = await this.store.list();
    const of: [string, string][] = [];
    for (const line of raw.slice(0, LINES_PER_MESSAGE)) {
      const [owner, device, at, size] = Array.isArray(line) ? line as unknown[] : [];
      if (!isId(owner) || !isId(device) || !this.hasRoom(lines, { owner, device, at: at as number, size: size as number })) continue;
      const key = keyOf(owner, device);
      if (this.asked.has(key)) {
        if (this.asked.get(key)!.peerId !== peerId) this.offers.set(key, (this.offers.get(key) ?? new Set()).add(peerId));
        continue;
      }
      if (this.asked.size >= OFFERS) break;
      this.asked.set(key, { peerId, at: this.now(), times: 1 });
      of.push([owner, device]);
    }
    if (of.length > 0) await sendInParts(this.mesh, PARCEL_CHANNEL, peerId, { kind: 'want', of });
  }

  /** Whoever was asked didn't deliver: ask the next who has it. */
  private async askNext(here: Set<string>): Promise<void> {
    for (const [key, asked] of [...this.asked]) {
      if (this.now() - asked.at < ASK_AGAIN_MS && here.has(asked.peerId)) continue;
      const others = this.offers.get(key);
      const next = [...others ?? []].find((peerId) => here.has(peerId)) ?? (here.has(asked.peerId) ? asked.peerId : undefined);
      if (!next || asked.times >= ASK_TIMES) { this.asked.delete(key); this.offers.delete(key); continue; }
      others?.delete(next);
      this.asked.set(key, { peerId: next, at: this.now(), times: asked.times + 1 });
      await sendInParts(this.mesh, PARCEL_CHANNEL, next, { kind: 'want', of: [key.split('|')] });
    }
  }

  /** Is it newer than what is held, and not older than all of it when this browser is full? */
  private hasRoom(lines: ParcelLine[], next: ParcelLine): boolean {
    const now = this.now();
    if (!Number.isFinite(next.at) || next.at > now + MAX_AHEAD_MS || next.at < now - PARCEL_LIMITS.keptMs) return false;
    if (!Number.isFinite(next.size) || next.size <= 0 || next.size > PARCEL_LIMITS.chars) return false;
    const held = lines.find((l) => l.owner === next.owner && l.device === next.device);
    if (held && held.at >= next.at) return false;
    return !this.surplus([...lines.filter((l) => l !== held), next]).includes(next);
  }

  /** What has to go: the oldest, strangers' first, but never the signed-in member's own. */
  private surplus(lines: ParcelLine[]): ParcelLine[] {
    const me = this.deps.member();
    const rank = (l: ParcelLine) => (l.owner === me ? 2 : Number(this.met.has(l.owner)));
    const gone: ParcelLine[] = [];
    let count = 0;
    const devices = new Map<string, number>();
    let total = 0;
    for (const line of [...lines].sort((a, b) => rank(b) - rank(a) || b.at - a.at)) {
      const nth = (devices.get(line.owner) ?? 0) + 1;
      if (nth > PARCEL_LIMITS.devices || line.at < this.now() - PARCEL_LIMITS.keptMs || total + line.size > PARCEL_LIMITS.total || count >= PARCEL_LIMITS.count) { gone.push(line); continue; }
      devices.set(line.owner, nth);
      total += line.size;
      count += 1;
    }
    return gone;
  }

  private async take(peerId: string, sent: Parcel | undefined): Promise<void> {
    const parcel = readParcel(sent);
    if (!parcel) return;
    const { owner, device, at, data } = parcel;
    const line = { owner, device, at, size: data.length };
    // Nobody else seals as this device, not even the same account elsewhere.
    if (owner === this.deps.member() && device === await this.store.deviceId(owner)) return;
    if (!this.hasRoom(await this.store.list(), line) || !await this.genuine(parcel)) return;
    await this.keep(parcel);
    this.asked.delete(keyOf(owner, device));
    this.offers.delete(keyOf(owner, device));
    await this.openOwn();
    await this.sayHave(this.mesh.getConnectedPeerIds().filter((id) => id !== peerId), [line]);
  }

  private async keep(parcel: Parcel, print?: string): Promise<void> {
    await this.store.put(parcel, print);
    for (const old of this.surplus(await this.store.list())) await this.store.drop(old.owner, old.device);
  }

  private async sealOwn(): Promise<void> {
    const me = this.deps.member();
    if (!me) return;
    const device = await this.store.deviceId(me);
    const held = (await this.store.list()).find((l) => l.owner === me && l.device === device);
    const leave = this.leave;
    this.leave = false;
    if (held && !leave && this.now() - held.at < SEAL_GAP_MS && this.now() >= held.at) { this.lookAt = held.at + SEAL_GAP_MS; return; }
    let state = await this.deps.state(me);
    const print = await printOf(this.deps.steady?.(state) ?? state);
    // Unchanged, it is sealed again well before others let go of it for its age.
    const fresh = !!held && this.now() - held.at < PARCEL_LIMITS.keptMs / 4;
    if ((fresh && held.print === print) || this.refused === print) return;
    const at = Math.max(this.now(), (held?.at ?? 0) + 1);
    let parcel = await this.seal(me, device, at, state);
    for (const lighten of this.deps.lighter ?? []) {
      if (!parcel || parcel.data.length <= PARCEL_LIMITS.chars) break;
      state = lighten(state);
      parcel = await this.seal(me, device, at, state);
    }
    if (!parcel || this.deps.member() !== me) return;
    if (parcel.data.length > PARCEL_LIMITS.chars) { this.refused = print; console.warn('[AccountParcels] too much to hand over'); return; }
    await this.keep(parcel, print);
    await this.sayHave(this.mesh.getConnectedPeerIds(), [{ owner: me, device, at: parcel.at, size: parcel.data.length }]);
  }

  /** Join in what this account's other devices sealed. */
  private async openOwn(): Promise<void> {
    const me = this.deps.member();
    if (!me) return;
    const mine = await this.store.deviceId(me);
    for (const line of await this.store.list()) {
      const id = keyOf(line.owner, line.device);
      if (line.owner !== me || line.device === mine || this.opened.get(id) === line.at) continue;
      const parcel = await this.store.get(line.owner, line.device);
      const state = parcel && await this.open(parcel);
      // Locked: it waits.
      if (!state || this.deps.member() !== me) continue;
      // One that can't be joined in is tried again after a reload, and holds up nothing else.
      this.opened.set(id, line.at);
      try { await this.deps.accept(me, state); } catch (err) { console.warn('[AccountParcels] parcel not joined in', err); }
    }
  }

  private async sayHave(peerIds: string[], lines: ParcelLine[]): Promise<void> {
    const msg = { kind: 'have', lines: lines.map((l) => [l.owner, l.device, l.at, l.size]) };
    await Promise.all(peerIds.map((peerId) => sendInParts(this.mesh, PARCEL_CHANNEL, peerId, msg)));
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work).catch((err) => { console.warn('[AccountParcels]', err); });
    this.queue = run;
    return run;
  }
}
