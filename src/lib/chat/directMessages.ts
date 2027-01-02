/**
 * Direct messages between two entangled peers.
 *
 * Transport: the mesh's direct peer data channel
 * (`mesh.send('direct-message', peerId, payload)`), never a broadcast, so a
 * line only ever crosses the one link between the two devices. From there it
 * goes on to each person's own other devices, over a link that proved the
 * account (`account/messageMirror.ts`), and to nobody else.
 *
 * Encryption: each app session makes a fresh ECDH P-256 key pair (the
 * private half is non-extractable and lives only in memory). Selecting a
 * peer sends a `hello` with our public half; both sides derive the same
 * AES-GCM-256 key through HKDF, bound to the conversation id. Every message
 * is sealed with that key, and its metadata (id, sender, timestamp,
 * sequence and causal vector) rides as additional authenticated data, so a
 * relay or a tampered payload fails to decrypt. A new session (either side
 * reloads) triggers a re-handshake and undelivered lines are re-sent.
 *
 * Storage: decrypted lines are kept on this device in the IndexedDB
 * `direct_messages` store so history loads instantly when switching peers.
 * Session keys and the key that seals the store never go to another device.
 */
import { assertMayAct } from '@/lib/agents/citizenship/mayAct';
import { readReaction } from './reactions';
import { CHAT_MESSAGE_MAX_LENGTH } from './chatLimits';
import { atState, readHandedLine, stateOf, toHandedLine, type HandedLine } from './handedLines';
import { arrayBufferToBase64, base64ToArrayBuffer } from '../crypto';
import {
  createHelloProof,
  loadAppDmSigner,
  openHistoryKey,
  openText,
  parseHelloProof,
  sealText,
  verifyHelloProof,
  type DmHelloProof,
  type DmNamespace,
  type DmSigner,
  type SealedText,
} from './dmIdentity';
import { networkNow } from '../time/networkClock';
import {
  PROBES_PER_LOOP,
  PROBE_PAD_BYTES,
  TensionBuffer,
  clocksSettled,
  deriveMetric,
  isCustomSecureQEnabled,
  measureLoop,
  openOuterShell,
  wrapOuterShell,
  type ArrivalState,
  type LoopMeasure,
  type ManifoldEnvelope,
  type ProbeSample,
  type ProbeWeight,
  type QMetric,
} from '../security/manifoldPad.standalone';

export const DM_CHANNEL = 'direct-message';
const WIRE_VERSION = 1;
/** Cap on an inbound ciphertext (base64), well above a max-length line. */
const MAX_CIPHERTEXT_LENGTH = CHAT_MESSAGE_MAX_LENGTH * 6 + 1024;
/** Undelivered lines re-sent after a (re)handshake, newest first. */
const RESEND_LIMIT = 50;
const REKEY_PAUSE_MS = 5_000;
/** Cap on links remembered while locked. */
const MAX_DEFERRED_PEERS = 256;
/** Cap on an inbound Q control payload (base64): a padded probe fits well inside. */
const MAX_QCTL_LENGTH = 16_384;
/** Cap on an inbound Q envelope (base64): a sealed line plus its wire metadata. */
const MAX_QENV_LENGTH = MAX_CIPHERTEXT_LENGTH * 2 + 8_192;
/** The whole 3-loop calibration must finish within this, or the channel stays on Base. */
export const Q_CALIBRATION_TIMEOUT_MS = 15_000;
/** Lines held in the tension buffer at once per peer; beyond this they are delivered directly. */
const MAX_HELD_PER_PEER = 64;
/** After a timing discard, re-handshake (so the sender re-sends) after this, doubling per discard in a row. */
const Q_DISCARD_RETRY_BASE_MS = 1_000;
/** Discard-driven re-handshakes in a row before waiting for the next ordinary one. */
const Q_DISCARD_RETRY_LIMIT = 5;
/** Calibration id of a sever that ends any shell this session holds (we have none to name). */
const SEVER_ANY = '*';
/** Sever reasons about the link itself, shown to both sides as sent (anything else reads "They un-entangled."). */
const SHARED_SEVER_REASONS = new Set([
  'Network clocks are still settling. Try again in a moment.',
  'The link is too slow to entangle.',
  'Calibration failed.',
]);
/** At most one no-shell sever per link in this window. */
const NO_SHELL_SEVER_EVERY_MS = 2_000;
/** Open pages read the history again once a run of handed-over pages has paused this long. */
const HISTORY_PAUSE_MS = 200;

export type DirectMessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface DirectMessageRecord {
  id: string;
  conversationId: string;
  /** Mesh peer id of the other side of the conversation. */
  peerId: string;
  /** User id of the other side of the conversation. */
  peerUserId: string;
  senderId: string;
  text: string;
  timestamp: number;
  /** For lines we received: has the local user seen it. Our own lines are always read. */
  read: boolean;
  /** Delivery state of our own lines; received lines are 'delivered'. */
  status: DirectMessageStatus;
  seq: number;
  vector: Record<string, number>;
  /** True when the text is sealed at rest and this session cannot open it yet. */
  locked?: boolean;
}

export interface DirectMessageStore {
  /** With `sealedOnly` it fails rather than store words the history key can't seal. */
  put(record: DirectMessageRecord, sealedOnly?: boolean): Promise<void>;
  get(id: string): Promise<DirectMessageRecord | undefined>;
  byConversation(conversationId: string): Promise<DirectMessageRecord[]>;
  all(): Promise<DirectMessageRecord[]>;
  /** The namespace this device has seen a user prove, if any. */
  getPin(userId: string): Promise<DmNamespace | undefined>;
  putPin(ns: DmNamespace): Promise<void>;
  /** Can its words be opened now? */
  canOpen?(): Promise<boolean>;
}

export interface DirectMessageMesh {
  /** Our own link id; bound into handshake proofs so they cannot be replayed from another link. */
  getPeerId?(): string;
  getConnectedPeerIds(): string[];
  send(channel: string, peerId: string, payload: unknown): Promise<boolean>;
  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void;
}

export interface DirectMessageIdentity {
  userId: string;
  displayName: string;
  /** The account's public identity key (base64 SPKI). */
  identityKey?: string;
  /** Signs handshakes while the account is unlocked; without it hellos are unproven. */
  signer?: () => Promise<DmSigner | null>;
  /**
   * Auto-accept incoming Q Encryption requests (the Custom Secure Q switch).
   * Defaults to the saved switch on this device.
   */
  autoAcceptEntanglement?: () => boolean;
  /**
   * The shared network epoch clock that stamps, ticks and times the Q shell.
   * Defaults to `networkNow()`, which every connected peer already agrees on.
   */
  epochNow?: () => number;
  /** Payload weight for calibration probes, best available first. */
  probeWeight?: () => ProbeWeight | Promise<ProbeWeight>;
  /**
   * True while the user has manually locked their wallet. Direct messages
   * pause entirely until it is unlocked: nothing is sent, and incoming
   * handshakes and lines are left unacknowledged so the sender re-sends
   * them after the unlock.
   */
  isLocked?: () => boolean | Promise<boolean>;
}

/** What we know about the other side of a link once it has said hello. */
export interface DirectPeerSession {
  peerId: string;
  userId: string;
  displayName: string;
  conversationId: string;
  /**
   * True when the peer proved its user id (identity-key signature) and its
   * namespace (cold-wallet signature) for this session key.
   */
  verified: boolean;
  /** The proven namespace, when verified. */
  namespaceId?: string;
  discriminator?: string;
  /** Short fingerprint of the session key pair, for display. */
  fingerprint: string;
  establishedAt: number;
}

/**
 * Q Encryption phase for one link. Base Encryption is active in every phase;
 * only 'entangled' adds the outer shell.
 */
export type QPhase = 'base' | 'requested' | 'incoming' | 'calibrating' | 'entangled';

export interface QStatus {
  peerId: string;
  phase: QPhase;
  /** Calibration loop in progress (1, 2 or 3). */
  loop?: 1 | 2 | 3;
  /** Locked window once entangled. */
  metric?: QMetric;
  /** Current elastic horizon (ℓ_max stretched by observed jitter). */
  horizonMs?: number;
  /** Packets judged by the tri-state gate since entangling. */
  counts?: Record<ArrivalState, number>;
  /** Transit of the most recent gated packet, offset-corrected. */
  lastTransitMs?: number;
  /** Why the channel went (back) to Base, when it did. */
  reason?: string;
}

