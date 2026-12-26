/**
 * recordKinds — what `accountRecords.ts` keeps the same on a member's devices.
 *
 * Each kind reads this account's records from the store that owns them, and
 * writes one back the way that store would. A browser can hold several
 * accounts, so a kind returns only records that are this account's.
 */
import { getAll, put, remove } from '@/lib/store';
import type { Connection } from '@/lib/connections';
import { getAchievementProgressRecord, listUserAchievementProgress, saveAchievementProgressRecord } from '@/lib/achievementsStore';
import { customTokenRef, isContractAddress, listCustomTokens, putCustomToken, removeCustomToken, type CustomToken } from '@/lib/blockchain/deposits/customTokens';
import { listHiddenAssets, setAssetHidden } from '@/lib/blockchain/wallets/hiddenAssets';
import { savedLife, takeLife } from '@/lib/brain/life/lifeStore';
import { joinLives, type LifeState } from '@/lib/brain/life/lifeMetrics';
import { getHiddenPostIds, hidePostForUser, unhidePostForUser } from '@/lib/hiddenPosts';
import { listFavoritesOf, setFavoriteOf } from '@/lib/p2p/contentLifecycle';
import type { AchievementProgressRecord, Milestone, Task } from '@/types';

export interface RecordKind {
  name: string;
  /** This account's records by id; null when their storage isn't there at all. */
  read(userId: string): Promise<Map<string, unknown> | null>;
  /** Store a record from another device; null deletes it. */
  write(userId: string, id: string, value: unknown): Promise<void>;
  valid(userId: string, id: string, value: unknown): boolean;
  /** When the record itself says it was last edited (ms). */
  at?(value: unknown): number;
  /** What to keep when both devices have one: the newer, plus anything of the older that must not be lost. */
  join?(newer: unknown, older: unknown): unknown;
  /** Tell open pages. */
  changed?(): void;
}

/** Tasks or milestones changed on another device. */
export const ACCOUNT_RECORDS_EVENT = 'account-records-updated';
const tell = (event: string) => () => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(event)); };
const date = (iso: unknown) => Date.parse(String(iso ?? '')) || 0;
const isRow = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Records this member made, in a store of their own. */
function made<T extends { id: string; createdBy: string; updatedAt: string }>(store: string): RecordKind {
  return {
    name: store,
    read: async (me) => new Map((await getAll<T>(store)).filter((row) => row.createdBy === me).map((row) => [row.id, row])),
    write: (_me, id, value) => (value ? put(store, value) : remove(store, id)),
    valid: (me, id, value) => isRow(value) && value.id === id && value.createdBy === me,
    at: (value) => date((value as T).updatedAt),
    changed: tell(ACCOUNT_RECORDS_EVENT),
  };
}

/** A set of ids: being in it is the whole record. */
function idSet(name: string, list: (me: string) => Promise<string[] | null>, set: (me: string, id: string, on: boolean) => void | Promise<void>, changed?: () => void): RecordKind {
  return {
    name,
    read: async (me) => {
      const ids = await list(me);
      return ids && new Map(ids.map((id) => [id, true]));
    },
    write: async (me, id, value) => { await set(me, id, value === true); },
    valid: (_me, _id, value) => value === true,
    changed,
  };
}

/** False when localStorage was cleared under the records. */
const kept = (key: string) => { try { return localStorage.getItem(key) !== null; } catch { return false; } };

type Friend = Pick<Connection, 'status' | 'connectedUserName' | 'createdAt' | 'connectedAt' | 'disconnectedAt'>;
/** A friendship may be held under the other member, when both use this browser: it, and its end, are both of theirs. */
const isShared = (c: Connection, me: string) => c.connectedUserId === me && c.userId !== me && (c.status === 'connected' || c.status === 'removed');

