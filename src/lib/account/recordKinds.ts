/**
 * recordKinds — what `accountRecords.ts` keeps the same on a member's devices.
 *
 * Each kind reads this account's records from the store that owns them, and
 * writes one back the way that store would. A browser can hold several
 * accounts, so a kind returns only records that are this account's.
 */
import { getAll, getAllByIndex, put, remove } from '@/lib/store';
import type { Connection } from '@/lib/connections';
import { getAchievementProgressRecord, listUserAchievementProgress, saveAchievementProgressRecord } from '@/lib/achievementsStore';
import { getProfileToken, saveProfileToken } from '@/lib/blockchain/storage';
import type { CreatorToken, CreatorVault } from '@/lib/blockchain/types';
import { accountCoins, takeAccountCoin, type AccountCoin } from '@/lib/blockchain/accountCoins';
import { isChainOffer, listChainOffers, OFFERS_PREFIX, takeChainOffer, type ChainOffer } from '@/lib/blockchain/coinChainShare';
import { customTokenRef, isContractAddress, listCustomTokens, putCustomToken, removeCustomToken, type CustomToken } from '@/lib/blockchain/deposits/customTokens';
import { listHiddenAssets, setAssetHidden } from '@/lib/blockchain/wallets/hiddenAssets';
import { isStarLogEntry, joinStarLogEntries, starLogOf, takeStarLogEntry, type StarLogEntry } from '@/lib/brain/starHuntStore';
import { mutedUsersOf, takeMutedUser, type MutedPeerEntry } from '@/lib/brain/mutedPeersStore';
import { savedLife, takeLife } from '@/lib/brain/life/lifeStore';
import { joinLives, type LifeState } from '@/lib/brain/life/lifeMetrics';
import { chatReads } from '@/lib/chat/chatReads';
import { takeEntanglement, type Entanglement } from '@/lib/entanglements';
import { myContentOnlyOf, takeMyContentOnly } from '@/lib/feed';
import { isRecentNotice, isSharedNotice, readNoticesOf, takeReadNotice } from '@/lib/noticeReads';
import { takeTourEnd, tourEndOf, type TourEnd } from '@/lib/onboarding/tour';
import { isOwnProfile, joinOwnProfiles, ownProfileOf, takeOwnProfile, type OwnProfile } from '@/lib/ownProfile';
import { isNodeBlock, joinNodeBlocks, nodeBlocksOf, takeNodeBlock, type NodeBlock } from '@/lib/p2p/accountNodeBlocks';
import { parseSiteTarget, siteAddress } from '@/lib/sites/siteRecord';
import { pinsOf, takePin } from '@/lib/sites/siteStore';
import { accountHubPrefsOf, isAccountHubPref, takeAccountHubPref } from '@/lib/virtualHub/avatars';
import { discoveriesOf, isDiscovery, takeDiscovery, type Discovery } from '@/lib/world/speciesNamesStore';
import { deleteNote, listNotes, saveNote, type Note } from '@/lib/apps/notepad';
import { BECOMING_EVENT, becomingOf, keepBecoming, validBecomingRecord } from '@/lib/becoming/store';
import { takeFromDevice } from '@/lib/hotbox/hotboxStore';
import type { SavedGame } from '@/lib/roleplay/savedGame';
import { isBag, isEmptyBag, isOldBag, type Bag } from '@/lib/roleplay/bag';
import { keep, loadKept } from '@/lib/roleplay/sessionSave';
import { getHiddenPostIds, hidePostForUser, unhidePostForUser } from '@/lib/hiddenPosts';
import { agentsLookedAtBefore, agentsOf, isAgentSlot, takeAgent, type AgentSlot } from '@/lib/agents/agentStore';
import { settleEditors } from '@/lib/sites/draftChanges';
import { MEDIA_FILE_MAX_BYTES, SITE_MAX_FILES, type SiteContent } from '@/lib/sites/siteDocument';
import { listDrafts, lookedAtBefore, type SiteDraft } from '@/lib/sites/siteDrafts';
import { coinCountOf, joinCoinCounts, listReceipts, readCoinCount, takeCoinCount, takeReceipt, type CoinCount, type Receipt } from '@/lib/arcade/arcadeStore';
import { isGameAddress } from '@/lib/arcade/gameListing';
import { cropsPicked } from '@/lib/brain/emberIsle/cropGrowth';
import { wildTaken } from '@/lib/brain/nature/wildTaken';
import { joinNotes, keepNotes, loadNotes, readNotes, type VaultNotes } from '@/lib/roleplay/vaultNotes';
import { DEEDS_EVENT, deedsToShare, joinDeeds, takeDeed, type LandDeed } from '@/lib/world/boundaryMarker';
import { evolvedTakes } from '@/lib/world/evolvedTakes';
import { honeyTaken } from '@/lib/world/honeyStore';
import { pendingBuildsOf, takePendingBuild, type PendingBuild } from '@/lib/world/pendingBuildsStore';
import type { AccountKept } from './accountKept';
import { ACCOUNT_RECORDS_EVENT } from './recordEvents';
import { heldMessages } from './waitingMessages';
import { acceptSharedHolding, isSharedHolding, joinHoldings, sharedHoldings, type SharedHolding } from './tokenAccount';
import { listFavoritesOf, setFavoriteOf } from '@/lib/p2p/contentLifecycle';
import type { AchievementProgressRecord, Milestone, Task } from '@/types';

