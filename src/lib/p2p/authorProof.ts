/**
 * Whose words are these? Posts, comments and projects carry their author's (or
 * owner's) signature over what they wrote, and every place that stores
 * something a peer sent settles it here first:
 *
 *  - a signature that doesn't match its author is refused;
 *  - only the author's newer signature changes what is already held, and nobody
 *    else's copy changes the signed-in member's own work;
 *  - an item from before signatures is kept and shown as unverified. From
 *    ENTRY_PROOF_CUTOFF_MS a new item needs its author's signature.
 *
 * What others add to an item (reactions, unlocks, project members, posts and
 * plans) is not the author's, so it still merges from any peer by time.
 */
import { ENTRY_PROOF_CUTOFF_MS } from '@/lib/blockchain/issuance';
import { networkNow } from '@/lib/time/networkClock';
import { ENTITY_USER_ID } from '@/lib/entityIdentity';
import { proveAs, provenBy, proveWith, stableText, type IdentityProof } from './identityProof';

export type AuthoredKind = 'post' | 'comment' | 'project';
export type AuthorStanding = 'proven' | 'unproven' | 'refused';
type Row = Record<string, unknown>;

/** Fields the signature covers. */
const SIGNED: Record<AuthoredKind, readonly string[]> = {
  post: [
    'id', 'author', 'projectId', 'type', 'content', 'mentions', 'manifestIds', 'createdAt', 'nsfw', 'tags',
    'walled', 'wallCoinId', 'unlockCostTokenId', 'unlockCostTicker', 'unlockCostAmount',
  ],
  comment: ['id', 'postId', 'author', 'text', 'mentions', 'createdAt', 'parentId', 'deletedAt'],
  project: ['id', 'owner', 'name', 'description', 'profile', 'settings', 'tags'],
};

/** Fields other members add to. */
const SHARED: Record<AuthoredKind, readonly string[]> = {
  post: [
    'reactions', 'reactionTombstones', 'likes', 'commentCount', 'comments', 'editedAt',
    'unlockedBy', 'walledCommunityUnlocked', 'nftMetadata',
  ],
  comment: [],
  project: ['members', 'feedIndex', 'planner', 'tasks', 'hubBuild', 'meta'],
};

export function authorOf(kind: AuthoredKind, item: Row): string {
  const id = kind === 'project' ? item.owner : item.author;
  return typeof id === 'string' ? id : '';
}

function signedText(kind: AuthoredKind, item: Row): string {
  const covered: Row = {};
  for (const field of SIGNED[kind]) covered[field] = item[field];
  if (kind === 'post') {
    const stream = item.stream as Row | null | undefined;
    // Which room a live post opens. Whether it has ended is the room's to say.
    if (stream) covered.stream = { roomId: stream.roomId, projectId: stream.projectId, visibility: stream.visibility };
    if (Array.isArray(item.mediaCoins)) covered.mediaCoins = item.mediaCoins.map((m: Row) => m.merkleRoot);
  }
  return `swarm-author:v1:${kind}\n${stableText(covered)}`;
}

function signedAt(item: Row): number {
  return Date.parse((item.authorProof as IdentityProof | undefined)?.signedAt ?? '') || 0;
}

export async function authorStanding(kind: AuthoredKind, item: Row): Promise<AuthorStanding> {
  if (item.authorProof === undefined || item.authorProof === null) return 'unproven';
  return (await provenBy(authorOf(kind, item), signedText(kind, item), item.authorProof)) ? 'proven' : 'refused';
}

/**
 * The item with its author's signature. Unchanged when the signature it has
 * still covers it, when it is someone else's, or when the key isn't at hand
 * (then it is signed by `proveOwnContent` once the wallet is unlocked).
 */
export async function signAuthored<T extends object>(kind: AuthoredKind, item: T): Promise<T> {
  const row = item as Row;
  if ((await authorStanding(kind, row)) === 'proven') return item;
  // Always later than the signature it replaces, whatever this clock says.
  const at = new Date(Math.max(networkNow(), signedAt(row) + 1)).toISOString();
  const authorProof = await proveAs(authorOf(kind, row), signedText(kind, row), at);
  if (authorProof) return { ...item, authorProof };
  const { getCurrentUser } = await import('../auth');
  if (getCurrentUser()?.id !== authorOf(kind, row)) return item;
  await noteUnsigned(kind, String(row.id));
  const { authorProof: _stale, ...bare } = row;
  void _stale;
  return bare as T;
}

/** The item signed by its author's key, which is held here for them (a caretaker's bot). */
export async function signAuthoredWith<T extends object>(keys: { publicKey: string; privateKey: string }, kind: AuthoredKind, item: T): Promise<T> {
  return { ...item, authorProof: await proveWith(keys, signedText(kind, item as Row), new Date(networkNow()).toISOString()) };
}

export interface SettleContext {
  incoming: AuthorStanding;
  /** The held copy carries its author's own signature. */
  heldProven: boolean;
  /** The signed-in member. */
  selfId: string | null;
  now?: number;
}

