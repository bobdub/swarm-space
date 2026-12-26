/**
 * liveMirror — a member's own devices, connected to each other, show the same.
 *
 * The device touched last leads. The others go to the page it goes to and, in
 * the Brain, stand, look and walk as it does. Touching another one makes that
 * the leader. What the account keeps (Credits, notes, projects) travels by
 * `accountMirror.ts`; this carries only what is on the screen, and stores
 * nothing.
 *
 * Who leads is a count, not a time: taking the lead is one more than the
 * highest turn seen, so it needs no clocks that agree.
 *
 *   hi    I am here (answered with `turn`)
 *   turn  the turn I know of
 *   page  the leader went to this page, or is on it as another device comes
 *   ask   I came into this world: is another device of mine already there?
 *   pose  where the leader stands and looks, or the answer to an `ask`
 */
import { networkScoped } from '@/lib/blockchain/network';
import type { AccountMesh } from './accountMirror';

export const LIVE_CHANNEL = networkScoped('account:live');
/** Without news for this long, a following body stands on its own feet again. */
export const FOLLOW_MS = 1_200;
/** An answer to `ask` that comes later than this would pull someone who has moved on. */
const ASK_MS = 6_000;
const LOOK_MS = 2_000;
const OFF_KEY = 'swarm-live-mirror-off';
const BROWSER_KEY = 'swarm-live-mirror-browser';

type Triple = [number, number, number];
export interface LivePose {
  room: string;
  /** From the Earth's centre, turning with it. */
  local: Triple;
  /** On another world, or aboard The Raven: which, and where in it. */
  footing?: { id: string; now: Triple };
  yaw: number;
  pitch: number;
  view: 'third' | 'first' | 'top';
  /** Which way they walk, for the legs. */
  move: [number, number];
}

const isTriple = (raw: unknown): raw is Triple => Array.isArray(raw) && raw.length === 3 && raw.every((n) => Number.isFinite(n) && Math.abs(n) < 1e7);

export function readPose(raw: unknown): LivePose | null {
  const p = raw as Partial<LivePose> | null;
  if (!p || typeof p !== 'object' || typeof p.room !== 'string' || !isTriple(p.local)) return null;
  if (!Number.isFinite(p.yaw) || !Number.isFinite(p.pitch)) return null;
  const f = p.footing;
  if (f !== undefined && (!f || typeof f.id !== 'string' || !isTriple(f.now))) return null;
  const pace = (n: unknown) => (Number.isFinite(n) ? Math.max(-3, Math.min(3, n as number)) : 0);
  return {
    room: p.room, local: p.local, ...(f ? { footing: { id: f.id, now: f.now } } : {}),
    yaw: p.yaw!, pitch: Math.max(-1.56, Math.min(1.56, p.pitch!)),
    view: p.view === 'first' || p.view === 'top' ? p.view : 'third',
    move: [pace(p.move?.[0]), pace(p.move?.[1])],
  };
}

/**
 * Pages that open on every device. The rest stay where they were opened:
 * signing in, invites, links with a code in them, a site or game half written,
 * and calls, which would sound twice in one room.
 */
const SHARED_PAGES = new Set([
  '', 'index', 'posts', 'blog', 'settings', 'explore', 'notifications', 'moderation', 'files', 'tasks', 'planner', 'create',
  'profile', 'u', 'projects', 'brain', 'node-dashboard', 'wallet', 'search', 'neural-network', 'remix', 'sites', 'arcade',
  'adverts', 'donate', 'about-network', 'whitepaper', 'terms', 'privacy',
]);
/** What an address may say besides its page. */
const SHARED_PARAMS = ['tab', 'q', 'feed', 'project', 'projectId'];

/** The address as another device should open it; null for one that stays here. */
export function sharedPage(address: string): string | null {
  if (!address.startsWith('/') || address.startsWith('//') || address.length > 500) return null;
  const url = new URL(address, 'https://swarm.invalid');
  const [first, second] = url.pathname.slice(1).split('/');
  if (!SHARED_PAGES.has(first) || (first === 'brain' && second) || (first === 'sites' && second === 'edit')) return null;
  const said = new URLSearchParams();
  for (const name of SHARED_PARAMS) { const value = url.searchParams.get(name); if (value) said.set(name, value); }
  const query = said.toString();
  return url.pathname + (query ? `?${query}` : '');
}

