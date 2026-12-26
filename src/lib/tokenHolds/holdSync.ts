/**
 * holdSync — carries hold records between peers, pays airdrop claims on the
 * creator's device and rings the bell, for as long as the app is open.
 *
 * New records go out when made and are passed on once by whoever had not seen
 * them. A peer who connects asks for the ones it lacks by listing the ids it
 * holds, so neither the maker nor the first receiver need still be there.
 */
import { networkScoped } from "@/lib/blockchain/network";
import { getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { isReadElsewhere } from '@/lib/noticeReads';
import { roarForNotification } from '@/lib/notificationRoar';
import { get, put } from '@/lib/store';
import { networkNow } from '@/lib/time/networkClock';
import type { Notification } from '@/types';
import { campaignView, dropView, isDropOpen, pendingEntries, vaultHoldings } from './holdLedger';
import { dropLostClaims, settleAirdrops } from './holdActions';
import { acceptRecords, attachHoldGossip, getCampaign, getHoldRecord, hydrateHolds, listHoldRecords, notifyHolds, removeRecords } from './holdStore';
import type { AnyCampaign, AnyVaultRecord, HoldRecord } from './records';

export const HOLD_CHANNEL = networkScoped('token-holds');
export const HOLD_REQUEST = networkScoped('token-holds:sync-request');
const TICK_MS = 30_000;
/** Peers are asked again now and then, for a record that was lost on the way. */
const ASK_EVERY_MS = 5 * 60_000;
const PAGE_CHARS = 64_000;
const MAX_KNOWN_IDS = 20_000;
/** What is over stays this long, for a peer who was away. */
const KEEP_MS = 30 * 24 * 60 * 60_000;

export interface HoldMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  broadcast: (channel: string, payload: unknown) => void;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  getConnectedPeerIds: () => string[];
}

const isOver = (c: AnyCampaign) => {
  const v = campaignView(getSwarmChain(), c);
  return v.funded && !(v.left > 0);
};

const vaultHolds = (v: AnyVaultRecord) => vaultHoldings(getSwarmChain(), v);

/** Is this still worth sending to a peer? */
function isLive(r: HoldRecord, now: number): boolean {
  if (r.type === 'drop') return isDropOpen(dropView(getSwarmChain(), r));
  // Kept by peers only so its owner's key outlives this browser.
  if (r.type === 'vault' || r.type === 'page-vault') return vaultHolds(r).some((h) => h.left > 0);
  const c = r.type === 'bounty' || r.type === 'airdrop' ? r : getCampaign(r.campaignId);
  return !!c && campaignView(getSwarmChain(), c).funded && (!isOver(c) || now - c.createdAt < KEEP_MS);
}

/** Records nobody needs any more. One's own stay while they could still hold tokens. */
export function stale(now = networkNow()): string[] {
  const me = getCurrentUser()?.id;
  const old = (r: HoldRecord) => now - r.createdAt > KEEP_MS;
  const gone = new Set(listHoldRecords().filter((r) => {
    if (r.type === 'vault' || r.type === 'page-vault') {
      const held = vaultHolds(r);
      return old(r) && (held.length > 0 ? held.every((h) => h.left <= 0) : r.ownerId !== me);
    }
    if (r.type !== 'drop' && r.type !== 'bounty' && r.type !== 'airdrop' || !old(r)) return false;
    const over = r.type === 'drop' ? dropView(getSwarmChain(), r).claimMined : isOver(r);
    const funded = r.type === 'drop' ? dropView(getSwarmChain(), r).lock !== null : campaignView(getSwarmChain(), r).funded;
    return over || (!funded && r.ownerId !== me);
  }).map((r) => r.id));
  for (const r of listHoldRecords()) if ('campaignId' in r && gone.has(r.campaignId)) gone.add(r.id);
  return [...gone];
}

async function nameOf(userId: string): Promise<string> {
  const user = await get<{ displayName?: string; username?: string }>('users', userId).catch(() => undefined);
  return user?.displayName?.trim() || (user?.username?.trim() ? `@${user.username}` : `User ${userId.slice(0, 8)}`);
}

async function ring(id: string, to: string, from: string, title: string, content: string, link: string): Promise<void> {
  if (await get('notifications', id)) return;
  const read = isReadElsewhere(id);
  await put('notifications', {
    id, userId: to, type: 'bounty', triggeredBy: from, triggeredByName: await nameOf(from), title, content, link,
    linkLabel: 'View bounty', read, createdAt: new Date().toISOString(),
  } satisfies Notification);
  window.dispatchEvent(new CustomEvent('notifications-updated', { detail: { userId: to } }));
  if (!read) try { roarForNotification({ type: 'bounty', userId: to, triggeredBy: from }); } catch { /* sound is best-effort */ }
}