export type DirectMessageEvent =
  | { type: 'q'; status: QStatus }
  | { type: 'message'; record: DirectMessageRecord }
  | { type: 'status'; record: DirectMessageRecord }
  /** Lines or their states came from another of this member's devices. */
  | { type: 'history' }
  | { type: 'session'; session: DirectPeerSession }
  | { type: 'typing'; peerId: string; conversationId: string; typing: boolean }
  /** A hello claimed a user whose pinned namespace it could not prove. */
  | { type: 'rejected'; peerId: string; userId: string; displayName: string; reason: string };

type Wire =
  | { v: number; kind: 'hello'; userId: string; displayName: string; pub: string; proof?: DmHelloProof; reply?: boolean }
  | { v: number; kind: 'msg'; id: string; conversationId: string; senderId: string; ts: number; seq: number; vector: Record<string, number>; iv: string; ct: string }
  | { v: number; kind: 'ack'; ids: string[] }
  | { v: number; kind: 'read'; ids: string[] }
  | { v: number; kind: 'typing'; typing: boolean }
  /** Q control (request, calibration, sever), sealed with the Base session key. */
  | { v: number; kind: 'qctl'; iv: string; ct: string }
  /** A sealed Base 'msg' wire wrapped in the Q outer shell. */
  | { v: number; kind: 'qmsg'; env: ManifoldEnvelope };

type QCtl =
  | { t: 'request'; cal: string; nonce: string }
  | { t: 'accept'; cal: string; nonce: string }
  | { t: 'decline'; cal: string }
  | { t: 'probe'; cal: string; loop: 1 | 2; i: number; t0: number; pad: string }
  | { t: 'echo'; cal: string; loop: 1 | 2; i: number; t0: number; t1: number; t2: number }
  | { t: 'matrix'; cal: string; m: LoopMeasure }
  | { t: 'lock'; cal: string }
  | { t: 'sever'; cal: string; reason?: string };

/** Stable id for the conversation between two users, the same on both sides. */
export function conversationIdFor(a: string, b: string): string {
  return `dm:${[a, b].sort().join(':')}`;
}

/** Associated data binding a line's metadata to its ciphertext. */
export function messageAad(m: { id: string; conversationId: string; senderId: string; ts: number; seq: number; vector: Record<string, number> }): Uint8Array {
  const vector = Object.keys(m.vector).sort().map((k) => [k, m.vector[k]]);
  return new TextEncoder().encode(JSON.stringify([WIRE_VERSION, m.id, m.conversationId, m.senderId, m.ts, m.seq, vector]));
}

function isStr(v: unknown, max = 512): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= max;
}

function isIdList(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= 200 && v.every((x) => isStr(x, 200));
}

function isVector(v: unknown): v is Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length <= 4 && entries.every(([k, n]) => k.length <= 200 && typeof n === 'number' && Number.isFinite(n) && n >= 0);
}

/** Test/internal: shape-check an inbound payload; anything else is dropped. */
export function parseWire(raw: unknown): Wire | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Record<string, unknown>;
  if (w.v !== WIRE_VERSION) return null;
  switch (w.kind) {
    case 'hello':
      if (!isStr(w.userId, 200) || !isStr(w.pub, 256)) return null;
      return {
        v: WIRE_VERSION,
        kind: 'hello',
        userId: w.userId,
        displayName: typeof w.displayName === 'string' ? w.displayName.slice(0, 80) : '',
        pub: w.pub,
        proof: parseHelloProof(w.proof) ?? undefined,
        reply: w.reply === true,
      };
    case 'msg':
      if (!isStr(w.id, 200) || !isStr(w.conversationId, 500) || !isStr(w.senderId, 200)) return null;
      if (typeof w.ts !== 'number' || !Number.isFinite(w.ts)) return null;
      if (typeof w.seq !== 'number' || !Number.isFinite(w.seq) || !isVector(w.vector)) return null;
      if (!isStr(w.iv, 64) || !isStr(w.ct, MAX_CIPHERTEXT_LENGTH)) return null;
      return w as unknown as Wire;
    case 'ack':
    case 'read':
      return isIdList(w.ids) ? { v: WIRE_VERSION, kind: w.kind, ids: w.ids } : null;
    case 'typing':
      return { v: WIRE_VERSION, kind: 'typing', typing: w.typing === true };
    case 'qctl':
      if (!isStr(w.iv, 64) || !isStr(w.ct, MAX_QCTL_LENGTH)) return null;
      return { v: WIRE_VERSION, kind: 'qctl', iv: w.iv, ct: w.ct };
    case 'qmsg': {
      const e = w.env as Record<string, unknown> | undefined;
      if (!e || typeof e !== 'object' || e.v !== 1) return null;
      if (typeof e.tick !== 'number' || !Number.isFinite(e.tick) || typeof e.sentAt !== 'number' || !Number.isFinite(e.sentAt)) return null;
      if (!isStr(e.iv, 64) || !isStr(e.ct, MAX_QENV_LENGTH)) return null;
      return { v: WIRE_VERSION, kind: 'qmsg', env: { v: 1, tick: e.tick, sentAt: e.sentAt, iv: e.iv, ct: e.ct } };
    }
    default:
      return null;
  }
}

async function deriveConversationKey(
  privateKey: CryptoKey,
  ownPub: string,
  peerPub: string,
  conversationId: string,
): Promise<{ key: CryptoKey; qBase: CryptoKey }> {
  const peerKey = await crypto.subtle.importKey(
    'raw',
    base64ToArrayBuffer(peerPub),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, privateKey, 256);
  const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const salt = new TextEncoder().encode([ownPub, peerPub].sort().join('|'));
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(`swarm-dm-v1|${conversationId}`) },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  // The same ECDH secret seeds Q Encryption (with fresh nonces per
  // entanglement); the base key above is never touched by it.
  return { key, qBase: hkdf };
}

/** Q Encryption's shared seed for one entanglement, as a non-extractable HKDF key. */
async function deriveQSeed(qBase: CryptoKey, conversationId: string, cal: string, nonceA: string, nonceB: string): Promise<CryptoKey> {
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(`${nonceA}|${nonceB}`),
      info: new TextEncoder().encode(`swarm-dm-q-v1|${conversationId}|${cal}`),
    },
    qBase,
    256,
  );
  return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
}

const qctlAad = (conversationId: string, senderId: string) =>
  new TextEncoder().encode(`swarm-dm-qctl|${WIRE_VERSION}|${conversationId}|${senderId}`);

function randomToken(bytes = 16): string {
  return arrayBufferToBase64(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}

/**
 * The first release's peers require a finite `offsetMs` in the matrix. On the
 * shared network clock the offset is 0, so send that and stay readable to them.
 */
function legacyMatrix(m: LoopMeasure): LoopMeasure & { offsetMs: number } {
  return { ...m, offsetMs: 0 };
}

function isLoopMeasure(v: unknown): v is LoopMeasure {
  if (!v || typeof v !== 'object') return false;
  const m = v as Record<string, unknown>;
  return ['rttMs', 'forwardMs', 'spreadMs'].every((k) => typeof m[k] === 'number' && Number.isFinite(m[k] as number))
    && (m.rttMs as number) >= 0 && (m.forwardMs as number) >= 0 && (m.spreadMs as number) >= 0;
}

/** Shape-check a decrypted Q control payload. */
function parseQCtl(raw: unknown): QCtl | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (!isStr(c.cal, 64)) return null;
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
  switch (c.t) {
    case 'request':
    case 'accept':
      return isStr(c.nonce, 64) ? { t: c.t, cal: c.cal, nonce: c.nonce } : null;
    case 'decline':
    case 'lock':
      return { t: c.t, cal: c.cal };
    case 'sever':
      return { t: 'sever', cal: c.cal, reason: typeof c.reason === 'string' ? c.reason.slice(0, 120) : undefined };
    case 'probe':
      if ((c.loop !== 1 && c.loop !== 2) || !num(c.i) || !num(c.t0) || typeof c.pad !== 'string' || c.pad.length > 4096) return null;
      return { t: 'probe', cal: c.cal, loop: c.loop, i: c.i as number, t0: c.t0 as number, pad: c.pad };
    case 'echo':
      if ((c.loop !== 1 && c.loop !== 2) || !num(c.i) || !num(c.t0) || !num(c.t1) || !num(c.t2)) return null;
      return { t: 'echo', cal: c.cal, loop: c.loop, i: c.i as number, t0: c.t0 as number, t1: c.t1 as number, t2: c.t2 as number };
    case 'matrix':
      return isLoopMeasure(c.m) ? { t: 'matrix', cal: c.cal, m: c.m } : null;
    default:
      return null;
  }
}