interface Turn { n: number; by: string }
const later = (a: Turn, b: Turn) => a.n > b.n || (a.n === b.n && a.by > b.by);

/** Shared by the tabs of one browser, which are not made to follow each other. */
function browserId(): string {
  try {
    const held = localStorage.getItem(BROWSER_KEY);
    if (held) return held;
    const made = crypto.randomUUID();
    localStorage.setItem(BROWSER_KEY, made);
    return made;
  } catch { return crypto.randomUUID(); }
}

export class LiveMirror {
  private mesh: AccountMesh | null = null;
  private member: () => string | null = () => null;
  private turn: Turn = { n: 0, by: '' };
  private greeted = new Set<string>();
  /** Own devices that speak this, in another browser. */
  private others = new Set<string>();
  private pose: { pose: LivePose; at: number } | null = null;
  private asked: { room: string; at: number } | null = null;
  /** Where this device is, and with which shape; null for a page that stays here. */
  private page: { page: string; avatarId?: string } | null = null;
  /** When this device was last used. */
  private touchedAt = -Infinity;
  private pageListeners = new Set<(page: string, avatarId?: string) => void>();
  private touchListeners = new Set<() => void>();

  constructor(private readonly me = browserId(), private readonly now: () => number = Date.now) {}

  start(mesh: AccountMesh, member: () => string | null): () => void {
    this.mesh = mesh;
    this.member = member;
    const off = mesh.onMessage(LIVE_CHANNEL, (peerId, payload) => this.receive(peerId, payload));
    const timer = setInterval(() => this.look(), LOOK_MS);
    this.look();
    return () => { off(); clearInterval(timer); this.mesh = null; this.greeted.clear(); this.others.clear(); };
  }

  isOn(): boolean {
    try { return localStorage.getItem(OFF_KEY) === null; } catch { return true; }
  }

  setOn(on: boolean): void {
    try { if (on) localStorage.removeItem(OFF_KEY); else localStorage.setItem(OFF_KEY, '1'); } catch { /* stays as it was */ }
    this.pose = null;
    this.greeted.clear();
    this.others.clear();
    if (on) this.look();
  }

  /** Another device of this member, mirrored here: not somebody else in the room. */
  isMine(peerId: string): boolean {
    return this.others.has(peerId) && this.isOwn(peerId);
  }

  hasOthers(): boolean {
    for (const peerId of this.others) if (this.isOwn(peerId)) return true;
    return false;
  }

  isLeading(): boolean { return this.turn.by === this.me; }

  /** The member used this device: it leads from here on. */
  touched(): void {
    if (!this.isLeading()) this.lead();
    this.asked = null;
    this.touchedAt = this.now();
    for (const heard of this.touchListeners) heard();
  }

  private lead(): void {
    this.turn = { n: this.turn.n + 1, by: this.me };
    this.pose = null;
    this.tellAll({ kind: 'turn' });
  }

  onTouch(heard: () => void): () => void {
    this.touchListeners.add(heard);
    return () => { this.touchListeners.delete(heard); };
  }

  /** This device is on another page now. Only the leader's matters. */
  wentTo(address: string, avatarId?: string): void {
    const page = sharedPage(address);
    this.page = page === null ? null : { page, avatarId };
    if (this.page && this.isLeading()) this.tellAll({ kind: 'page', ...this.page });
  }

  onPage(heard: (page: string, avatarId?: string) => void): () => void {
    this.pageListeners.add(heard);
    return () => { this.pageListeners.delete(heard); };
  }

  sendPose(pose: LivePose): void {
    if (this.isLeading()) this.tellAll({ kind: 'pose', pose });
  }

  /** Came into a world: stand where another of this member's devices already stands. */
  enter(room: string, here: () => LivePose | null): () => void {
    this.asked = { room, at: this.now() };
    this.tellAll({ kind: 'ask', room });
    this.here = here;
    return () => { if (this.here === here) this.here = null; this.pose = null; };
  }
  private here: (() => LivePose | null) | null = null;

  /** Where the leader stands, while it moves; null when this device goes by itself. */
  following(room: string): LivePose | null {
    const held = this.pose;
    return held && held.pose.room === room && this.now() - held.at < FOLLOW_MS ? held.pose : null;
  }