/** The bell for a submission to one's bounty, and for one's submission being declined. An accepted one rings with its payment. */
export async function ringFor(r: HoldRecord): Promise<void> {
  const me = getCurrentUser()?.id;
  if (!me || r.ownerId === me || (r.type !== 'entry' && r.type !== 'decline')) return;
  const c = getCampaign(r.campaignId);
  if (c?.type !== 'bounty') return;
  const link = `/u/${c.ownerId}?tab=market`;
  if (r.type === 'entry' && c.ownerId === me && pendingEntries(campaignView(getSwarmChain(), c)).some((e) => e.id === r.id)) {
    await ring(`bounty-entry:${r.id}`, me, r.ownerId, 'Bounty submission', `${await nameOf(r.ownerId)} submitted to “${c.name}”`, link);
  }
  if (r.type === 'decline') {
    const entry = getHoldRecord(r.entryId);
    if (entry?.type === 'entry' && entry.ownerId === me) {
      await ring(`bounty-decline:${r.id}`, me, c.ownerId, 'Submission declined', `${await nameOf(c.ownerId)} declined your submission to “${c.name}”`, link);
    }
  }
}

export function wireHolds(mesh: HoldMesh): { ask: (peerId: string) => void; stop: () => void } {
  const failed = (what: string) => (err: unknown) => console.warn(`[tokenHolds] ${what} failed`, err);
  attachHoldGossip((fresh) => {
    // Nothing goes out before its tokens are locked; a new campaign or drop is sent by `announce`.
    const now = networkNow();
    const live = fresh.filter((r) => isLive(r, now));
    if (live.length > 0) mesh.broadcast(HOLD_CHANNEL, live);
  });
  const offs = [
    mesh.onMessage(HOLD_CHANNEL, (_peer, payload) => {
      void acceptRecords(payload).then(async (fresh) => {
        for (const r of fresh) await ringFor(r);
        if (fresh.length > 0) await settleAirdrops();
      }).catch(failed('accept'));
    }),
    mesh.onMessage(HOLD_REQUEST, (peerId, payload) => {
      void (async () => {
        await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
        const have = (payload as { have?: unknown } | null)?.have;
        const known = new Set<unknown>(Array.isArray(have) ? have.slice(0, MAX_KNOWN_IDS) : []);
        const now = networkNow();
        let page: HoldRecord[] = [];
        let chars = 0;
        const flush = async () => { if (page.length > 0) await mesh.send(HOLD_CHANNEL, peerId, page); page = []; chars = 0; };
        const missing = listHoldRecords().filter((r) => !known.has(r.id) && isLive(r, now))
          .sort((a, b) => Number('campaignId' in a) - Number('campaignId' in b));
        for (const r of missing) {
          const size = JSON.stringify(r).length;
          if (chars + size > PAGE_CHARS) await flush();
          page.push(r);
          chars += size;
        }
        await flush();
      })().catch(failed('answer'));
    }),
  ];
  return {
    ask: (peerId) => {
      void hydrateHolds().then(() => mesh.send(HOLD_REQUEST, peerId, { have: listHoldRecords().map((r) => r.id) })).catch(failed('ask'));
    },
    stop: () => { attachHoldGossip(null); offs.forEach((off) => off()); },
  };
}

/** App-wide; no page owns it. */
export function startHoldSync(): () => void {
  let stopped = false;
  let stopMesh: (() => void) | undefined;
  let offPeers: (() => void) | undefined;
  let mesh: HoldMesh | undefined;
  let ask: ((peerId: string) => void) | undefined;
  /** When each peer now connected was last asked. */
  const asked = new Map<string, number>();
  /** Records of one's own whose lock was not yet seen when they were made. */
  const announced = new Set<string>();

  const askNew = () => {
    if (!mesh || !ask) return;
    const now = Date.now();
    const here = new Set(mesh.getConnectedPeerIds());
    for (const id of asked.keys()) if (!here.has(id)) asked.delete(id);
    for (const id of here) {
      if (now - (asked.get(id) ?? -Infinity) < ASK_EVERY_MS) continue;
      asked.set(id, now);
      ask(id);
    }
  };
  const announce = () => {
    const me = getCurrentUser()?.id;
    const now = networkNow();
    const ready = listHoldRecords().filter((r) => r.ownerId === me && 'holdId' in r && !announced.has(r.id) && isLive(r, now));
    for (const r of ready) announced.add(r.id);
    if (ready.length > 0) mesh?.broadcast(HOLD_CHANNEL, ready);
  };
  const onLedger = () => {
    if (stopped) return;
    for (const d of dropLostClaims()) {
      window.dispatchEvent(new CustomEvent('token-drop-lost', { detail: { ticker: d.ticker, amount: d.amount } }));
    }
    notifyHolds();
    announce();
    void settleAirdrops().catch((err) => console.warn('[tokenHolds] airdrop payment failed', err));
  };

  void (async () => {
    await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
    if (stopped) return;
    await removeRecords(stale());
    const m = (await import('@/lib/p2p/swarmMesh.standalone')).getSwarmMeshStandalone();
    if (stopped) return;
    mesh = m;
    const wired = wireHolds(m);
    ask = wired.ask;
    stopMesh = wired.stop;
    offPeers = m.onPeersChange(askNew);
    onLedger();
  })().catch((err) => console.warn('[tokenHolds] sync did not start', err));

  const timer = window.setInterval(() => { askNew(); onLedger(); }, TICK_MS);
  // Payments, blocks and tips all say so with one of these.
  const events = ['blockchain-transaction', 'wallet-tip-updated'];
  for (const e of events) window.addEventListener(e, onLedger);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    for (const e of events) window.removeEventListener(e, onLedger);
    offPeers?.();
    stopMesh?.();
  };
}