interface QState {
  phase: QPhase;
  cal: string;
  /** Initiator runs Loop 1 and the responder Loop 2. */
  role: 'initiator' | 'responder';
  nonceA?: string;
  nonceB?: string;
  loop?: 1 | 2 | 3;
  samples: ProbeSample[];
  mine?: LoopMeasure;
  theirs?: LoopMeasure;
  metric?: QMetric;
  seed?: CryptoKey;
  tension?: TensionBuffer;
  counts: Record<ArrivalState, number>;
  lastTransitMs?: number;
  timer?: ReturnType<typeof setTimeout>;
  held: Set<ReturnType<typeof setTimeout>>;
}

function freshQ(phase: QPhase = 'base', role: QState['role'] = 'initiator', cal = ''): QState {
  return { phase, role, cal, samples: [], counts: { accept: 0, wait: 0, discard: 0 }, held: new Set() };
}

async function keyFingerprint(a: string, b: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([a, b].sort().join('|')));
  return Array.from(new Uint8Array(digest).slice(0, 4)).map((x) => x.toString(16).padStart(2, '0')).join('');
}

interface InternalSession extends DirectPeerSession {
  /** When we last asked this link for a fresh handshake over a line we could not open. */
  rekeyAskedAt?: number;
  peerPub: string;
  key: CryptoKey;
  qBase: CryptoKey;
}

export class DirectMessenger {
  private keyPair: Promise<{ privateKey: CryptoKey; pub: string }>;
  private sessions = new Map<string, InternalSession>();
  /** Links whose handshakes or lines arrived while locked, greeted on unlock. */
  private deferred = new Set<string>();
  /** Waiters for a session with a peer (peerId -> resolvers). */
  private sessionWaiters = new Map<string, Array<(s: DirectPeerSession | null) => void>>();
  private clocks = new Map<string, Record<string, number>>();
  /** Q Encryption state per link; absent means Base only. */
  private q = new Map<string, QState>();
  /** Timing-discard retry per link: discards in a row and the pending re-handshake. */
  private discardRetry = new Map<string, { n: number; timer?: ReturnType<typeof setTimeout> }>();
  /** When each link was last told we hold no shell. */
  private noShellSentAt = new Map<string, number>();
  private listeners = new Set<(e: DirectMessageEvent) => void>();
  private off: (() => void) | null = null;
  private historyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Serialises inbound handling so a hello is applied before the lines behind it. */
  private inbound: Promise<void> = Promise.resolve();

