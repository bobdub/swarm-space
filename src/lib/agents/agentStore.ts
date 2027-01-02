/**
 * A caretaker's bots, and which of their sessions may act.
 *
 * A bot is a saved slot: its name, its signing key, the peer id kept for it
 * and its link's secret. Slots belong to the caretaker's account, so they go
 * with it to their other devices (`account/recordKinds.ts`), and the bot's own
 * browser is never given any of the keys. They are encrypted at rest with a
 * non-extractable key made on this device for each account.
 *
 * Sessions stay on this device, because the bot is connected to it. An ask is
 * a session waiting for the caretaker, and a pair is one that was let in.
 * Each exists only while it counts, and every call looks the pair up again,
 * so a Revoke counts at once, whichever tab it was pressed in.
 *
 * Time is this device's own clock: peers can nudge the network clock.
 */
import { getCurrentUser } from '@/lib/auth';
import { computeUserId } from '@/lib/crypto';
import { cleanBotName, makeBotKeys, randomHex } from '@/lib/hotbox/hotboxWire';
import { newNodeId } from '@/lib/p2p/nodeIdentity';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { onSiteWork, tellSiteWork } from '@/lib/sites/draftChanges';
import { makeAgentTag } from './agentVouch';

export interface AgentSlot {
  /** The bot's account id: the hash of its public key. */
  id: string;
  name: string;
  /** The key the bot's posts are signed with. Held here and never sent to the bot. */
  publicKey: string;
  privateKey: string;
  /** The link's secret. */
  secret: string;
  /** The node id kept for the bot. */
  nodeId: string;
  /** The caretaker's signed word that this bot is theirs (`agentVouch.ts`). */
  tag: string;
  updatedAt: number;
}

export interface AgentAsk {
  owner: string;
  bot: string;
  /** The waiting session's public key. */
  key: string;
  at: number;
  /** Set once approved: what the bot has to say back. */
  code?: string;
  tries: number;
}

export interface AgentPair { owner: string; bot: string; key: string; at: number }

export type AgentStanding = 'waiting' | 'confirm' | 'paired';
export type ConfirmResult = 'paired' | 'wrong' | 'locked' | 'gone';

/** How long a session waits, for the approval and the code together. */
export const ASK_MS = 20 * 60_000;
export const MAX_AGENTS = 10;
const MAX_TRIES = 5;

const DB_NAME = 'swarm-agents';
const SLOTS = 'slots';
const KEYS = 'keys';
const ASKS = 'asks';
const PAIRS = 'pairs';

interface StoredSlot { owner: string; id: string; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }

const enc = new TextEncoder();
let dbPromise: Promise<IDBDatabase> | null = null;

const req = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(tx.error);
});

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        for (const name of [SLOTS, ASKS, PAIRS]) {
          open.result.createObjectStore(name, { keyPath: ['owner', name === SLOTS ? 'id' : 'bot'] }).createIndex('owner', 'owner');
        }
        open.result.createObjectStore(KEYS);
      };
      open.onsuccess = () => {
        // Deleting the account wipes every database: don't hold this one open.
        open.result.onversionchange = () => closeAgents();
        resolve(open.result);
      };
      open.onerror = () => reject(open.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

/** Close the connection; the next call opens it again. */
export function closeAgents(): void {
  dbPromise?.then((db) => db.close(), () => undefined);
  dbPromise = null;
}

/** Tell every tab, and the bots connected to them, to look again. */
export const agentsChanged = () => tellSiteWork({ kind: 'agents' });
export const onAgentsChange = (fn: () => void): (() => void) => onSiteWork((change) => { if (change.kind === 'agents') fn(); });

/** The signed-in member's id. Guests keep no bots. */
export function caretakerId(): string | null {
  const user = getCurrentUser();
  return user && canUseMemberFeatures(user) ? user.id : null;
}

// ── Slots ────────────────────────────────────────────────────────────────

const heldKey = async (owner: string) => req<CryptoKey | undefined>((await openDb()).transaction(KEYS).objectStore(KEYS).get(owner));

async function keyFor(owner: string): Promise<CryptoKey> {
  const held = await heldKey(owner);
  if (held) return held;
  const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const store = (await openDb()).transaction(KEYS, 'readwrite').objectStore(KEYS);
  // Another tab may have made one in the meantime: keep the first.
  const raced = await req<CryptoKey | undefined>(store.get(owner));
  if (raced) return raced;
  await req(store.add(made, owner));
  return made;
}

const boundTo = (owner: string, id: string) => enc.encode(`agents|1|${owner}|${id}`);

/** The account's bots, oldest first. Throws when one can't be read, so it never passes for deleted. */
export async function agentsOf(owner: string): Promise<AgentSlot[]> {
  const rows = await req((await openDb()).transaction(SLOTS).objectStore(SLOTS).index('owner').getAll(owner)) as StoredSlot[];
  if (!rows.length) return [];
  const key = await keyFor(owner);
  const slots = await Promise.all(rows.map(async ({ id, iv, data }) => JSON.parse(new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: boundTo(owner, id) }, key, data),
  )) as AgentSlot));
  return slots.sort((a, b) => a.updatedAt - b.updatedAt);
}