export const SITE_DRAFTS = 'site-drafts';

export interface RecordKind {
  name: string;
  /** This account's records by id; null when their storage isn't there at all. One that is held but can't be told yet is undefined, so it doesn't pass for deleted. */
  read(userId: string): Promise<Map<string, unknown> | null>;
  /** Store a record from another device; null deletes it. `before` is what `read` gave: a kind that can be edited meanwhile leaves a newer edit alone. */
  write(userId: string, id: string, value: unknown, before?: unknown): Promise<void>;
  valid(userId: string, id: string, value: unknown): boolean;
  /** When the record itself says it was last edited (ms). */
  at?(value: unknown): number;
  /** Its own date is the only one: changed without a new date (an old backup, a vault), it is not a newer edit. */
  ownDate?: true;
  /** Records are only ever added. One that is gone here was cleared or made room, and is not deleted elsewhere. */
  keeps?: true;
  /** Tells two versions apart, where a print of the whole record shouldn't be kept or takes long. */
  look?(value: unknown): string;
  /** What to keep when both devices have one: the newer, plus anything of the older that must not be lost. */
  join?(newer: unknown, older: unknown): unknown;
  /** Tell open pages. */
  changed?(): void;
}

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

/** NotePad. The words go from one encrypted database to the other; only a note's date is kept beside them. */
const notes: RecordKind = {
  name: 'notes',
  read: async (me) => {
    const held = await listNotes(me);
    // A note that can't be read is not a note that was deleted.
    return held.unreadable > 0 ? null : new Map(held.notes.map((note) => [note.id, note]));
  },
  write: (me, id, value) => (value ? saveNote(me, value as Note) : deleteNote(me, id)),
  valid: (_me, id, value) => isRow(value) && value.id === id && typeof value.text === 'string' && Number.isFinite(value.updatedAt),
  at: (value) => (value as Note).updatedAt,
  look: (value) => String((value as Note).updatedAt),
  changed: tell(ACCOUNT_RECORDS_EVENT),
};

/** A member's private, add-only milestones: never removed by an old device. */
const becoming: RecordKind = {
  name: 'becoming',
  read: async (me) => {
    try {
      const held = await becomingOf(me);
      return held.unreadable ? null : new Map(held.records.map(record => [record.id, record]));
    } catch { return null; }
  },
  write: async (me, id, value) => { if (validBecomingRecord(id, value)) await keepBecoming(me, value); },
  valid: (_me, id, value) => validBecomingRecord(id, value),
  keeps: true,
  changed: tell(BECOMING_EVENT),
};

/** The member's own bots, keys and all, from one encrypted database to the other. Which session is let in stays on its device. */
const agents: RecordKind = {
  name: 'agents',
  read: async (me) => (await agentsLookedAtBefore(me) ? new Map((await agentsOf(me)).map((slot) => [slot.id, slot])) : null),
  write: (me, id, value) => takeAgent(me, id, value as AgentSlot | null),
  valid: (_me, id, value) => isAgentSlot(value) && value.id === id,
  at: (value) => (value as AgentSlot).updatedAt,
  look: (value) => String((value as AgentSlot).updatedAt),
};