  constructor(
    private readonly mesh: DirectMessageMesh,
    private readonly store: DirectMessageStore,
    readonly identity: DirectMessageIdentity,
  ) {
    this.keyPair = (async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
      return { privateKey: pair.privateKey, pub: arrayBufferToBase64(raw) };
    })();
  }

  start(): void {
    if (this.off) return;
    this.off = this.mesh.onMessage(DM_CHANNEL, (peerId, payload) => {
      this.inbound = this.inbound
        .then(() => this.handle(peerId, payload))
        .catch((err) => console.warn('[DirectMessages] inbound failed', err));
    });
  }

  stop(): void {
    this.off?.();
    this.off = null;
    for (const waiters of this.sessionWaiters.values()) for (const w of waiters) w(null);
    this.sessionWaiters.clear();
    for (const peerId of [...this.q.keys()]) this.dropQ(peerId);
    for (const r of this.discardRetry.values()) if (r.timer) clearTimeout(r.timer);
    this.discardRetry.clear();
    clearTimeout(this.historyTimer);
    this.listeners.clear();
  }

  subscribe(listener: (e: DirectMessageEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  getSession(peerId: string): DirectPeerSession | undefined {
    const s = this.sessions.get(peerId);
    return s ? publicSession(s) : undefined;
  }

  /**
   * Entangle with a connected peer: say hello and resolve once both sides
   * hold the conversation key (null if the peer does not answer in time).
   */
  /** True while direct messages are paused by a manual wallet lock. */
  async locked(): Promise<boolean> {
    try {
      return Boolean(await this.identity.isLocked?.());
    } catch {
      return false;
    }
  }

  async connect(peerId: string, timeoutMs = 8_000): Promise<DirectPeerSession | null> {
    if (await this.locked()) return null;
    const existing = this.sessions.get(peerId);
    if (existing) {
      // Refresh: the peer answers, and any line still waiting is re-sent.
      void this.refresh(peerId);
      return publicSession(existing);
    }
    const wait = new Promise<DirectPeerSession | null>((resolve) => {
      const list = this.sessionWaiters.get(peerId) ?? [];
      list.push(resolve);
      this.sessionWaiters.set(peerId, list);
      setTimeout(() => {
        const current = this.sessionWaiters.get(peerId);
        if (!current) return;
        const i = current.indexOf(resolve);
        if (i >= 0) current.splice(i, 1);
        resolve(this.sessions.get(peerId) ? publicSession(this.sessions.get(peerId)!) : null);
      }, timeoutMs);
    });
    await this.sendHello(peerId, false);
    return wait;
  }

  /**
   * Re-handshake with a peer we already hold a session with (e.g. its link
   * just came back). Our hello makes it re-send its pending lines; its reply
   * makes us re-send ours.
   */
  async refresh(peerId: string): Promise<void> {
    if (!this.sessions.has(peerId) || (await this.locked())) return;
    await this.sendHello(peerId, false);
  }

  /**
   * After an unlock: say hello again on every connected link we hold a
   * session with, so both sides re-send what waited while we were locked.
   */
  async resume(): Promise<void> {
    if (await this.locked()) return;
    const connected = new Set(this.mesh.getConnectedPeerIds());
    const targets = new Set([...this.sessions.keys(), ...this.deferred]);
    this.deferred.clear();
    for (const peerId of targets) {
      if (connected.has(peerId)) await this.sendHello(peerId, false);
    }
  }

  /** Re-send one of our lines that was not delivered. */
  async retry(id: string): Promise<void> {
    const r = await this.store.get(id);
    if (!r || r.locked || r.senderId !== this.identity.userId || r.status === 'delivered' || r.status === 'read') return;
    const session = this.sessions.get(r.peerId);
    if (!session || session.conversationId !== r.conversationId) {
      await this.connect(r.peerId);
      return;
    }
    await this.transmit(session, r);
  }

  async history(conversationId: string): Promise<DirectMessageRecord[]> {
    const rows = await this.store.byConversation(conversationId);
    return rows.sort((a, b) => a.timestamp - b.timestamp || a.seq - b.seq);
  }

  /** Unread received lines per conversation. */
  async unreadCounts(): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const r of await this.store.all()) {
      if (r.senderId === this.identity.userId || r.read) continue;
      counts.set(r.conversationId, (counts.get(r.conversationId) ?? 0) + 1);
    }
    return counts;
  }

  /** Encrypt and send a line; it is stored first, so it survives a failed send. */
  async send(peerId: string, text: string): Promise<DirectMessageRecord | null> {
    const body = text.trim().slice(0, CHAT_MESSAGE_MAX_LENGTH);
    if (!body || (await this.locked())) return null;
    await assertMayAct();
    const session = this.sessions.get(peerId) ?? (await this.connect(peerId).then(() => this.sessions.get(peerId)));
    if (!session) return null;
    const me = this.identity.userId;
    const clock = await this.clockFor(session.conversationId);
    clock[me] = (clock[me] ?? 0) + 1;
    const record: DirectMessageRecord = {
      id: crypto.randomUUID(),
      conversationId: session.conversationId,
      peerId,
      peerUserId: session.userId,
      senderId: me,
      text: body,
      // Strictly after every line already in this conversation.
      timestamp: Math.max(Date.now(), (await this.lastTimestamp(session.conversationId)) + 1),
      read: true,
      status: 'sending',
      seq: clock[me],
      vector: { ...clock },
    };
    await this.store.put(record);
    this.emit({ type: 'message', record });
    await this.transmit(session, record);
    return record;
  }

  async setTyping(peerId: string, typing: boolean): Promise<void> {
    if (!this.sessions.has(peerId) || (await this.locked())) return;
    await this.mesh.send(DM_CHANNEL, peerId, { v: WIRE_VERSION, kind: 'typing', typing }).catch(() => false);
  }

  /** Mark received lines in a conversation read, and tell the sender. */
  async markRead(conversationId: string): Promise<void> {
    if (await this.locked()) return; // sealed lines have not been read
    const rows = await this.store.byConversation(conversationId);
    const unread = rows.filter((r) => r.senderId !== this.identity.userId && !r.read);
    if (unread.length === 0) return;
    for (const r of unread) {
      const next = { ...r, read: true };
      await this.store.put(next);
      this.emit({ type: 'status', record: next });
    }
    const peerId = unread[unread.length - 1].peerId;
    if (this.mesh.getConnectedPeerIds().includes(peerId)) {
      await this.mesh.send(DM_CHANNEL, peerId, { v: WIRE_VERSION, kind: 'read', ids: unread.map((r) => r.id).slice(-200) }).catch(() => false);
    }
  }

  // ── This member's other devices (`account/messageMirror.ts`) ───────

  private async canHandOver(): Promise<boolean> {
    return !(await this.locked()) && (await this.store.canOpen?.()) !== false;
  }

  /** Every line held, without its words; null while they can't be opened. */
  async held(): Promise<DirectMessageRecord[] | null> {
    return (await this.canHandOver()) ? this.store.all() : null;
  }

  /** These lines for another device of this member; null while they can't be opened. */
  async handOver(ids: string[]): Promise<HandedLine[] | null> {
    const lines: HandedLine[] = [];
    for (const id of ids) {
      const r = await this.store.get(id);
      if (r && !r.locked) lines.push(toHandedLine(this.identity.userId, r));
    }
    return (await this.canHandOver()) ? lines : null;
  }

  /** Store lines from another device of this member. Returns the valid ones; null when they couldn't be stored. */
  takeOver(raw: unknown[]): Promise<HandedLine[] | null> {
    const run = this.inbound.then(() => this.take(raw)).catch(() => null);
    this.inbound = run.then(() => undefined);
    return run;
  }

  private async take(raw: unknown[]): Promise<HandedLine[] | null> {
    if (!(await this.canHandOver())) return null;
    const me = this.identity.userId;
    const lines = raw.map((l) => readHandedLine(me, l)).filter((l): l is HandedLine => l !== null);
    let changed = false;
    for (const l of lines) {
      const conversationId = conversationIdFor(me, l.with);
      const here = await this.store.get(l.id);
      if (here && (here.conversationId !== conversationId || (here.senderId === me) !== l.mine)) continue;
      const state = here ? Math.max(stateOf(me, here), l.state) : l.state;
      // A copy whose words can't be opened here is replaced by one that can.
      if (here && !here.locked && state === stateOf(me, here)) continue;
      await this.store.put(here && !here.locked ? { ...here, ...atState(l.mine, state) } : {
        id: l.id, conversationId, peerId: l.link, peerUserId: l.with, senderId: l.mine ? me : l.with,
        text: l.text, timestamp: l.ts, seq: l.seq, vector: { [me]: l.clock[0], [l.with]: l.clock[1] },
        ...atState(l.mine, state, l.failed),
      }, true);
      // What is written here next comes after it.
      this.clocks.delete(conversationId);
      changed = true;
    }
    if (changed) {
      clearTimeout(this.historyTimer);
      this.historyTimer = setTimeout(() => this.emit({ type: 'history' }), HISTORY_PAUSE_MS);
    }
    return lines;
  }

  // ── Q Encryption (opt-in outer shell over Base Encryption) ─────────

  /** Q Encryption status for a link; 'base' when none is running. */
  getQStatus(peerId: string): QStatus {
    return this.qStatus(peerId);
  }

  /** The link a user is reachable on with a live session, if any. */
  findPeerForUser(userId: string): string | undefined {
    for (const s of this.sessions.values()) if (s.userId === userId) return s.peerId;
    return undefined;
  }

  /**
   * Ask a peer to entangle: once they accept, the 3-loop calibration runs
   * and both sides lock Q Encryption. Base Encryption stays underneath.
   */
  async requestEntanglement(peerId: string): Promise<boolean> {
    if (await this.locked()) return false;
    const session = this.sessions.get(peerId) ?? (await this.connect(peerId).then(() => this.sessions.get(peerId)));
    if (!session) return false;
    const current = this.q.get(peerId);
    if (current && current.phase !== 'base') {
      // Both asked at once: accepting theirs is the same as asking.
      if (current.phase === 'incoming') return this.acceptEntanglement(peerId);
      return true; // already asked, calibrating or entangled
    }
    const q = freshQ('requested', 'initiator', randomToken(12));
    q.nonceA = randomToken();
    this.setQ(peerId, q);
    this.armQTimeout(peerId, q);
    await this.sendQCtl(peerId, { t: 'request', cal: q.cal, nonce: q.nonceA });
    return true;
  }

  /** Accept a pending incoming request and start calibrating. */
  async acceptEntanglement(peerId: string): Promise<boolean> {
    const q = this.q.get(peerId);
    if (!q || q.phase !== 'incoming' || !this.sessions.has(peerId)) return false;
    q.nonceB = randomToken();
    q.phase = 'calibrating';
    q.loop = 1;
    this.armQTimeout(peerId, q);
    this.emitQ(peerId);
    await this.sendQCtl(peerId, { t: 'accept', cal: q.cal, nonce: q.nonceB });
    return true;
  }

  /** Decline a pending incoming request; the channel stays on Base. */
  async declineEntanglement(peerId: string): Promise<void> {
    const q = this.q.get(peerId);
    if (!q || q.phase !== 'incoming') return;
    await this.sendQCtl(peerId, { t: 'decline', cal: q.cal });
    this.resetQ(peerId, 'You declined the request.');
  }

  /**
   * Un-entangle: the single exit. Tells the peer, drops the shell and its
   * seed, and the channel continues on Base Encryption.
   */
  async unentangle(peerId: string, reason = 'Un-entangled.'): Promise<void> {
    const q = this.q.get(peerId);
    if (!q || q.phase === 'base') return;
    await this.sendQCtl(peerId, { t: 'sever', cal: q.cal, reason });
    this.resetQ(peerId, reason);
  }

  // ── internals ─────────────────────────────────────────────────────

  private emit(e: DirectMessageEvent): void {
    for (const l of this.listeners) {
      try { l(e); } catch { /* ignore */ }
    }
  }

  private async sendHello(peerId: string, reply: boolean): Promise<void> {
    const { pub } = await this.keyPair;
    let proof: DmHelloProof | undefined;
    const self = this.mesh.getPeerId?.();
    if (self && this.identity.signer) {
      try {
        const signer = await this.identity.signer();
        if (signer && signer.userId === this.identity.userId) {
          proof = await createHelloProof(signer, { pub, fromPeerId: self, toPeerId: peerId });
        }
      } catch {
        /* locked: the hello goes unproven */
      }
    }
    await this.mesh.send(DM_CHANNEL, peerId, {
      v: WIRE_VERSION,
      kind: 'hello',
      userId: this.identity.userId,
      displayName: this.identity.displayName,
      pub,
      proof,
      reply,
    }).catch(() => false);
  }

  private async clockFor(conversationId: string): Promise<Record<string, number>> {
    let clock = this.clocks.get(conversationId);
    if (!clock) {
      clock = {};
      for (const r of await this.store.byConversation(conversationId)) {
        for (const [k, n] of Object.entries(r.vector ?? {})) clock[k] = Math.max(clock[k] ?? 0, n);
        clock[r.senderId] = Math.max(clock[r.senderId] ?? 0, r.seq ?? 0);
      }
      this.clocks.set(conversationId, clock);
    }
    return clock;
  }

  private async lastTimestamp(conversationId: string): Promise<number> {
    const rows = await this.store.byConversation(conversationId);
    return rows.reduce((max, r) => Math.max(max, r.timestamp), 0);
  }

  private async transmit(session: InternalSession, record: DirectMessageRecord): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const meta = {
      id: record.id,
      conversationId: record.conversationId,
      senderId: record.senderId,
      ts: record.timestamp,
      seq: record.seq,
      vector: record.vector,
    };
    let ok = false;
    try {
      const ct = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: messageAad(meta) as BufferSource },
        session.key,
        new TextEncoder().encode(record.text),
      );
      const wire = {
        v: WIRE_VERSION,
        kind: 'msg' as const,
        ...meta,
        iv: arrayBufferToBase64(iv.buffer),
        ct: arrayBufferToBase64(ct),
      };
      // Base Encryption is already complete above; Q only wraps the sealed wire.
      const q = this.q.get(session.peerId);
      if (q?.phase === 'entangled' && q.seed) {
        const env = await wrapOuterShell(new TextEncoder().encode(JSON.stringify(wire)), q.seed, this.epochNow());
        ok = await this.mesh.send(DM_CHANNEL, session.peerId, { v: WIRE_VERSION, kind: 'qmsg', env });
      } else {
        ok = await this.mesh.send(DM_CHANNEL, session.peerId, wire);
      }
    } catch {
      ok = false;
    }
    const current = (await this.store.get(record.id)) ?? record;
    if (current.status === 'delivered' || current.status === 'read') return;
    const next: DirectMessageRecord = { ...current, status: ok ? 'sent' : 'failed' };
    await this.store.put(next);
    this.emit({ type: 'status', record: next });
  }

  private async handle(peerId: string, payload: unknown): Promise<void> {
    const wire = parseWire(payload);
    if (!wire) return;
    // Locked: take no new handshakes or lines. Without our answer or ack the
    // sender keeps them and re-sends once we unlock and say hello again.
    if ((wire.kind === 'hello' || wire.kind === 'msg' || wire.kind === 'qmsg' || wire.kind === 'qctl') && (await this.locked())) {
      // Remember who tried, so unlocking greets them even with no session
      // here (e.g. this app reloaded while locked).
      if (this.deferred.size < MAX_DEFERRED_PEERS) this.deferred.add(peerId);
      return;
    }
    switch (wire.kind) {
      case 'hello':
        return this.onHello(peerId, wire);
      case 'msg':
        return this.onMsg(peerId, wire);
      case 'ack':
        return this.onReceipt(peerId, wire.ids, 'delivered');
      case 'read':
        return this.onReceipt(peerId, wire.ids, 'read');
      case 'typing': {
        const s = this.sessions.get(peerId);
        if (s) this.emit({ type: 'typing', peerId, conversationId: s.conversationId, typing: wire.typing });
        return;
      }
      case 'qctl':
        return this.onQCtl(peerId, wire);
      case 'qmsg':
        return this.onQMsg(peerId, wire.env);
    }
  }

  private async onHello(peerId: string, hello: Extract<Wire, { kind: 'hello' }>): Promise<void> {
    if (hello.userId === this.identity.userId) return;
    const prior = this.sessions.get(peerId);
    const changed = !prior || prior.peerPub !== hello.pub || prior.userId !== hello.userId;
    // Check identity on every hello unless this exact session key is
    // already proven: a peer that was locked may unlock and prove itself
    // later, and a pin set meanwhile must still be enforced.
    if (changed || !prior?.verified) {
      const proven = hello.proof
        ? await verifyHelloProof(hello.proof, {
          userId: hello.userId,
          pub: hello.pub,
          transportPeerId: peerId,
          selfPeerId: this.mesh.getPeerId?.(),
        })
        : null;
      // Namespaces protect a user id: once this device has seen a user
      // prove a namespace, only a hello proving that same namespace may
      // speak for them.
      const pin = await this.store.getPin(hello.userId).catch(() => undefined);
      if (pin && (!proven || proven.identityKey !== pin.identityKey || proven.namespaceId !== pin.namespaceId)) {
        this.reject(peerId, hello, proven ? 'namespace does not match' : 'no namespace proof');
        return;
      }
      if (proven && !pin) await this.store.putPin(proven).catch(() => undefined);

      let session: InternalSession;
      if (changed) {
        const { privateKey, pub } = await this.keyPair;
        const conversationId = conversationIdFor(this.identity.userId, hello.userId);
        let derived: { key: CryptoKey; qBase: CryptoKey };
        try {
          derived = await deriveConversationKey(privateKey, pub, hello.pub, conversationId);
        } catch {
          return; // not a valid P-256 point
        }
        // A new session key ends any Q shell: its seed came from the old one.
        if (prior) this.resetQ(peerId, 'The secure session was renewed.');
        session = {
          peerId,
          userId: hello.userId,
          displayName: hello.displayName || hello.userId.slice(0, 8),
          conversationId,
          verified: Boolean(proven),
          namespaceId: proven?.namespaceId,
          discriminator: proven?.discriminator,
          fingerprint: await keyFingerprint(pub, hello.pub),
          establishedAt: Date.now(),
          peerPub: hello.pub,
          key: derived.key,
          qBase: derived.qBase,
        };
      } else if (proven) {
        // Same key, now proven: upgrade the session in place.
        session = { ...prior!, verified: true, namespaceId: proven.namespaceId, discriminator: proven.discriminator };
      } else {
        session = prior!;
      }
      if (changed || session !== prior) {
        this.sessions.set(peerId, session);
        this.emit({ type: 'session', session: publicSession(session) });
      }
      const waiters = this.sessionWaiters.get(peerId);
      this.sessionWaiters.delete(peerId);
      for (const w of waiters ?? []) w(publicSession(session));
    }
    // Answer an opening hello so the other side derives the same key; never
    // answer a reply, or two peers would bounce hellos forever.
    if (!hello.reply) await this.sendHello(peerId, true);
    await this.resendUndelivered(peerId);
  }

  private reject(peerId: string, hello: Extract<Wire, { kind: 'hello' }>, reason: string): void {
    // A link that cannot prove the pinned namespace loses any session it had.
    const prior = this.sessions.get(peerId);
    if (prior && prior.userId === hello.userId) {
      this.sessions.delete(peerId);
      this.resetQ(peerId, 'The link could not prove its namespace.');
    }
    this.emit({ type: 'rejected', peerId, userId: hello.userId, displayName: hello.displayName, reason });
    const waiters = this.sessionWaiters.get(peerId);
    this.sessionWaiters.delete(peerId);
    for (const w of waiters ?? []) w(null);
  }

  /** Re-seal and re-send our lines the peer has not acknowledged yet. */
  private async resendUndelivered(peerId: string): Promise<void> {
    const session = this.sessions.get(peerId);
    if (!session) return;
    const rows = await this.history(session.conversationId);
    // Only to the link each line was addressed to. A hello only claims a
    // user id; it does not prove it, so a different link announcing the
    // same user never receives earlier lines without the user choosing to
    // send to it.
    const pending = rows
      .filter((r) => r.senderId === this.identity.userId && r.peerId === peerId && !r.locked
        && (r.status === 'sending' || r.status === 'sent' || r.status === 'failed'))
      .slice(-RESEND_LIMIT);
    for (const r of pending) await this.transmit(session, r);
  }

  private async onMsg(peerId: string, msg: Extract<Wire, { kind: 'msg' }>): Promise<void> {
    const session = this.sessions.get(peerId);
    if (!session) {
      // We lost our session (reload): ask for a fresh handshake; the
      // sender re-sends once it has the new key.
      await this.sendHello(peerId, false);
      return;
    }
    if (msg.senderId !== session.userId || msg.conversationId !== session.conversationId) return;
    const existing = await this.store.get(msg.id);
    if (existing) {
      await this.mesh.send(DM_CHANNEL, peerId, { v: WIRE_VERSION, kind: 'ack', ids: [msg.id] }).catch(() => false);
      return;
    }
    let text: string;
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(base64ToArrayBuffer(msg.iv)), additionalData: messageAad(msg) as BufferSource },
        session.key,
        base64ToArrayBuffer(msg.ct),
      );
      text = new TextDecoder().decode(plain).slice(0, CHAT_MESSAGE_MAX_LENGTH);
    } catch {
      // Sealed under a key we no longer hold, or tampered with: re-key. The
      // answer re-sends every line, so a line that can never be opened would
      // ask again at once and keep both devices at it forever: pause between asks.
      const now = performance.now();
      if (session.rekeyAskedAt !== undefined && now - session.rekeyAskedAt < REKEY_PAUSE_MS) return;
      session.rekeyAskedAt = now;
      await this.sendHello(peerId, false);
      return;
    }
    if (!text.trim()) return;
    const clock = await this.clockFor(session.conversationId);
    for (const [k, n] of Object.entries(msg.vector)) clock[k] = Math.max(clock[k] ?? 0, n);
    clock[msg.senderId] = Math.max(clock[msg.senderId] ?? 0, msg.seq);
    const record: DirectMessageRecord = {
      id: msg.id,
      conversationId: session.conversationId,
      peerId,
      peerUserId: session.userId,
      senderId: msg.senderId,
      text,
      // A clock far from ours means a wrong device clock: place it on arrival.
      timestamp: Math.abs(msg.ts - Date.now()) > 5 * 60_000 ? Date.now() : msg.ts,
      // A reaction isn't a message to catch up on.
      read: !!readReaction(text),
      status: 'delivered',
      seq: msg.seq,
      vector: { ...msg.vector },
    };
    await this.store.put(record);
    this.emit({ type: 'message', record });
    await this.mesh.send(DM_CHANNEL, peerId, { v: WIRE_VERSION, kind: 'ack', ids: [msg.id] }).catch(() => false);
  }

  // ── Q internals ───────────────────────────────────────────────────

  private epochNow(): number {
    try {
      const t = (this.identity.epochNow ?? networkNow)();
      return Number.isFinite(t) ? t : Date.now();
    } catch {
      return Date.now();
    }
  }

  private qStatus(peerId: string): QStatus {
    const q = this.q.get(peerId);
    if (!q) return { peerId, phase: 'base' };
    return {
      peerId,
      phase: q.phase,
      loop: q.phase === 'calibrating' ? q.loop : undefined,
      metric: q.phase === 'entangled' ? q.metric : undefined,
      horizonMs: q.phase === 'entangled' ? q.tension?.horizonMs : undefined,
      counts: q.phase === 'entangled' ? { ...q.counts } : undefined,
      lastTransitMs: q.lastTransitMs,
      reason: q.phase === 'base' ? (q as QState & { reason?: string }).reason : undefined,
    };
  }

  private emitQ(peerId: string): void {
    this.emit({ type: 'q', status: this.qStatus(peerId) });
  }

  private setQ(peerId: string, q: QState): void {
    const prior = this.q.get(peerId);
    if (prior && prior !== q) this.clearQTimers(prior);
    this.q.set(peerId, q);
    this.emitQ(peerId);
  }

  private clearQTimers(q: QState): void {
    if (q.timer) clearTimeout(q.timer);
    q.timer = undefined;
  }

  /** Forget a link's Q state without an event (shutdown). Held lines stay unacknowledged, so the sender re-sends them. */
  private dropQ(peerId: string): void {
    const q = this.q.get(peerId);
    if (q) {
      this.clearQTimers(q);
      for (const t of q.held) clearTimeout(t);
      q.held.clear();
    }
    this.q.delete(peerId);
  }

  /** Back to Base Encryption with a reason; held lines still drain. */
  private resetQ(peerId: string, reason: string): void {
    const prior = this.q.get(peerId);
    if (!prior || prior.phase === 'base') return;
    this.clearQTimers(prior);
    const next = freshQ('base') as QState & { reason?: string };
    next.reason = reason;
    this.q.set(peerId, next);
    this.emitQ(peerId);
  }

  private armQTimeout(peerId: string, q: QState): void {
    this.clearQTimers(q);
    q.timer = setTimeout(() => {
      if (this.q.get(peerId) !== q || q.phase === 'entangled') return;
      void this.sendQCtl(peerId, { t: 'sever', cal: q.cal, reason: 'calibration timed out' });
      this.resetQ(peerId, q.phase === 'requested' ? 'They did not answer the request.' : 'Calibration timed out.');
    }, Q_CALIBRATION_TIMEOUT_MS);
  }

  private async sendQCtl(peerId: string, ctl: QCtl): Promise<boolean> {
    const session = this.sessions.get(peerId);
    if (!session) return false;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: qctlAad(session.conversationId, this.identity.userId) as BufferSource },
        session.key,
        new TextEncoder().encode(JSON.stringify(ctl)),
      );
      return await this.mesh.send(DM_CHANNEL, peerId, {
        v: WIRE_VERSION,
        kind: 'qctl',
        iv: arrayBufferToBase64(iv.buffer),
        ct: arrayBufferToBase64(ct),
      });
    } catch {
      return false;
    }
  }

  private async probeWeight(): Promise<ProbeWeight> {
    try {
      const w = await this.identity.probeWeight?.();
      return w && w in PROBE_PAD_BYTES ? w : 'ping';
    } catch {
      return 'ping';
    }
  }

  private async sendProbe(peerId: string, q: QState, loop: 1 | 2, i: number): Promise<void> {
    const pad = randomToken(PROBE_PAD_BYTES[await this.probeWeight()]);
    await this.sendQCtl(peerId, { t: 'probe', cal: q.cal, loop, i, t0: this.epochNow(), pad });
  }

  private async onQCtl(peerId: string, wire: Extract<Wire, { kind: 'qctl' }>): Promise<void> {
    const session = this.sessions.get(peerId);
    if (!session) return;
    let ctl: QCtl | null = null;
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(base64ToArrayBuffer(wire.iv)), additionalData: qctlAad(session.conversationId, session.userId) as BufferSource },
        session.key,
        base64ToArrayBuffer(wire.ct),
      );
      ctl = parseQCtl(JSON.parse(new TextDecoder().decode(plain)));
    } catch {
      return; // not from this session's peer
    }
    if (!ctl) return;
    const receivedAt = this.epochNow();
    const q = this.q.get(peerId);

    // The other side holds no shell (it un-entangled while we could not hear it,
    // or lost its state): drop ours. Sealed with the Base key, so only our peer can send it.
    if (ctl.t === 'sever' && ctl.cal === SEVER_ANY) {
      if (q && q.phase === 'entangled') this.resetQ(peerId, 'They un-entangled.');
      return;
    }

    if (ctl.t === 'request') {
      if (q && q.phase !== 'base') {
        if (q.cal === ctl.cal) return; // duplicate
        if (q.phase === 'requested') {
          // Both asked at once: the lower user id stays initiator.
          if (this.identity.userId < session.userId) return;
        } else if (q.phase === 'entangled') {
          // They lost their state (e.g. a reload kept the link): start over.
        } else {
          return;
        }
      }
      const next = freshQ('incoming', 'responder', ctl.cal);
      next.nonceA = ctl.nonce;
      const wantedIt = q?.phase === 'requested';
      this.setQ(peerId, next);
      this.armQTimeout(peerId, next);
      let auto = wantedIt;
      if (!auto) {
        try { auto = (this.identity.autoAcceptEntanglement ?? isCustomSecureQEnabled)(); } catch { auto = false; }
      }
      if (auto) await this.acceptEntanglement(peerId);
      return;
    }
    if (!q || q.cal !== ctl.cal) return;

    switch (ctl.t) {
      case 'decline':
        if (q.phase === 'requested') this.resetQ(peerId, 'They declined the request.');
        return;
      case 'sever':
        this.resetQ(peerId, SHARED_SEVER_REASONS.has(ctl.reason ?? '') ? ctl.reason! : ctl.reason === 'calibration timed out' ? 'Calibration timed out.' : 'They un-entangled.');
        return;
      case 'accept':
        if (q.phase !== 'requested' || q.role !== 'initiator') return;
        q.nonceB = ctl.nonce;
        q.phase = 'calibrating';
        q.loop = 1;
        this.emitQ(peerId);
        await this.sendProbe(peerId, q, 1, 0);
        return;
      case 'probe': {
        if (q.phase !== 'calibrating') return;
        await this.sendQCtl(peerId, { t: 'echo', cal: q.cal, loop: ctl.loop, i: ctl.i, t0: ctl.t0, t1: receivedAt, t2: this.epochNow() });
        // Loop 2: once Loop 1's last probe is echoed, the responder sends its own wave.
        if (q.role === 'responder' && ctl.loop === 1 && ctl.i === PROBES_PER_LOOP - 1 && q.loop === 1) {
          q.loop = 2;
          q.samples = [];
          this.emitQ(peerId);
          await this.sendProbe(peerId, q, 2, 0);
        }
        return;
      }
      case 'echo': {
        const myLoop = q.role === 'initiator' ? 1 : 2;
        if (q.phase !== 'calibrating' || ctl.loop !== myLoop || q.mine) return;
        q.samples.push({ t0: ctl.t0, t1: ctl.t1, t2: ctl.t2, t3: receivedAt });
        if (ctl.i < PROBES_PER_LOOP - 1) {
          await this.sendProbe(peerId, q, myLoop, ctl.i + 1);
          return;
        }
        const m = measureLoop(q.samples);
        if (!m) {
          await this.unentangle(peerId, 'Calibration failed.');
          return;
        }
        q.mine = m;
        // Loop 3 opens with the responder's matrix; the initiator answers it.
        if (q.role === 'responder') {
          q.loop = 3;
          this.emitQ(peerId);
          await this.sendQCtl(peerId, { t: 'matrix', cal: q.cal, m: legacyMatrix(m) });
        } else if (q.theirs) {
          await this.completeMatrix(peerId, q, session);
        }
        return;
      }
      case 'matrix':
        if (q.phase !== 'calibrating' || q.theirs) return;
        q.theirs = ctl.m;
        if (q.mine) await this.completeMatrix(peerId, q, session);
        return;
      case 'lock':
        if (q.role !== 'initiator' || q.phase !== 'calibrating' || !q.seed) return;
        this.enterEntangled(peerId, q);
        return;
    }
  }

  /** Loop 3: derive the shared metric and seed from both timing matrices. */
  private async completeMatrix(peerId: string, q: QState, session: InternalSession): Promise<void> {
    if (!q.mine || !q.theirs || !q.nonceA || !q.nonceB) return;
    if (!clocksSettled(q.mine, q.theirs)) {
      await this.unentangle(peerId, 'Network clocks are still settling. Try again in a moment.');
      return;
    }
    const metric = deriveMetric(q.mine, q.theirs);
    if (!metric) {
      await this.unentangle(peerId, 'The link is too slow to entangle.');
      return;
    }
    q.metric = metric;
    q.loop = 3;
    q.seed = await deriveQSeed(session.qBase, session.conversationId, q.cal, q.nonceA, q.nonceB);
    q.tension = new TensionBuffer(metric);
    if (this.q.get(peerId) !== q) return;
    if (q.role === 'initiator') {
      // Answer the responder's matrix; we lock when they confirm.
      this.emitQ(peerId);
      await this.sendQCtl(peerId, { t: 'matrix', cal: q.cal, m: legacyMatrix(q.mine) });
    } else {
      this.enterEntangled(peerId, q);
      await this.sendQCtl(peerId, { t: 'lock', cal: q.cal });
    }
  }

  /** Ask the sender to re-send after a timing discard, backing off; gives up after a few in a row. */
  private scheduleDiscardRetry(peerId: string): void {
    const r = this.discardRetry.get(peerId) ?? { n: 0 };
    if (r.timer || r.n >= Q_DISCARD_RETRY_LIMIT) return;
    const delay = Q_DISCARD_RETRY_BASE_MS * 2 ** r.n;
    r.n += 1;
    r.timer = setTimeout(() => {
      r.timer = undefined;
      void this.refresh(peerId);
    }, delay);
    this.discardRetry.set(peerId, r);
  }

  private enterEntangled(peerId: string, q: QState): void {
    this.clearQTimers(q);
    q.phase = 'entangled';
    q.loop = undefined;
    q.samples = [];
    this.emitQ(peerId);
  }

  /** Tri-state gate: open the shell, then accept, hold or discard by transit. */
  private async onQMsg(peerId: string, env: ManifoldEnvelope): Promise<void> {
    const q = this.q.get(peerId);
    if (!q?.seed || !q.tension || !q.mine) {
      // No shell here (we un-entangled or reloaded): tell them to drop theirs.
      const last = this.noShellSentAt.get(peerId) ?? 0;
      if (this.sessions.has(peerId) && Date.now() - last >= NO_SHELL_SEVER_EVERY_MS) {
        this.noShellSentAt.set(peerId, Date.now());
        await this.sendQCtl(peerId, { t: 'sever', cal: SEVER_ANY, reason: 'no shell' });
        // Then a hello, so they re-send this line on Base.
        await this.refresh(peerId);
      }
      return;
    }
    const innerBytes = await openOuterShell(env, q.seed);
    if (!innerBytes) return; // forged or wrong seed: never touches the metric
    let inner: Wire | null = null;
    try { inner = parseWire(JSON.parse(new TextDecoder().decode(innerBytes))); } catch { inner = null; }
    if (!inner || inner.kind !== 'msg') return;
    // Raw transit against the sender's stamp; both read the shared epoch clock.
    const transitMs = Math.round(this.epochNow() - env.sentAt);
    const decision = q.tension.classify(transitMs);
    q.counts[decision.state] += 1;
    q.lastTransitMs = transitMs;
    if (decision.state === 'discard') {
      // Dropped cleanly and unacknowledged; the shell stays up. A bounded
      // re-handshake makes the sender re-send it once the link settles.
      this.emitQ(peerId);
      this.scheduleDiscardRetry(peerId);
      return;
    }
    const retry = this.discardRetry.get(peerId);
    if (retry && !retry.timer) this.discardRetry.delete(peerId);
    q.tension.admit(transitMs);
    this.emitQ(peerId);
    if (decision.state === 'accept' || decision.holdMs <= 0 || q.held.size >= MAX_HELD_PER_PEER) {
      await this.onMsg(peerId, inner);
      return;
    }
    const msg = inner;
    const timer = setTimeout(() => {
      q.held.delete(timer);
      this.inbound = this.inbound
        .then(async () => {
          // Locked while it was held: leave it unacknowledged, like any line
          // arriving while locked, so the sender re-sends it after unlock.
          if (await this.locked()) {
            if (this.deferred.size < MAX_DEFERRED_PEERS) this.deferred.add(peerId);
            return;
          }
          await this.onMsg(peerId, msg);
        })
        .catch((err) => console.warn('[DirectMessages] held line failed', err));
    }, decision.holdMs);
    q.held.add(timer);
  }

  private async onReceipt(peerId: string, ids: string[], status: 'delivered' | 'read'): Promise<void> {
    const session = this.sessions.get(peerId);
    if (!session) return;
    for (const id of ids) {
      const r = await this.store.get(id);
      if (!r || r.senderId !== this.identity.userId || r.conversationId !== session.conversationId) continue;
      if (r.status === 'read' || r.status === status) continue;
      const next = { ...r, status };
      await this.store.put(next);
      this.emit({ type: 'status', record: next });
    }
  }
}