/** What to store for an item a peer sent, or null to leave things as they are. */
export function settleAuthored(kind: AuthoredKind, incoming: Row, held: Row | null | undefined, ctx: SettleContext): Row | null {
  if (ctx.incoming === 'refused') return null;
  const author = authorOf(kind, incoming);
  const proven = ctx.incoming === 'proven';
  const now = ctx.now ?? networkNow();
  // Infinity speaks from every member's device, so no one key can sign for it.
  const open = author === ENTITY_USER_ID;
  if (!held) return proven || open || now < ENTRY_PROOF_CUTOFF_MS || madeBeforeProofs(kind, incoming) ? incoming : null;
  if (authorOf(kind, held) !== author) return null;

  const incomingNewer = editedAt(kind, incoming) >= editedAt(kind, held);
  const takeWords = proven
    ? !ctx.heldProven || signedAt(incoming) > signedAt(held)
    : !ctx.heldProven && incomingNewer && (open || (author !== ctx.selfId && now < ENTRY_PROOF_CUTOFF_MS));
  if (!takeWords && !(incomingNewer && SHARED[kind].length > 0)) return null;

  const words = takeWords ? incoming : held;
  const shared = incomingNewer ? incoming : held;
  const next: Row = kind === 'project' ? { ...held, ...words } : { ...words };
  for (const field of SHARED[kind]) {
    const value = shared[field] ?? (kind === 'project' ? held[field] : undefined);
    if (value === undefined) delete next[field];
    else next[field] = value;
  }
  // This device's own notes about its copy are never a peer's to change, apart
  // from a post or comment going private with its project.
  for (const field of Object.keys(next)) if (field.startsWith('_')) delete next[field];
  for (const field of Object.keys(held)) if (field.startsWith('_')) next[field] = held[field];
  if (incoming._privateProject) next._privateProject = incoming._privateProject;
  if (kind === 'post') carryRoomState(next, shared);
  return next;
}

/** A live post keeps the signed room; its live, ended and recording state comes from the newer copy. */
function carryRoomState(next: Row, shared: Row): void {
  const room = next.stream as Row | null | undefined;
  const state = shared.stream as Row | null | undefined;
  if (!room || !state || room.roomId !== state.roomId) return;
  next.stream = { ...state, roomId: room.roomId, projectId: room.projectId, visibility: room.visibility };
}

function madeBeforeProofs(kind: AuthoredKind, item: Row): boolean {
  const made = kind === 'project' ? (item.meta as Row | undefined)?.createdAt : item.createdAt;
  return Date.parse(String(made ?? '')) < ENTRY_PROOF_CUTOFF_MS;
}

/**
 * Is there anything in `copy` that `before` had not come to yet? Never true
 * both ways round, so passing on only such copies always comes to an end.
 */
export function isLaterCopy(kind: AuthoredKind, copy: Row, before: Row | null | undefined): boolean {
  return !before || editedAt(kind, copy) > editedAt(kind, before) || signedAt(copy) > signedAt(before);
}

function editedAt(kind: AuthoredKind, item: Row): number {
  const meta = item.meta as Row | undefined;
  const at = kind === 'project' ? meta?.updatedAt ?? meta?.createdAt : item.editedAt ?? item.createdAt;
  return Date.parse(String(at ?? '')) || 0;
}

/** A post changes author only when the first author's account was merged into the new one, by its own signature. */
async function movedByMerge(kind: AuthoredKind, incoming: Row, held: Row): Promise<boolean> {
  const link = incoming.mergedFrom as { retiringId?: unknown; masterId?: unknown } | undefined;
  if (kind !== 'post' || !link || held.author === incoming.author) return false;
  if (link.retiringId !== held.author || link.masterId !== incoming.author) return false;
  const { verifyMergeAttestation } = await import('../blockchain/accountMerge');
  return verifyMergeAttestation(link);
}

const STORE = { post: 'posts', comment: 'comments', project: 'projects' } as const;

