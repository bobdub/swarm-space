/**
 * alerts — tells connected peers about a new creator token, sub-chain or
 * bounty, and puts it in their inbox.
 *
 * A packet is only a hint: it names something and nothing in it is shown.
 * The receiver reads the rest from its own copy of the ledger. A launch
 * counts once a block holds an entry its owner signed; a bounty once its
 * signed record is here and its tokens are locked. Until then the hint waits,
 * and one that never comes true is forgotten, so nobody can announce what
 * didn't happen or speak for somebody else.
 *
 * The maker's device works out what to send from its own records, and sends
 * it to every peer it meets for a day.
 */
import { getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { getUserCoins } from '@/lib/blockchain/coinDeployment';
import { receiveCoinShare, signCoinShare, type CoinShareMessage } from '@/lib/blockchain/coinChainShare';
import { networkScoped } from '@/lib/blockchain/network';
import { getProfileToken } from '@/lib/blockchain/storage';
import type { DeployedCoin } from '@/lib/blockchain/types';
import { isReadElsewhere } from '@/lib/noticeReads';
import { getBlockedUserIds } from '@/lib/connections';
import { cellAllowsMeshBroadcast } from '@/lib/p2p/userCell';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { get, getAll, put } from '@/lib/store';
import { networkNow } from '@/lib/time/networkClock';
import { activeBounties, campaignView, isBountyOpen } from '@/lib/tokenHolds/holdLedger';
import { getCampaign, hydrateHolds, subscribeHolds } from '@/lib/tokenHolds/holdStore';
import type { HoldMesh } from '@/lib/tokenHolds/holdSync';
import type { Notification } from '@/types';
import { launchEntries, provenLaunch } from './launchLedger';
import { bountiesPath, CHAINS_PATH, isAnnouncementId, marketPath, type AnnouncementKind, type AnnouncementRef } from './tags';

export const ALERT_CHANNEL: Record<AnnouncementKind, string> = {
  token: networkScoped('market-announce'),
  chain: networkScoped('chain-deploy-alert'),
  bounty: networkScoped('bounty-alert'),
};
const KINDS = Object.keys(ALERT_CHANNEL) as AnnouncementKind[];

/** News older than this rings nobody's bell. */
export const FRESH_MS = 24 * 60 * 60_000;
const FUTURE_SLACK_MS = 5 * 60_000;
const MAX_WAITING = 200;
const MAX_WAITING_PER_PEER = 20;
/** Bounties cost nothing to cancel and make again, so one member's stop ringing after this many a day. */
export const MAX_BOUNTY_NOTICES_A_DAY = 5;

interface Hint extends AnnouncementRef { ownerId: string; card?: unknown }
interface Waiting extends Hint { peerId: string; heardAt: number }
type Notice = Pick<Notification, 'id' | 'type' | 'title' | 'content' | 'link' | 'linkLabel'>;

const keyOf = (h: Hint) => `${h.kind}:${h.ownerId}:${h.id}`;
const isFresh = (at: number, now = networkNow()) => at > now - FRESH_MS && at < now + FUTURE_SLACK_MS;

function readHint(kind: AnnouncementKind, payload: unknown): Hint | null {
  const p = payload as Partial<Hint> | null;
  if (!p || typeof p !== 'object' || !isAnnouncementId(p.id)) return null;
  if (typeof p.ownerId !== 'string' || !/^[a-f0-9]{16}$/.test(p.ownerId)) return null;
  return { kind, id: p.id, ownerId: p.ownerId, ...(kind === 'chain' ? { card: p.card } : {}) };
}

async function handleOf(userId: string): Promise<string> {
  const user = await get<{ displayName?: string; username?: string }>('users', userId).catch(() => undefined);
  return (user?.username?.trim() ? `@${user.username.trim()}` : user?.displayName?.trim()) || `User ${userId.slice(0, 8)}`;
}

/** The notice a hint has earned; 'wait' while the ledger doesn't back it yet, null when it never needs one. */
async function noticeFor(h: Hint, me: string): Promise<Notice | 'wait' | null> {
  const ledger = getSwarmChain();
  if (h.kind === 'bounty') {
    const bounty = getCampaign(h.id);
    if (!bounty) return 'wait';
    if (bounty.type !== 'bounty' || bounty.ownerId !== h.ownerId || !isFresh(bounty.createdAt)) return null;
    const view = campaignView(ledger, bounty);
    if (!view.funded) return 'wait';
    if (!isBountyOpen(view)) return null;
    return {
      id: `bounty-new:${me}:${h.id}`, type: 'bounty', title: `🎯 New Bounty: ${bounty.name}`,
      content: `Earn ${bounty.reward.toLocaleString(undefined, { maximumFractionDigits: 6 })} $${bounty.ticker}`,
      link: bountiesPath(h.ownerId), linkLabel: 'View bounty',
    };
  }
  const mined = launchEntries(ledger, h.kind, h.ownerId, h.id).filter((e) => e.mined);
  const launch = await provenLaunch(mined, h.ownerId);
  if (!launch) return 'wait';
  if (!isFresh(launch.at)) return null;
  const who = await handleOf(h.ownerId);
  // An account launches one token and one sub-chain, so it can ring once for each.
  const id = `launch-${h.kind}:${me}:${h.ownerId}`;
  if (h.kind === 'token') {
    return {
      id, type: 'system', title: `🪙 New creator token: $${launch.ticker}`,
      content: `${who} launched creator token $${launch.ticker} (${launch.name})`, link: marketPath(h.ownerId), linkLabel: 'Visit Market',
    };
  }
  return {
    id, type: 'system', title: `⛓️ New sub-chain: ${launch.name}`,
    content: `${who} launched the ${launch.name} chain ($${launch.ticker})`, link: CHAINS_PATH, linkLabel: 'Explore chain',
  };
}

async function bountyNoticesToday(me: string, ownerId: string): Promise<number> {
  const since = Date.now() - FRESH_MS;
  return (await getAll<Notification>('notifications')).filter((n) => n.triggeredBy === ownerId
    && n.id.startsWith(`bounty-new:${me}:`) && Date.parse(n.createdAt) > since).length;
}

/** Quiet on purpose: the roar is kept for what somebody did to this person. */
async function leaveNotice(notice: Notice, me: string, from: string): Promise<void> {
  if (await get('notifications', notice.id)) return;
  if (notice.type === 'bounty' && await bountyNoticesToday(me, from) >= MAX_BOUNTY_NOTICES_A_DAY) return;
  await put('notifications', {
    ...notice, userId: me, triggeredBy: from, triggeredByName: await handleOf(from), read: isReadElsewhere(notice.id), createdAt: new Date().toISOString(),
  } satisfies Notification);
  window.dispatchEvent(new CustomEvent('notifications-updated', { detail: { userId: me } }));
}

const memberId = (): string | null => {
  const user = getCurrentUser();
  return user && !isGuestUser(user) ? user.id : null;
};

// ── Sending ─────────────────────────────────────────────────────────────

async function chainCard(coin: DeployedCoin): Promise<CoinShareMessage | undefined> {
  const { getLocalRosterSigner } = await import('@/lib/blockchain/cellChain/cellChains');
  const signer = await getLocalRosterSigner().catch(() => null);
  const user = getCurrentUser();
  return signer?.userId === coin.deployerUserId ? signCoinShare(coin, user?.displayName || user?.username || '', signer) : undefined;
}

/** What this member made in the last day. */
async function ownNews(me: string): Promise<Array<Hint & { coin?: DeployedCoin }>> {
  const [token, coins] = await Promise.all([getProfileToken(me), getUserCoins(me)]);
  return [
    ...(token && !token.closedAt && isFresh(Date.parse(token.deployedAt)) ? [{ kind: 'token' as const, id: token.tokenId, ownerId: me }] : []),
    ...coins.filter((c) => isFresh(Date.parse(c.deployedAt))).map((coin) => ({ kind: 'chain' as const, id: coin.coinId, ownerId: me, coin })),
    ...activeBounties(getSwarmChain(), me).filter((v) => isFresh(v.campaign.createdAt)).map((v) => ({ kind: 'bounty' as const, id: v.campaign.id, ownerId: me })),
  ];
}

// ── Both ends ───────────────────────────────────────────────────────────

/** One run at a time; asked again meanwhile, it runs once more. */
function coalesced(fn: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => {
      do { again = false; await fn(); } while (again);
    })().catch((err) => console.warn('[alerts]', err)).finally(() => { running = null; });
    return running;
  };
}