function publicSession(s: InternalSession): DirectPeerSession {
  return {
    peerId: s.peerId,
    userId: s.userId,
    displayName: s.displayName,
    conversationId: s.conversationId,
    verified: s.verified,
    namespaceId: s.namespaceId,
    discriminator: s.discriminator,
    fingerprint: s.fingerprint,
    establishedAt: s.establishedAt,
  };
}

// ── IndexedDB store and app singleton ─────────────────────────────────

const STORE_NAME = 'direct_messages';

/** Stored row: the text is sealed under the account's wrapped history key when it is open. */
type StoredRecord = Omit<DirectMessageRecord, 'locked'> & {
  sealed?: SealedText;
  /** The line's own id, when the row had to be kept under another. */
  lineId?: string;
};

const PIN_KEY = (userId: string) => `dm-namespace-pin:${userId}`;
const HISTORY_KEY = (userId: string) => `dm-history-key:${userId}`;

/** Same-tab fallback for when the Web Locks API is missing. */
const localLocks = new Map<string, Promise<unknown>>();

/** Run `fn` while holding a lock shared by every tab of this origin. */
async function exclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (locks?.request) return locks.request(name, fn) as Promise<T>;
  const prev = localLocks.get(name) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  localLocks.set(name, run.catch(() => undefined));
  return run;
}