/** False the first time, and after this database was cleared: then no slot here was deleted. */
export async function agentsLookedAtBefore(owner: string): Promise<boolean> {
  if (await heldKey(owner)) return true;
  await keyFor(owner);
  return false;
}

async function saveSlot(owner: string, slot: AgentSlot): Promise<void> {
  const key = await keyFor(owner);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // Encrypt first: a transaction closes if it waits on anything else.
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: boundTo(owner, slot.id) }, key, enc.encode(JSON.stringify(slot)));
  const tx = (await openDb()).transaction(SLOTS, 'readwrite');
  tx.objectStore(SLOTS).put({ owner, id: slot.id, iv, data } satisfies StoredSlot);
  await done(tx);
  // Its profile, for this device's pages and mentions. No key is in it.
  const { get, put } = await import('@/lib/store');
  const held = await get<object>('users', slot.id);
  await put('users', {
    createdAt: new Date(slot.updatedAt).toISOString(), ...held,
    id: slot.id, username: agentUsername(slot.name), displayName: slot.name, publicKey: slot.publicKey, agent: slot.tag,
  });
}

/** A handle others can mention: mentions read letters, digits and underscores. */
export const agentUsername = (name: string): string => name.replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'agent';

export async function createAgent(name: string): Promise<AgentSlot> {
  const user = getCurrentUser();
  const owner = caretakerId();
  if (!user || !owner) throw new Error('Sign in with an account to invite a bot.');
  if (!name.trim()) throw new Error('Give your bot a name.');
  const held = await agentsOf(owner);
  if (held.length >= MAX_AGENTS) throw new Error(`You can have ${MAX_AGENTS} bots. Remove one first.`);
  const clean = cleanBotName(name);
  if (held.some((slot) => slot.name.toLowerCase() === clean.toLowerCase())) throw new Error(`You already have a bot called ${clean}.`);
  const keys = await makeBotKeys();
  const id = await computeUserId(keys.publicKey);
  const tag = await makeAgentTag(id, { id: owner, name: user.username });
  if (!tag) throw new Error('Unlock your wallet first: your key signs that this bot is yours.');
  const slot: AgentSlot = { id, name: clean, ...keys, secret: randomHex(32), nodeId: newNodeId(), tag, updatedAt: Date.now() };
  await saveSlot(owner, slot);
  agentsChanged();
  return slot;
}

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

export function isAgentSlot(value: unknown): value is AgentSlot {
  const slot = value as AgentSlot | null;
  return !!slot && typeof slot === 'object' && isText(slot.name, 200) && [slot.publicKey, slot.privateKey].every((key) => isText(key, 1024))
    && /^[0-9a-f]{16}$/.test(slot.id) && /^[0-9a-f]{64}$/.test(slot.secret) && /^[0-9a-f]{16}$/.test(slot.nodeId)
    && isText(slot.tag, 1500) && Number.isFinite(slot.updatedAt);
}