/** One JSON value in localStorage. */
function saved(name: string, keyOf: (me: string) => string, join?: RecordKind['join']): RecordKind {
  return {
    name,
    read: async (me) => {
      try {
        const value: unknown = JSON.parse(localStorage.getItem(keyOf(me)) ?? 'null');
        return value === null ? null : new Map([['now', value]]);
      } catch { return null; }
    },
    write: async (me, _id, value) => {
      if (value) try { localStorage.setItem(keyOf(me), JSON.stringify(value)); } catch { /* storage full or blocked */ }
    },
    valid: (_me, id, value) => id === 'now' && isRow(value),
    join,
  };
}
const union = (a: unknown, b: unknown) => [...new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])])];
/** What was paid, and what was done, on the same day aboard The Raven counts from both devices. */
const joinPaid: RecordKind['join'] = (newer, older) => {
  const [n, o] = [newer, older] as Record<string, unknown>[];
  return n.dawn === o.dawn ? { ...n, paid: union(n.paid, o.paid) } : n;
};
const joinDay: RecordKind['join'] = (newer, older) => {
  const [n, o] = [newer, older] as Record<string, unknown>[];
  if (n.since !== o.since) return n;
  const most = (field: string) => Math.max(Number(n[field]) || 0, Number(o[field]) || 0);
  const same = n.day === o.day ? { done: union(n.done, o.done), slept: most('slept') } : {};
  return { ...n, ...same, meals: most('meals'), served: most('served') };
};

/** RolePlay games saved in this browser, by game. */
const games: RecordKind = {
  name: 'games',
  read: async (me) => {
    const held = loadKept('saves', me);
    return Array.isArray(held) ? new Map((held as SavedGame[]).filter((s) => typeof s?.id === 'string').map((s) => [s.id, s])) : null;
  },
  write: async (me, id, value) => {
    const held = loadKept('saves', me);
    const rest = (Array.isArray(held) ? held as SavedGame[] : []).filter((s) => s.id !== id);
    keep('saves', me, value ? [value as SavedGame, ...rest].sort((a, b) => b.at - a.at) : rest);
  },
  valid: (_me, id, value) => isRow(value) && value.id === id && Number.isFinite(value.at),
  at: (value) => (value as SavedGame).at,
  changed: tell(ACCOUNT_RECORDS_EVENT),
};

/** What this member carries, by RolePlay game. An empty bag is no record, so one just opened never wins over a full one; what was put down before any game stays here. */
const bags: RecordKind = {
  name: 'bags',
  read: async (me) => {
    const held = loadKept('bags', me);
    return isRow(held) ? new Map(Object.entries(held).filter(([id, bag]) => id && isRow(bag) && !isEmptyBag(bag as unknown as Bag))
      // The game page tells whose finds are in it (`useBag.ts`).
      .map(([id, bag]) => [id, isOldBag(bag) ? undefined : bag])) : null;
  },
  write: async (me, id, value) => {
    const held = loadKept('bags', me);
    const { [id]: was, ...others } = isRow(held) ? held : {};
    if (!isOldBag(was)) keep('bags', me, value ? { ...others, [id]: value } : others);
  },
  valid: (_me, _id, value) => isBag(value),
  changed: tell(ACCOUNT_RECORDS_EVENT),
};

const holdings: RecordKind = {
  name: 'holdings',
  read: sharedHoldings,
  write: async (me, tokenId, value) => { if (value) await acceptSharedHolding(me, tokenId, value as SharedHolding); },
  valid: (_me, _id, value) => isSharedHolding(value),
  join: (newer, older) => joinHoldings(newer as SharedHolding, older as SharedHolding),
};

