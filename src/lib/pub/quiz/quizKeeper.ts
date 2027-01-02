/**
 * The quizmaster's chores, done by any signed-in member's device that is
 * online, wherever in the app they are: entering the villagers, handing in
 * this member's own finished answers, and paying Bob's Kitty out on Thursday
 * at 9 pm in New York. Every entry has an id all devices would give it, so the
 * ledger holds it once, and every peer checks it (`quizLedger.ts`).
 */
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { COMMUNITY_POOL } from '@/lib/blockchain/issuance';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { networkNow } from '@/lib/time/networkClock';
import { networkIso } from '@/lib/time/networkStamp';
import { coalesced } from '@/lib/utils/coalesced';
import { isOnlinePlay } from '@/lib/world/playMode';
import { CHEST_SPEND_SHARE, VILLAGE_CHEST_ADDRESS } from '@/lib/world/tradingStand/villageChest';
import { entryId, freeId, giftId, giftMeta, KITTY, kittyAddress, prizeGoesTo, prizeId, prizesOf, QUIZ_FEE, quizNights, scoreOf, villagersIn, type QuizNight } from './quizLedger';
import { entrantName } from './quizNames';
import { handIn, shouldHandIn } from './quizPlay';
import { LAST_ENTRY_MS, quizCloses, quizOpens, quizWeekAt } from './quizTime';

const ROUND_MS = 15_000;
/** Devices take turns over this long, so one usually finds the work done. */
const WAIT_MS = 40_000;
/** A win older than this is no longer news in the bar. */
const NEWS_MS = 10 * 60 * 1000;
/** Nor in the inbox. */
const NOTICE_MS = 30 * 24 * 60 * 60 * 1000;

export interface KeeperChain {
  whenReady(): Promise<unknown>;
  getChain(): SwarmBlock[];
  getPendingTransactions(): SwarmTransaction[];
  getBalance(address: string): number;
  getConfirmedBalance(address: string): number;
  addTransaction(tx: SwarmTransaction): void;
}

/** When a villager comes in with the fee: somewhere in the week, so the kitty grows. */
export function villagerComesAt(name: string, week: number): number {
  const opens = quizOpens(week);
  return opens + hash01(`quiz:${week}:${name}:comes`) * 0.8 * (quizCloses(week) - LAST_ENTRY_MS - opens);
}

async function write(chain: KeeperChain, id: string, from: string, to: string, amount: number, meta: Record<string, unknown>): Promise<boolean> {
  const free = freeId(() => [...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()], { id, from, to, amount });
  if (!free) return false;
  const { recordEntry } = await import('@/lib/blockchain/memberSignature');
  await recordEntry(chain, {
    id: free, type: 'token_transfer', from, to, amount, timestamp: networkIso(), signature: '', publicKey: from, nonce: Date.now(), fee: 0, meta,
  });
  return true;
}

/** Enter the villagers who are due and whom the chest can pay for. */
export async function enterVillagers(chain: KeeperChain, now: number, waitMs: number): Promise<number> {
  const week = quizWeekAt(now);
  if (now < quizOpens(week) || now > quizCloses(week) - LAST_ENTRY_MS) return 0;
  let entered = 0;
  for (const name of villagersIn(week)) {
    if (now < villagerComesAt(name, week) + waitMs) continue;
    const held = Math.min(chain.getConfirmedBalance(VILLAGE_CHEST_ADDRESS), chain.getBalance(VILLAGE_CHEST_ADDRESS));
    if (held * CHEST_SPEND_SHARE < QUIZ_FEE) break;
    if (await write(chain, entryId(week, `npc:${name}`), VILLAGE_CHEST_ADDRESS, kittyAddress(week), QUIZ_FEE, { quiz: 'entry', week, villager: name })) entered++;
  }
  return entered;
}

/** Pay out every quiz that has ended and still owes a winner or the swarm. */
export async function payWinners(chain: KeeperChain, nights: Map<number, QuizNight>, now: number, waitMs: number): Promise<number> {
  // Only once a block says it is past nine: until then another entry may still be on its way into an earlier one.
  const minedUntil = Date.parse(chain.getChain().at(-1)?.timestamp ?? '');
  let paid = 0;
  for (const night of nights.values()) {
    const closes = quizCloses(night.week);
    if (!(minedUntil >= closes) || now < closes + waitMs) continue;
    const { winners, share, gift } = prizesOf(night);
    if (night.given === 0 && gift > 0 && await write(chain, giftId(night.week), kittyAddress(night.week), COMMUNITY_POOL, gift, giftMeta(night.week))) paid++;
    for (const winner of winners) {
      if (winner.won > 0 || !(share > 0)) continue;
      if (await write(chain, prizeId(night.week, winner.key), kittyAddress(night.week), prizeGoesTo(winner), share, { quiz: 'prize', week: night.week, winner: winner.key })) paid++;
    }
  }
  return paid;
}