/** Store `next` only if the stored copy is still `held`. False when something else changed it first. */
async function replaceUnchanged(kind: AuthoredKind, id: string, held: Row | null, next: Row): Promise<boolean> {
  const { openDB } = await import('../store');
  const db = await openDB();
  return new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction(STORE[kind], 'readwrite');
    const store = tx.objectStore(STORE[kind]);
    const req = store.get(id);
    let same = false;
    req.onsuccess = () => {
      same = stableText(req.result ?? null) === stableText(held);
      if (same) store.put(next);
    };
    tx.oncomplete = () => resolve(same);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export interface PeerItemResult {
  /** What was stored just now, or null when the peer's copy changed nothing. */
  stored: Row | null;
  /** What this device holds afterwards, if anything. */
  held: Row | null;
}

/**
 * Settle an item a peer sent and store the outcome. `prepare` has the last
 * word on the record to store. The signatures are checked outside the
 * database transaction, so if the held copy changed meanwhile (the member
 * edited it, or a second peer sent it too) it is settled again.
 */
export async function storeFromPeer(
  kind: AuthoredKind, item: object, prepare?: (settled: Row, held: Row | null) => Row,
): Promise<PeerItemResult> {
  const incoming = item as Row;
  const id = incoming.id;
  if (typeof id !== 'string' || !id) return { stored: null, held: null };
  const [{ get }, { getCurrentUser }, standing] = await Promise.all([
    import('../store'), import('../auth'), authorStanding(kind, incoming),
  ]);
  for (;;) {
    const held = (await get<Row>(STORE[kind], id)) ?? null;
    // An old public copy never comes back over something that went private.
    if (held?._privateProject && held._privateProject !== incoming._privateProject) return { stored: null, held };
    const moved = !!held && standing === 'proven' && (await movedByMerge(kind, incoming, held));
    const base = moved ? { ...held, author: incoming.author } : held;
    const heldProven = !!held && !moved && (await authorStanding(kind, held)) === 'proven';
    const settled = settleAuthored(kind, incoming, base, { incoming: standing, heldProven, selfId: getCurrentUser()?.id ?? null })
      // Nothing newer in it, but the caller may still have something of its own to merge.
      ?? (prepare && held && standing !== 'refused' && authorOf(kind, held) === authorOf(kind, incoming) ? held : null);
    if (!settled) return { stored: null, held };
    const next = prepare ? prepare(settled, held) : settled;
    if (held && stableText(next) === stableText(held)) return { stored: null, held };
    if (await replaceUnchanged(kind, id, held, next)) return { stored: next, held: next };
  }
}

// ── Work written while the key was locked, and posts from before signatures ──

/** One row per item, so two tabs noting work at once can't overwrite each other. */
const UNSIGNED_PREFIX = 'author-proof:unsigned:';
interface UnsignedNote { k: string; v: { kind: AuthoredKind; id: string } }

async function noteUnsigned(kind: AuthoredKind, id: string): Promise<void> {
  try {
    const { put } = await import('../store');
    await put<UnsignedNote>('meta', { k: `${UNSIGNED_PREFIX}${kind}:${id}`, v: { kind, id } });
  } catch { /* storage unavailable: it stays unverified */ }
}

let proving: Promise<Array<{ kind: AuthoredKind; item: Row }>> | null = null;

/**
 * Sign what this member wrote without a signature: work done while the wallet
 * was locked, and older posts this device's own content key shows it wrote.
 * Returns what was newly signed, to send to peers.
 */
export function proveOwnContent(): Promise<Array<{ kind: AuthoredKind; item: Row }>> {
  proving ??= signOwn().finally(() => { proving = null; });
  return proving;
}

async function signOwn(): Promise<Array<{ kind: AuthoredKind; item: Row }>> {
  const [{ get, getAll, remove }, { getCurrentUser }, { verifyPostSignature }, { peekRendezvousPublicKey }] = await Promise.all([
    import('../store'), import('../auth'), import('./replication'), import('./rendezvousIdentity'),
  ]);
  const me = getCurrentUser()?.id;
  if (!me || !(await proveAs(me, 'ready', new Date(0).toISOString()))) return [];
  const signed: Array<{ kind: AuthoredKind; item: Row }> = [];

  /** Sign the copy stored right now; if it changes meanwhile, sign the changed one instead. */
  const sign = async (kind: AuthoredKind, id: string, mine: (item: Row) => boolean | Promise<boolean>): Promise<boolean> => {
    for (;;) {
      const item = await get<Row>(STORE[kind], id);
      if (!item) return true;
      if (authorOf(kind, item) !== me || !(await mine(item))) return false;
      const next = await signAuthored(kind, item);
      if (next === item) return true;
      if (!next.authorProof) return false;
      if (!(await replaceUnchanged(kind, id, item, next))) continue;
      signed.push({ kind, item: next });
      return true;
    }
  };

  // Releases 307 and 308 kept every note in one row.
  const together = (await get<{ v?: UnsignedNote['v'][] }>('meta', 'author-proof:unsigned'))?.v ?? [];
  for (const { kind, id } of together) await noteUnsigned(kind, id);
  if (together.length > 0) await remove('meta', 'author-proof:unsigned');

  const notes = (await getAll<UnsignedNote>('meta')).filter((row) => typeof row.k === 'string' && row.k.startsWith(UNSIGNED_PREFIX));
  for (const note of notes) {
    if (await sign(note.v.kind, note.v.id, () => true)) await remove('meta', note.k);
  }
  const device = peekRendezvousPublicKey();
  const fromThisDevice = (post: Row) => !post.authorProof && post.signerPublicKey === device && verifyPostSignature(post as never);
  for (const post of device ? await getAll<Row>('posts') : []) {
    if (post.author === me && !post.authorProof && post.signerPublicKey === device) await sign('post', String(post.id), fromThisDevice);
  }
  return signed;
}