/** The member's own creator token. What has been unlocked stays unlocked, and a closed market stays closed. */
const ownToken: RecordKind = {
  name: 'own-token',
  read: async (me) => { const token = await getProfileToken(me); return new Map(token ? [[token.tokenId, token]] : []); },
  write: async (_me, _id, value) => { if (value) await saveProfileToken(value as CreatorToken); },
  valid: (me, id, value) => isRow(value) && value.userId === me && value.tokenId === id && Number.isFinite(value.supply),
  at: (value) => date((value as CreatorToken).deployedAt),
  join: (newer, older) => {
    const [n, o] = [newer, older] as CreatorToken[];
    const closed = o.closedAt && !n.closedAt ? { closedAt: o.closedAt, closureReason: o.closureReason } : {};
    // Rebuilt from the ledger, a token has no pictures yet.
    const rebuilt = !n.image && !n.banner && (o.image || o.banner);
    if (n.supply >= o.supply && !closed.closedAt && !rebuilt) return n;
    return { ...(rebuilt ? o : {}), ...n, supply: Math.max(n.supply, o.supply), ...closed };
  },
  changed: tell('creator-token-updated'),
};

/** Its market vault: the copy that has seen more deposits, as between peers (`marketSync.ts`). */
const ownVault: RecordKind = {
  name: 'own-vault',
  read: async (me) => new Map((await getAll<CreatorVault>('creatorVaults')).filter((v) => v.creatorUserId === me).map((v) => [v.tokenId, v])),
  write: async (_me, _id, value) => { if (value) await put('creatorVaults', value); },
  valid: (me, id, value) => isRow(value) && value.creatorUserId === me && value.tokenId === id && Number.isFinite(value.totalDeposited),
  at: (value) => date((value as CreatorVault).updatedAt),
  join: (newer, older) => {
    const [n, o] = [newer, older] as CreatorVault[];
    if (!!n.closed !== !!o.closed) return n.closed ? n : o;
    return o.totalDeposited > n.totalDeposited ? o : n;
  },
  changed: tell('creator-vault-update'),
};

/** The member's own chain and those they added. What a coin is never changes, only whether it runs; its genesis may be signed later. */
const chains: RecordKind = {
  name: 'chains',
  read: accountCoins,
  write: async (me, id, value) => { if (value) await takeAccountCoin(me, id, value as AccountCoin); },
  valid: (_me, id, value) => {
    const coin = isRow(value) ? value.coin : null;
    return isRow(coin) && coin.coinId === id && /^[A-Z]{3,6}$/.test(String(coin.ticker)) && date(coin.deployedAt) > 0
      && allText(coin, ['deployerUserId', 'chainName', 'projectGoal', 'status', 'bridgeAddress', 'deploymentTxId']);
  },
  at: (value) => date((value as AccountCoin).coin.deployedAt),
  look: (value) => {
    const { coin, genesis } = value as AccountCoin;
    return [coin.deployedAt, coin.status, genesis ? 'signed' : ''].join('|');
  },
  join: (newer, older) => {
    const [n, o] = [newer, older] as AccountCoin[];
    return n.genesis || !o.genesis ? n : { ...n, genesis: o.genesis };
  },
  changed: tell('coin-deployed'),
};

/** Chains others offered, waiting for an answer. */
const chainOffers: RecordKind = {
  name: 'chain-offers',
  read: async (me) => (kept(OFFERS_PREFIX + me) ? new Map(listChainOffers(me).map((o) => [o.coin.coinId, o])) : null),
  write: (me, id, value) => takeChainOffer(me, id, value as ChainOffer | null),
  valid: (_me, id, value) => isChainOffer(value) && value.coin.coinId === id,
  at: (value) => (value as ChainOffer).receivedAt,
};

const allText = (row: Record<string, unknown>, fields: string[]) => fields.every((field) => typeof row[field] === 'string');
/** Any page an editor could have saved, unfinished or over a limit too. */
function isContent(value: unknown): value is SiteContent {
  if (!isRow(value) || !allText(value, ['title', 'html', 'css', 'js'])) return false;
  const { pages = [], media = [] } = value;
  return Array.isArray(pages) && pages.every((page) => isRow(page) && allText(page, ['path', 'title', 'html']))
    && Array.isArray(media) && media.length <= SITE_MAX_FILES * 2
    && media.every((file) => isRow(file) && allText(file, ['name', 'type']) && /^[0-9a-f]{64}$/.test(String(file.hash))
      && Number.isInteger(file.size) && Number(file.size) > 0 && Number(file.size) <= MEDIA_FILE_MAX_BYTES);
}