const told = new Set<string>();

/** A line in the bar for everyone there, and a notice for a member who won. */
async function tellWins(nights: Map<number, QuizNight>, me: string | undefined, now: number): Promise<void> {
  for (const night of nights.values()) {
    const since = now - quizCloses(night.week);
    if (since < 0 || since > NOTICE_MS) continue;
    const { winners, share, best, gift } = prizesOf(night);
    if (!winners.length || winners.some((w) => w.won === 0)) continue;
    const line = `quiz-${night.week}-won`;
    if (since < NEWS_MS && !told.has(line) && typeof window !== 'undefined') {
      told.add(line);
      const names = (await Promise.all(winners.map(entrantName))).join(' and ');
      window.dispatchEvent(new CustomEvent('pub:chat-line', { detail: {
        id: line, author: 'The Bar', ts: now,
        text: `🏆 Quantum Quiz no. ${night.week}: ${names} won ${KITTY} with ${best} right, ${share} SWARM${winners.length > 1 ? ' each' : ''}. ${gift} SWARM went to the swarm. Well played, everyone!`,
      } }));
    }
    const mine = winners.find((w) => w.key === me);
    if (!mine || !me || told.has(`${line}:${me}`)) continue;
    const { get, put } = await import('@/lib/store');
    const id = `quantum-quiz:${night.week}:${me}`;
    if (!await get('notifications', id)) {
      const { isReadElsewhere } = await import('@/lib/noticeReads');
      const read = isReadElsewhere(id);
      await put('notifications', {
        id, userId: me, type: 'wallet_deposit', triggeredBy: kittyAddress(night.week), triggeredByName: 'Quantum Quiz',
        title: `You won ${KITTY}`, content: `+${mine.won} SWARM for ${scoreOf(mine.marks)} right in Quantum Quiz no. ${night.week}`,
        link: '/wallet', linkLabel: 'Open wallet', read, createdAt: new Date().toISOString(),
      });
      window.dispatchEvent(new CustomEvent('notifications-updated', { detail: { userId: me } }));
      if (!read) try {
        const { roarForNotification } = await import('@/lib/notificationRoar');
        roarForNotification({ type: 'wallet_deposit', userId: me, triggeredBy: kittyAddress(night.week) });
      } catch { /* sound is best-effort */ }
    }
    told.add(`${line}:${me}`);
  }
}

/** One round of the chores. */
export async function tendQuiz(): Promise<void> {
  const now = networkNow();
  if (now < quizOpens(1)) return;
  const { getSwarmChain } = await import('@/lib/blockchain/chain');
  const chain: KeeperChain = getSwarmChain();
  await chain.whenReady();
  const mined = quizNights(chain.getChain().flatMap((b) => b.transactions ?? []));
  const user = getCurrentUser();
  const me = user && !isGuestUser(user) ? user.id : undefined;
  await tellWins(mined, me, now);
  // Nothing is written that couldn't be signed and sent at once.
  if (!me || !isOnlinePlay() || !await getCachedPrivateKey()) return;
  const week = quizWeekAt(now);
  const mine = quizNights([...chain.getChain().flatMap((b) => b.transactions ?? []), ...chain.getPendingTransactions()]).get(week)?.entrants.get(me);
  let wrote = 0;
  if (mine && mine.marks === null && shouldHandIn(week, me, now)) { await handIn(week); wrote++; }
  const waitMs = hash01(`${me}:${week}:quiz`) * WAIT_MS;
  wrote += await enterVillagers(chain, now, waitMs);
  wrote += await payWinners(chain, mined, now, waitMs);
  if (wrote && typeof window !== 'undefined') window.dispatchEvent(new Event('blockchain-transaction'));
}

/** Keep at it while the app is open. */
export function startQuizKeeper(): () => void {
  const round = coalesced('quantum quiz', tendQuiz);
  void round();
  const timer = window.setInterval(() => void round(), ROUND_MS);
  return () => window.clearInterval(timer);
}

/** Test seam. */
export const _resetQuizKeeperForTest = (): void => told.clear();