export type AlertMesh = Pick<HoldMesh, 'send' | 'onMessage' | 'getConnectedPeerIds'>;

export function wireAlerts(mesh: AlertMesh): { tell: () => Promise<void>; settle: () => Promise<void>; stop: () => void } {
  const waiting = new Map<string, Waiting>();
  const told = new Map<string, Set<string>>();

  const tell = coalesced(async () => {
    const peers = mesh.getConnectedPeerIds();
    // A peer that comes back is told again: it may have been reloaded before the news was mined.
    for (const id of told.keys()) if (!peers.includes(id)) told.delete(id);
    const me = memberId();
    // What is made inside a private cell isn't cried out over the open mesh.
    if (!me || peers.length === 0 || !cellAllowsMeshBroadcast()) return;
    await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
    for (const { coin, ...hint } of await ownNews(me)) {
      const key = keyOf(hint);
      const missing = peers.filter((p) => !told.get(p)?.has(key));
      if (missing.length === 0) continue;
      const packet = { id: hint.id, ownerId: hint.ownerId, ...(coin ? { card: await chainCard(coin) } : {}) };
      for (const peerId of missing) {
        if (!await mesh.send(ALERT_CHANNEL[hint.kind], peerId, packet)) continue;
        told.set(peerId, (told.get(peerId) ?? new Set()).add(key));
      }
    }
  });

  const settle = coalesced(async () => {
    const me = memberId();
    if (!me || waiting.size === 0) return;
    await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
    const blocked = new Set(await getBlockedUserIds(me));
    for (const [key, h] of [...waiting]) {
      if (h.ownerId === me || blocked.has(h.ownerId) || Date.now() - h.heardAt > FRESH_MS) { waiting.delete(key); continue; }
      const notice = await noticeFor(h, me);
      if (notice === 'wait') continue;
      waiting.delete(key);
      if (!notice) continue;
      // The owner's signed card lets the chain be added from Wallet > Chain.
      const card = h.card as CoinShareMessage | undefined;
      if (h.kind === 'chain' && card?.coin?.coinId === h.id && card.coin.deployerUserId === h.ownerId) await receiveCoinShare(me, card);
      await leaveNotice(notice, me, h.ownerId);
    }
  });

  const offs = KINDS.map((kind) => mesh.onMessage(ALERT_CHANNEL[kind], (peerId, payload) => {
    const hint = readHint(kind, payload);
    if (!hint || waiting.has(keyOf(hint)) || waiting.size >= MAX_WAITING) return;
    if ([...waiting.values()].filter((w) => w.peerId === peerId).length >= MAX_WAITING_PER_PEER) return;
    waiting.set(keyOf(hint), { ...hint, peerId, heardAt: Date.now() });
    void settle();
  }));
  return { tell, settle, stop: () => offs.forEach((off) => off()) };
}

/** App-wide; no page owns it. Hold sync says when the ledger or the records change, and every 30 seconds. */
export function startAlerts(): () => void {
  let stopped = false;
  let stop: (() => void) | undefined;
  void (async () => {
    const mesh = (await import('@/lib/p2p/swarmMesh.standalone')).getSwarmMeshStandalone();
    if (stopped) return;
    const wired = wireAlerts(mesh);
    const run = () => { void wired.tell(); void wired.settle(); };
    const offs = [wired.stop, subscribeHolds(run), mesh.onPeersChange(() => { void wired.tell(); })];
    stop = () => offs.forEach((off) => off());
  })().catch((err) => console.warn('[alerts] did not start', err));
  return () => { stopped = true; stop?.(); };
}