/** Pages in the site editor. Their files travel apart (`accountFiles.ts`); shares and earlier versions stay here. */
const siteDrafts: RecordKind = {
  name: SITE_DRAFTS,
  read: async (me) => {
    await settleEditors();
    return await lookedAtBefore(me) ? new Map((await listDrafts(me)).map((draft) => [draft.id, draft])) : null;
  },
  write: (me, id, value, before) => takeFromDevice(me, id, value as SiteDraft | null, before as SiteDraft | undefined),
  valid: (_me, id, value) => isRow(value) && value.id === id && typeof value.name === 'string' && typeof value.changed === 'boolean'
    && Number.isFinite(value.updatedAt) && isContent(value.content)
    && (value.hosted === undefined || (isRow(value.hosted) && typeof value.hosted.rules === 'string'))
    && (value.published === undefined || (isRow(value.published) && typeof value.published.address === 'string' && Number.isFinite(value.published.updatedAt))),
  at: (value) => (value as SiteDraft).updatedAt,
  // Every edit has a time. The rest tells apart two made in the same millisecond.
  look: (value) => {
    const { updatedAt, published, changed, hosted, content: { title, html, css, js } } = value as SiteDraft;
    return [updatedAt, published?.updatedAt ?? 0, Number(changed), title.length, html.length, css.length, js.length, hosted?.rules.length ?? ''].join('.');
  },
};

/** Who this member follows, by the followed user: the rows' own ids are random. */
const follows: RecordKind = {
  name: 'follows',
  read: async (me) => new Map((await getAllByIndex<Entanglement>('entanglements', 'userId', me))
    .map((row) => [row.targetUserId, { targetUserName: row.targetUserName, createdAt: row.createdAt }])),
  write: (me, id, value) => takeEntanglement(me, id, value as Entanglement | null),
  valid: (me, id, value) => id !== me && isRow(value) && date(value.createdAt) > 0
    && (value.targetUserName === undefined || typeof value.targetUserName === 'string'),
  at: (value) => date((value as Entanglement).createdAt),
};

/** Name, bio, links and which pictures. The pictures themselves are fetched from peers like anybody's. */
const profile: RecordKind = {
  name: 'profile',
  read: async (me) => { const held = await ownProfileOf(me); return held && new Map([['now', held]]); },
  write: async (me, _id, value) => { if (value) await takeOwnProfile(me, value as OwnProfile); },
  valid: (_me, id, value) => id === 'now' && isOwnProfile(value),
  at: (value) => (value as OwnProfile).editedAt,
  ownDate: true,
  keeps: true,
  join: (newer, older) => joinOwnProfiles(newer as OwnProfile, older as OwnProfile),
};

/** People muted in the Brain, by user. A mute of a device alone stays here: its id says nothing about a person. */
const mutes: RecordKind = {
  name: 'mutes',
  read: async (me) => {
    const held = mutedUsersOf(me);
    return held && new Map([...held].map(([id, { peerId, username, mutedAt }]) => [id, { peerId, username, mutedAt }]));
  },
  write: async (me, id, value) => takeMutedUser(me, id, value as MutedPeerEntry | null),
  valid: (me, id, value) => id !== me && isRow(value) && typeof value.username === 'string' && Number.isFinite(value.mutedAt)
    && (value.peerId === undefined || typeof value.peerId === 'string'),
  at: (value) => (value as MutedPeerEntry).mutedAt,
};

/** Nodes this member blocked, once it is known whose they are. */
const nodeBlocks: RecordKind = {
  name: 'node-blocks',
  read: async (me) => nodeBlocksOf(me),
  write: (me, id, value) => takeNodeBlock(me, id, value as NodeBlock | null),
  valid: (me, _id, value) => isNodeBlock(value) && !value.userIds.includes(me),
  at: (value) => (value as NodeBlock).blockedAt,
  join: (newer, older) => joinNodeBlocks(newer as NodeBlock, older as NodeBlock),
};

/** The shape worn in the Brain and how Infinity answers, each by itself. */
const hubPrefs: RecordKind = {
  name: 'hub-prefs',
  read: async (me) => { const held = accountHubPrefsOf(me); return held && new Map(Object.entries(held)); },
  write: async (me, id, value) => { if (value !== null) takeAccountHubPref(me, id, value); },
  valid: (_me, id, value) => isAccountHubPref(id, value),
  keeps: true,
};