/** A slot as another of the caretaker's devices has it, or null when it was removed there. */
export async function takeAgent(owner: string, id: string, slot: AgentSlot | null): Promise<void> {
  if (!slot) { await dropAgent(owner, id); return; }
  if (await computeUserId(slot.publicKey) !== id) return;
  await saveSlot(owner, slot);
  agentsChanged();
}

async function dropAgent(owner: string, id: string): Promise<void> {
  const tx = (await openDb()).transaction([SLOTS, ASKS, PAIRS], 'readwrite');
  for (const name of [SLOTS, ASKS, PAIRS]) tx.objectStore(name).delete([owner, id]);
  await done(tx);
  await endPagesOf(id);
  agentsChanged();
}

/** Its link stops working for good. What it wrote stays, as anybody's does. */
export async function removeAgent(id: string): Promise<void> {
  const owner = caretakerId();
  if (owner) await dropAgent(owner, id);
}

export async function agentById(id: unknown): Promise<AgentSlot | null> {
  const owner = caretakerId();
  return owner && typeof id === 'string' ? (await agentsOf(owner)).find((slot) => slot.id === id) ?? null : null;
}

// ── Sessions ─────────────────────────────────────────────────────────────

const askOpen = (ask: AgentAsk | undefined, now = Date.now()): ask is AgentAsk => !!ask && now < ask.at + ASK_MS && now >= ask.at - 60_000;

export interface ListedAgent extends AgentSlot { ask?: AgentAsk; pair?: AgentPair }

/** The signed-in member's bots with what is going on with each. */
export async function listAgents(): Promise<ListedAgent[]> {
  const owner = caretakerId();
  if (!owner) return [];
  const slots = await agentsOf(owner);
  const tx = (await openDb()).transaction([ASKS, PAIRS]);
  const [asks, pairs] = await Promise.all([
    req(tx.objectStore(ASKS).index('owner').getAll(owner)) as Promise<AgentAsk[]>,
    req(tx.objectStore(PAIRS).index('owner').getAll(owner)) as Promise<AgentPair[]>,
  ]);
  return slots.map((slot) => ({
    ...slot, ask: asks.find((ask) => ask.bot === slot.id && askOpen(ask)), pair: pairs.find((pair) => pair.bot === slot.id),
  }));
}

/** One transaction over a bot's ask and pair. `work` must only wait on its requests. */
async function change<T>(bot: string, work: (held: {
  owner: string; ask: AgentAsk | undefined; pair: AgentPair | undefined; asks: IDBObjectStore; pairs: IDBObjectStore;
}) => T): Promise<T | null> {
  const owner = caretakerId();
  if (!owner) return null;
  const tx = (await openDb()).transaction([ASKS, PAIRS], 'readwrite');
  const [asks, pairs] = [tx.objectStore(ASKS), tx.objectStore(PAIRS)];
  let result: T | null = null;
  const ask = asks.get([owner, bot]) as IDBRequest<AgentAsk | undefined>;
  ask.onsuccess = () => {
    const pair = pairs.get([owner, bot]) as IDBRequest<AgentPair | undefined>;
    pair.onsuccess = () => {
      // Signed out, or another account, since this began.
      if (caretakerId() !== owner) return;
      const open = askOpen(ask.result) ? ask.result : undefined;
      if (ask.result && !open) asks.delete([owner, bot]);
      result = work({ owner, ask: open, pair: pair.result, asks, pairs });
    };
  };
  await done(tx);
  return result;
}

/** Where one session's key stands, or null when it may not even wait any more. */
export const standingOf = (bot: string, key: string): Promise<AgentStanding | null> =>
  change(bot, ({ ask, pair }) => (pair?.key === key ? 'paired' : ask?.key === key ? (ask.code ? 'confirm' : 'waiting') : null));