/**
 * The account's DM history key, unwrapped from its AES-KW wrap under the
 * namespace-bound KEK. Null while the account is locked: the key is
 * dropped the moment the wallet locks and reopened only after it unlocks.
 */
export function createHistoryKeyring(
  userId: string,
  signer: () => Promise<DmSigner | null>,
  isLocked: () => boolean | Promise<boolean> = () => false,
): () => Promise<CryptoKey | null> {
  let opened: Promise<CryptoKey | null> | null = null;
  return async () => {
    if (await isLocked()) {
      opened = null;
      return null;
    }
    if (!opened) {
      opened = (async () => {
        const s = await signer();
        if (!s || s.userId !== userId) return null;
        const { get, put } = await import('../store');
        type Saved = { k: string; v: { wrapped: string; namespaceId: string } };
        // Read, create and store under one cross-tab lock, so two tabs never
        // each mint a history key and leave one tab's lines unreadable.
        return exclusive(HISTORY_KEY(userId), async () => {
          const saved = await get<Saved>('meta', HISTORY_KEY(userId));
          const wrapped = saved?.v.namespaceId === s.namespaceId ? saved.v.wrapped : undefined;
          const { key, wrapped: out, created } = await openHistoryKey(s, wrapped);
          if (!created) return key;
          await put('meta', { k: HISTORY_KEY(userId), v: { wrapped: out, namespaceId: s.namespaceId } });
          // Whatever is stored wins, should a writer without the lock race us.
          const stored = await get<Saved>('meta', HISTORY_KEY(userId));
          if (stored && stored.v.wrapped !== out) return (await openHistoryKey(s, stored.v.wrapped)).key;
          return key;
        });
      })().catch(() => null);
      // A locked session may unlock later: try again next time.
      void opened.then((k) => { if (!k) opened = null; });
    }
    return opened;
  };
}