const stars: RecordKind = {
  name: 'stars',
  read: async (me) => { const log = starLogOf(me); return log && new Map(Object.entries(log)); },
  write: async (me, id, value) => { if (value) takeStarLogEntry(me, id, value as StarLogEntry); },
  valid: (_me, _id, value) => isStarLogEntry(value),
  keeps: true,
  join: (newer, older) => joinStarLogEntries(newer as StarLogEntry, older as StarLogEntry),
};

const species: RecordKind = {
  name: 'species',
  read: async (me) => { const held = discoveriesOf(me); return held && new Map([...held].map(([id, found]) => [String(id), found])); },
  write: async (me, _id, value) => { if (value) takeDiscovery(me, value as Discovery); },
  valid: (_me, id, value) => isDiscovery(value) && String(value.speciesId) === id,
  at: (value) => (value as Discovery).discoveredAt,
  // There can be a thousand, and an entry never changes but for the day it was first found.
  look: (value) => String((value as Discovery).discoveredAt),
  keeps: true,
  join: (newer, older) => ((newer as Discovery).discoveredAt <= (older as Discovery).discoveredAt ? newer : older),
};

/** Which sites are pinned, not the sites: each device gets those from peers. */
const sitePins: RecordKind = {
  name: 'site-pins',
  read: async (me) => { const held = await pinsOf(me); return held && new Map(Object.entries(held)); },
  write: (me, id, value) => takePin(me, id, value as number | null),
  valid: (_me, id, value) => {
    const site = parseSiteTarget(id);
    return Number.isFinite(value) && Number(value) > 0 && !!site?.authorId && siteAddress({ name: site.name, authorId: site.authorId }) === id;
  },
  at: (value) => value as number,
};

const feedFilter: RecordKind = {
  name: 'feed-filter',
  read: async (me) => { const only = myContentOnlyOf(me); return only === null ? null : new Map([['mine-only', only]]); },
  write: async (me, _id, value) => { if (value !== null) takeMyContentOnly(me, value === true); },
  valid: (_me, id, value) => id === 'mine-only' && typeof value === 'boolean',
  keeps: true,
};

/** The tour, once it is over. How far it is stays here: it can be on screen on both. */
const tour: RecordKind = {
  name: 'tour',
  read: async (me) => { const end = tourEndOf(me); return new Map(end ? [['end', end]] : []); },
  write: async (me, _id, value) => { if (value) takeTourEnd(me, value as TourEnd); },
  valid: (_me, id, value) => id === 'end' && (value === 'done' || value === 'closed'),
  keeps: true,
  join: (newer, older) => (older === 'done' ? older : newer),
};

/** When each chat room was last read. */
const chatsRead: RecordKind = {
  name: 'chats-read',
  read: async (me) => { const held = chatReads.of(me); return held && new Map(Object.entries(held)); },
  write: async (me, id, value) => { if (value) chatReads.put(me, { ...chatReads.of(me), [id]: value as number }); },
  valid: (_me, _id, value) => Number.isFinite(value) && Number(value) > 0,
  at: (value) => value as number,
  keeps: true,
  join: (newer, older) => Math.max(newer as number, older as number),
};

/** Notices read, for those that have the same id on every device. */
const noticesRead: RecordKind = {
  name: 'notices-read',
  read: readNoticesOf,
  write: async (me, id, value) => { if (value) await takeReadNotice(me, id, value as number); },
  valid: (_me, id, value) => isSharedNotice(id) && isRecentNotice(value),
  // The date is only for forgetting it in time, and each device has its own.
  look: () => 'read',
  keeps: true,
  changed: tell('notifications-updated'),
};

/** Coins for the house's machines, as each device counts them, and best scores. */
const arcadePlayer: RecordKind = {
  name: 'arcade-coins',
  read: async (me) => { const count = await coinCountOf(me).catch(() => null); return count && new Map([['now', count]]); },
  write: async (me, _id, value) => { if (value) await takeCoinCount(me, readCoinCount(value)!); },
  valid: (_me, id, value) => id === 'now' && readCoinCount(value) !== null,
  join: (newer, older) => joinCoinCounts(readCoinCount(newer)!, older as CoinCount),
};