  receive(peerId: string, raw: unknown): void {
    const msg = raw as { kind?: unknown; from?: unknown; turn?: Partial<Turn>; page?: unknown; avatarId?: unknown; pose?: unknown; room?: unknown; answer?: unknown; idle?: unknown } | null;
    if (!msg || typeof msg !== 'object' || !this.isOn() || !this.isOwn(peerId)) return;
    if (typeof msg.from !== 'string' || msg.from === this.me) return;
    const isNew = !this.others.has(peerId);
    this.others.add(peerId);
    const turn = msg.turn;
    if (!turn || !Number.isSafeInteger(turn.n) || turn.n! < 0 || typeof turn.by !== 'string') return;
    const theirs = turn as Turn;
    const behind = later(this.turn, theirs);
    if (later(theirs, this.turn)) this.turn = { n: theirs.n, by: theirs.by };
    if (msg.kind === 'hi') this.tell(peerId, { kind: 'turn' });
    // It may have missed the page: this device could have taken the lead before hearing of it.
    if (msg.kind === 'hi' || isNew) this.showTo(peerId);
    if (msg.kind === 'hi') return;
    if (msg.kind === 'ask') {
      const pose = this.here?.();
      if (pose && pose.room === msg.room) this.tell(peerId, { kind: 'pose', pose, answer: true });
      return;
    }
    if (msg.kind !== 'page' && msg.kind !== 'pose') return;
    const answers = msg.answer === true && this.asked !== null && this.now() - this.asked.at < ASK_MS;
    // It thinks it leads, but another was touched since: tell it which.
    if (!answers && (behind || theirs.by !== msg.from)) { if (behind) this.tell(peerId, { kind: 'turn' }); return; }
    if (msg.kind === 'page') {
      // They only now met. Turns say nothing about before that, so the one used last leads.
      if (typeof msg.idle === 'number' && this.now() - this.touchedAt < msg.idle) {
        this.lead();
        if (this.page) this.tellAll({ kind: 'page', ...this.page });
        return;
      }
      const page = typeof msg.page === 'string' ? sharedPage(msg.page) : null;
      const avatarId = typeof msg.avatarId === 'string' ? msg.avatarId.slice(0, 100) : undefined;
      if (page) for (const heard of this.pageListeners) heard(page, avatarId);
      return;
    }
    const pose = readPose(msg.pose);
    if (!pose) return;
    if (answers) { if (pose.room !== this.asked!.room) return; this.asked = null; }
    this.pose = { pose, at: this.now() };
  }

  /** Greet own devices that came, and forget those that left. */
  private look(): void {
    if (!this.mesh || !this.isOn()) return;
    for (const peerId of [...this.greeted]) if (!this.isOwn(peerId)) { this.greeted.delete(peerId); this.others.delete(peerId); }
    for (const peerId of this.mesh.getConnectedPeerIds()) {
      if (this.greeted.has(peerId) || !this.isOwn(peerId)) continue;
      this.greeted.add(peerId);
      this.tell(peerId, { kind: 'hi' });
      this.showTo(peerId);
      if (this.asked && this.now() - this.asked.at < ASK_MS) this.tell(peerId, { kind: 'ask', room: this.asked.room });
    }
  }

  /** The page the leader is on, for a device that just came. A tab that was never used has nothing to show. */
  private showTo(peerId: string): void {
    const idle = this.now() - this.touchedAt;
    if (this.page && this.isLeading() && Number.isFinite(idle)) this.tell(peerId, { kind: 'page', ...this.page, idle });
  }

  private isOwn(peerId: string): boolean {
    const me = this.member();
    return !!me && this.mesh?.provenUserId(peerId) === me;
  }

  private tellAll(what: Record<string, unknown>): void {
    if (!this.mesh || !this.isOn()) return;
    for (const peerId of this.others) if (this.isOwn(peerId)) this.tell(peerId, what);
  }

  private tell(peerId: string, what: Record<string, unknown>): void {
    void this.mesh?.send(LIVE_CHANNEL, peerId, { ...what, from: this.me, turn: this.turn }).catch(() => false);
  }
}

export const liveMirror = new LiveMirror();