/** A session came in with the bot's link. It waits, in place of one that waited before, and nobody is told. */
export async function arrive(bot: string, key: string): Promise<{ standing: AgentStanding; until: number } | null> {
  let came = false;
  const arrived = await change(bot, ({ owner, ask, pair, asks }): { standing: AgentStanding; until: number } => {
    if (pair?.key === key) return { standing: 'paired', until: Infinity };
    if (ask?.key === key) return { standing: ask.code ? 'confirm' : 'waiting', until: ask.at + ASK_MS };
    const at = Date.now();
    asks.put({ owner, bot, key, at, tries: 0 } satisfies AgentAsk);
    came = true;
    return { standing: 'waiting', until: at + ASK_MS };
  });
  if (came) agentsChanged();
  return arrived;
}

const newCode = (): string => {
  // Whole ranges of a million only, so that every code is as likely as the next.
  const limit = 4_294_000_000;
  let n = limit;
  while (n >= limit) n = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(n % 1_000_000).padStart(6, '0');
};

/** The caretaker lets this session in, once it says the code back. */
export async function approveAsk(bot: string, key: string): Promise<boolean> {
  const approved = await change(bot, ({ ask, asks }) => {
    if (ask?.key !== key) return false;
    if (!ask.code) asks.put({ ...ask, code: newCode() });
    return true;
  });
  agentsChanged();
  return approved === true;
}

export async function declineAsk(bot: string, key: string): Promise<void> {
  await change(bot, ({ owner, ask, asks }) => { if (ask?.key === key) asks.delete([owner, bot]); });
  agentsChanged();
}

/** The session says the code. It works once, for that session, and a few wrong ones end it. */
export async function confirmAsk(bot: string, key: string, said: unknown): Promise<ConfirmResult> {
  const code = typeof said === 'string' || typeof said === 'number' ? String(said).replace(/\D/g, '').padStart(6, '0') : '';
  const result = await change(bot, ({ owner, ask, pair, asks, pairs }): ConfirmResult => {
    if (pair?.key === key) return 'paired';
    if (ask?.key !== key || !ask.code) return 'gone';
    if (ask.code !== code) {
      if (ask.tries + 1 >= MAX_TRIES) { asks.delete([owner, bot]); return 'locked'; }
      asks.put({ ...ask, tries: ask.tries + 1 });
      return 'wrong';
    }
    asks.delete([owner, bot]);
    pairs.put({ owner, bot, key, at: Date.now() } satisfies AgentPair);
    return 'paired';
  });
  // Pages lent to the session before this one were lent to that session's key.
  if (result === 'paired') await endPagesOf(bot, key);
  if (result !== 'wrong') agentsChanged();
  return result ?? 'gone';
}

/** Revoke: from here on the session can do nothing. The bot's link stays, and leads to a new approval. */
export async function endPair(bot: string): Promise<void> {
  await change(bot, ({ owner, pairs }) => { pairs.delete([owner, bot]); });
  await endPagesOf(bot);
  agentsChanged();
}

async function endPagesOf(bot: string, exceptKey?: string): Promise<void> {
  const { endAgentShares } = await import('@/lib/hotbox/hotboxStore');
  await endAgentShares(bot, exceptKey);
}

/** Drops what waited too long. Returns when the next one will have. */
export async function sweepAsks(): Promise<number | null> {
  const all = await req((await openDb()).transaction(ASKS).objectStore(ASKS).getAll()) as AgentAsk[];
  const over = all.filter((ask) => !askOpen(ask));
  if (over.length) {
    const tx = (await openDb()).transaction(ASKS, 'readwrite');
    const asks = tx.objectStore(ASKS);
    for (const { owner, bot, key } of over) {
      const held = asks.get([owner, bot]) as IDBRequest<AgentAsk | undefined>;
      held.onsuccess = () => { if (held.result?.key === key) asks.delete([owner, bot]); };
    }
    await done(tx);
    agentsChanged();
  }
  const ends = all.filter((ask) => askOpen(ask)).map((ask) => ask.at + ASK_MS);
  return ends.length ? Math.min(...ends) : null;
}