/** Friends, removed friends, blocked and ignored members. Which device a friend is on now stays here. */
const friends: RecordKind = {
  name: 'friends',
  read: async (me) => {
    const held = new Map<string, Friend>();
    const take = (id: string, c: Connection, name?: string) => held.set(id, {
      status: c.status, connectedUserName: name, createdAt: c.createdAt, connectedAt: c.connectedAt, disconnectedAt: c.disconnectedAt,
    });
    const rows = await getAll<Connection>('connections');
    // The name on a shared one is this member's own. Their own row goes over it.
    for (const c of rows) if (isShared(c, me)) take(c.userId, c);
    for (const c of rows) if (c.userId === me) take(c.connectedUserId, c, c.connectedUserName);
    return held;
  },
  write: async (me, id, value) => {
    const all = await getAll<Connection>('connections');
    const rows = all.filter((c) => c.userId === me && c.connectedUserId === id);
    if (!value) { for (const row of rows) await remove('connections', row.id); return; }
    const friend = value as Friend;
    const held: Partial<Connection>[] = rows.length ? rows : [{ id: `conn-${crypto.randomUUID()}`, userId: me, connectedUserId: id }];
    for (const row of held) {
      await put('connections', {
        ...row,
        status: friend.status,
        connectedUserName: friend.connectedUserName ?? row.connectedUserName,
        createdAt: friend.createdAt,
        connectedAt: friend.connectedAt,
        disconnectedAt: friend.disconnectedAt,
        ...(friend.status === 'connected' ? {} : { peerId: undefined }),
      });
    }
    if (friend.status === 'connected') return;
    for (const row of all.filter((c) => c.userId === id && isShared(c, me) && c.status === 'connected')) {
      await put('connections', { ...row, status: 'removed', connectedAt: undefined, peerId: undefined, disconnectedAt: friend.disconnectedAt });
    }
  },
  valid: (_me, _id, value) => isRow(value) && ['pending', 'connected', 'blocked', 'removed', 'ignored'].includes(String(value.status)),
  // A friend met again by itself on a new device must not undo a block made on another.
  at: (value) => ((value as Friend).status === 'connected' ? 0 : date((value as Friend).disconnectedAt)),
  changed: tell('p2p-posts-updated'),
};

const favorites: RecordKind = {
  name: 'favorites',
  read: async (me) => new Map((await listFavoritesOf(me)).map((f) => [f.postId, f.favoritedAt])),
  write: (me, postId, value) => setFavoriteOf(me, postId, value ? String(value) : null),
  valid: (_me, _id, value) => date(value) > 0,
  at: date,
};

/** An achievement reached on one device is reached, whatever the other still shows. */
const achievements: RecordKind = {
  name: 'achievements',
  read: async (me) => new Map((await listUserAchievementProgress(me)).map(({ id: _here, userAchievementKey: _key, ...row }) => [row.achievementId, row])),
  write: async (me, id, value) => {
    if (!value) return;
    const held = await getAchievementProgressRecord(me, id);
    await saveAchievementProgressRecord({ ...(value as AchievementProgressRecord), id: held?.id ?? crypto.randomUUID(), userId: me, achievementId: id });
  },
  valid: (me, id, value) => isRow(value) && value.userId === me && value.achievementId === id,
  at: (value) => date((value as AchievementProgressRecord).lastUpdated),
  join: (newer, older) => {
    const [n, o] = [newer, older] as AchievementProgressRecord[];
    return o.unlocked && (!n.unlocked || date(o.unlockedAt) < date(n.unlockedAt)) ? o : n;
  },
};

const tokens: RecordKind = {
  name: 'tokens',
  read: async (me) => (kept(`swarm-custom-tokens:${me}`) ? new Map(listCustomTokens(me).map((t) => [customTokenRef(t), t])) : null),
  write: async (me, ref, value) => { if (value) putCustomToken(me, value as CustomToken); else removeCustomToken(me, ref); },
  valid: (_me, ref, value) => isRow(value) && isContractAddress(String(value.address)) && typeof value.symbol === 'string'
    && Number.isInteger(value.decimals) && customTokenRef(value as unknown as CustomToken) === ref,
  at: (value) => (value as CustomToken).addedAt || 0,
};

const life: RecordKind = {
  name: 'life',
  read: async (me) => { const now = savedLife(me); return now && new Map([['now', now]]); },
  write: async (me, _id, value) => { if (value) takeLife(me, value as LifeState); },
  valid: (_me, id, value) => id === 'now' && isRow(value),
  join: (newer, older) => joinLives(newer as LifeState, older as LifeState),
};

export const RECORD_KINDS: RecordKind[] = [
  friends,
  favorites,
  made<Task>('tasks'),
  made<Milestone>('milestones'),
  achievements,
  tokens,
  idSet('hidden-assets', async (me) => (kept(`swarm-hidden-assets:${me}`) ? listHiddenAssets(me) : null), setAssetHidden),
  idSet('hidden-posts', getHiddenPostIds, (me, id, on) => (on ? hidePostForUser(me, id) : unhidePostForUser(me, id)), tell('p2p-posts-updated')),
  life,
];