/** True while the signed-in account's wallet is locked (on this tab or another). */
async function appWalletLocked(): Promise<boolean> {
  try {
    const { isWalletExplicitlyLocked } = await import('../auth');
    return isWalletExplicitlyLocked();
  } catch {
    return false;
  }
}

/**
 * The history in this browser. `owner` is the account reading it: a browser can
 * hold several, and when two of them write to each other both keep a copy of
 * the same line, each sealed under its own key.
 */
export function createIndexedDbDirectMessageStore(
  historyKey: () => Promise<CryptoKey | null> = async () => null,
  owner?: string,
): DirectMessageStore {
  const isOurs = (row: StoredRecord) => !owner
    || (row.peerUserId !== owner && row.conversationId === conversationIdFor(owner, row.peerUserId));
  /** Our row of a line, and where it is or would be kept. */
  const find = async (id: string): Promise<{ at: string; row?: StoredRecord }> => {
    const { get } = await import('../store');
    const row = await get<StoredRecord>(STORE_NAME, id);
    if (!row || isOurs(row)) return { at: id, row };
    const at = `${id}|${owner}`;
    return { at, row: await get<StoredRecord>(STORE_NAME, at) };
  };
  const keep = async (at: string, row: Omit<StoredRecord, 'lineId'>) => {
    const { put } = await import('../store');
    await put(STORE_NAME, at === row.id ? row : { ...row, id: at, lineId: row.id });
  };
  const open = async (stored: StoredRecord | undefined, key: CryptoKey | null): Promise<DirectMessageRecord | undefined> => {
    if (!stored) return undefined;
    const { sealed, lineId, ...rest } = stored;
    const row = { ...rest, id: lineId ?? stored.id };
    if (!sealed) {
      // Written before the history key was open: seal it now.
      if (key && row.text) {
        await keep(stored.id, { ...row, text: '', sealed: await sealText(key, row.id, row.conversationId, row.text) });
      }
      return row;
    }
    if (!key) return { ...row, text: '', locked: true };
    try {
      return { ...row, text: await openText(key, row.id, row.conversationId, sealed) };
    } catch {
      return { ...row, text: '', locked: true };
    }
  };
  return {
    async put(record, sealedOnly) {
      const { at, row: existing } = await find(record.id);
      const { locked, ...row } = record;
      // A locked row's text is unknown here: keep its sealed copy, change the rest.
      if (locked && existing?.sealed) {
        await keep(at, { ...row, text: '', sealed: existing.sealed });
        return;
      }
      const key = locked ? null : await historyKey();
      if (!key && sealedOnly) throw new Error('Direct messages are locked');
      await keep(at, key ? { ...row, text: '', sealed: await sealText(key, row.id, row.conversationId, row.text) } : row);
    },
    async get(id) {
      return open((await find(id)).row, await historyKey());
    },
    async byConversation(conversationId) {
      const { getAllByIndex } = await import('../store');
      const rows = (await getAllByIndex<StoredRecord>(STORE_NAME, 'conversationId', conversationId)).filter(isOurs);
      const key = await historyKey();
      const out: DirectMessageRecord[] = [];
      for (const r of rows) out.push((await open(r, key))!);
      return out;
    },
    async all() {
      const { getAll } = await import('../store');
      // Counting unread needs no text; skip unsealing.
      return (await getAll<StoredRecord>(STORE_NAME)).filter(isOurs).map(({ sealed: _sealed, lineId, ...r }) => ({ ...r, id: lineId ?? r.id }));
    },
    async canOpen() {
      return (await historyKey()) !== null;
    },
    async getPin(userId) {
      const { get } = await import('../store');
      return (await get<{ k: string; v: DmNamespace }>('meta', PIN_KEY(userId)))?.v;
    },
    async putPin(ns) {
      const { put } = await import('../store');
      await put('meta', { k: PIN_KEY(ns.userId), v: ns });
    },
  };
}