/** Games bought. The copy still comes from its author. The cabinet's picture stays behind: it is long, and the listing has it. */
const arcadeGames: RecordKind = {
  name: 'arcade-games',
  read: async (me) => {
    const sure = (await listReceipts(me).catch(() => [])).filter((r) => r.sure);
    return sure.length > 0 ? new Map(sure.map((r) => [r.game.address, { ...r, game: { ...r.game, cover: '' } }])) : null;
  },
  // What was bought stays bought.
  write: async (me, _id, value) => { if (value) await takeReceipt(me, value as Receipt); },
  valid: (me, id, value) => isRow(value) && value.owner === me && value.sure === true && Number.isFinite(value.at) && isGameAddress(id)
    && isRow(value.game) && value.game.address === id && allText(value.game, ['title', 'authorId', 'authorName', 'blurb'])
    && isRow(value.game.copy) && allText(value.game.copy, ['hash', 'host']),
  at: (value) => (value as Receipt).at,
};

/** The Dragon Master's vault notes: whoever pays a win, it is paid once. */
const vaultNotes: RecordKind = {
  name: 'vault-notes',
  read: async (me) => (kept(`roleplay:v1:vault:${me}`) ? new Map([['now', loadNotes(me)]]) : null),
  write: async (me, _id, value) => { if (value) keepNotes(me, joinNotes(readNotes(value), loadNotes(me))); },
  valid: (_me, id, value) => id === 'now' && isRow(value),
  join: (newer, older) => joinNotes(readNotes(newer), older as VaultNotes),
};

/** What was already taken from the world, so that it isn't there again on another device. */
function takenKind<T>(name: string, store: AccountKept<T>): RecordKind {
  return {
    name,
    read: async (me) => { const held = store.of(me); return held && new Map([['now', held]]); },
    write: async (me, _id, value) => { const more = store.kind.read(value); if (more) store.take(me, more); },
    valid: (_me, id, value) => id === 'now' && store.kind.read(value) !== null,
    join: (newer, older) => store.kind.join(store.kind.read(newer)!, store.kind.read(older)!),
  };
}

const deeds: RecordKind = {
  name: 'land-deeds',
  read: async (me) => { const held = deedsToShare(me); return held && new Map(held.map((deed) => [deed.id, deed])); },
  write: async (me, id, value) => { takeDeed(me, id, value as LandDeed | null); },
  valid: (_me, id, value) => isRow(value) && value.id === id && Number.isInteger(value.cx) && Number.isInteger(value.cz)
    && Number.isFinite(value.claimedAt) && Number.isFinite(value.priceSwarm) && (value.moves === undefined || Number.isSafeInteger(value.moves)),
  join: (newer, older) => joinDeeds(newer as LandDeed, older as LandDeed),
  changed: tell(DEEDS_EVENT),
};

/** Building pieces set out and not built yet. */
const pendingBuilds: RecordKind = {
  name: 'pending-builds',
  read: async (me) => { const held = await pendingBuildsOf(me); return held && new Map(held.map((rec) => [rec.id, rec])); },
  write: (_me, id, value) => takePendingBuild(id, value as PendingBuild | null),
  valid: (me, id, value) => isRow(value) && value.id === id && value.ownerId === me && allText(value, ['prefabId', 'universeKey'])
    && Array.isArray(value.localDir) && value.localDir.length === 3 && value.localDir.every(Number.isFinite)
    && Number.isFinite(value.yaw) && Number.isFinite(value.upOffset) && Number.isFinite(value.createdAt),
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
  notes,
  becoming,
  saved('raven-pay', (me) => `raven-credits-v1:${me}`, joinPaid),
  saved('raven-day', (me) => `raven-ship-day-v2:${me}`, joinDay),
  games,
  holdings,
  ownToken,
  ownVault,
  bags,
  chains,
  chainOffers,
  siteDrafts,
  agents,
  follows,
  profile,
  mutes,
  nodeBlocks,
  hubPrefs,
  stars,
  species,
  sitePins,
  feedFilter,
  tour,
  chatsRead,
  noticesRead,
  arcadePlayer,
  arcadeGames,
  vaultNotes,
  takenKind('honey-taken', honeyTaken),
  takenKind('wild-taken', wildTaken),
  takenKind('crops-picked', cropsPicked),
  takenKind('evolved-taken', evolvedTakes),
  takenKind('messages-held', heldMessages),
  deeds,
  pendingBuilds,
];