let active: DirectMessenger | null = null;
const activeListeners = new Set<(m: DirectMessenger | null) => void>();

/** Start (or restart for a new account) the app's direct messenger. */
export function startDirectMessages(mesh: DirectMessageMesh, identity: DirectMessageIdentity): DirectMessenger {
  if (active && active.identity.userId === identity.userId) return active;
  active?.stop();
  // Keep the signer while the wallet stays unlocked; drop it (and its key
  // material) the moment the wallet locks, here or in another tab.
  let cached: DmSigner | null = null;
  const signer = identity.signer ?? (async () => {
    if (await appWalletLocked()) {
      cached = null;
      return null;
    }
    if (!cached) cached = await loadAppDmSigner(identity.userId, identity.identityKey);
    return cached;
  });
  active = new DirectMessenger(
    mesh,
    createIndexedDbDirectMessageStore(createHistoryKeyring(identity.userId, signer, identity.signer ? undefined : appWalletLocked), identity.userId),
    {
      ...identity,
      signer,
      isLocked: identity.isLocked ?? appWalletLocked,
      probeWeight: identity.probeWeight ?? (() => appProbeWeight(identity.userId)),
    },
  );
  active.start();
  const messenger = active;
  // A request that waits for a manual accept also lands in Notifications.
  messenger.subscribe((e) => {
    if (e.type !== 'q' || e.status.phase !== 'incoming') return;
    const s = messenger.getSession(e.status.peerId);
    if (s) void notifyEntanglementRequest(identity.userId, s);
  });
  for (const l of activeListeners) l(active);
  return active;
}

/**
 * The heaviest probe weight this account can stand behind: a Hollow Coin
 * container, else a Credit ledger record, else a ping. Only the size is used;
 * no coin or ledger data is sent.
 */
async function appProbeWeight(userId: string): Promise<ProbeWeight> {
  try {
    const { getUserWalletCoins } = await import('../blockchain/coinWrap');
    if ((await getUserWalletCoins(userId)).some((c) => !c.wrappedTokens?.length)) return 'hollow-coin';
  } catch { /* no coin store */ }
  try {
    const { getCreditBalance } = await import('../credits');
    if ((await getCreditBalance(userId)) > 0) return 'credit-record';
  } catch { /* no credits store */ }
  return 'ping';
}

async function notifyEntanglementRequest(userId: string, s: DirectPeerSession): Promise<void> {
  try {
    if (getDirectMessenger()?.getQStatus(s.peerId).phase !== 'incoming') return;
    const { createNotification } = await import('../notifications');
    await createNotification({
      userId,
      type: 'entanglement',
      triggeredBy: s.userId,
      triggeredByName: s.displayName,
      content: 'asked to entangle your direct messages with Q Encryption.',
    });
  } catch {
    /* best effort: the request still shows in Messenger */
  }
}

export function stopDirectMessages(): void {
  active?.stop();
  active = null;
  for (const l of activeListeners) l(null);
}

export function getDirectMessenger(): DirectMessenger | null {
  return active;
}

export function onDirectMessengerChange(listener: (m: DirectMessenger | null) => void): () => void {
  activeListeners.add(listener);
  return () => { activeListeners.delete(listener); };
}
