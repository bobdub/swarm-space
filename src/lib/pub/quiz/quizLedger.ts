/**
 * The Quantum Quiz on the ledger: who entered, what they scored, what is in
 * Bob's Kitty and who may be paid from it. Every peer checks these rules
 * (`chain.ts`, `payoutRules.ts`), so all of it is pure over the entries so far.
 *
 *   • entry: the fee, from a player, or from the village chest for a villager
 *   • sheet: a player's twenty marks, with a token amount, since a transfer of nothing is refused
 *   • topic: a member pays to choose the subject the next quiz asks most about; the first to do so has it
 *   • gift: out of the kitty once the quiz has ended, the swarm's share, into the Market Vault
 *   • prize: what is left, in equal shares to everyone with the best score
 *
 * A kitty has no key and no owner: any member's device may carry a payment out,
 * and it can only go to a winner or the vault, once. Entries and sheets count only in a
 * block stamped before the quiz ends, so nothing changes once it pays; a topic
 * only before the quiz opens, so everybody is asked about the same one.
 *
 * A player's marks are the word of the player's own app, signed by them. The
 * questions ship with the app and no server marks a sheet, so a changed app
 * could claim a better score.
 *
 * Changing a number, a villager's marks or the order of the subjects here
 * changes what older quizzes owed: give it a first week instead.
 */
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { COMMUNITY_POOL, isMemberAddress } from '@/lib/blockchain/issuance';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import { INITIAL_NPCS } from '@/lib/brain/npc/seedCommunity';
import { CHEST_SPEND_SHARE, VILLAGE_CHEST_ADDRESS } from '@/lib/world/tradingStand/villageChest';
import { quizCloses, quizOpens } from './quizTime';

/** bobdub named it, 2 January 2027. */
export const KITTY = "Bob's Kitty";
/** SWARM to enter, for players and villagers alike. */
export const QUIZ_FEE = 2;
/** SWARM to choose the next quiz's topic. */
export const TOPIC_FEE = 5;
/** The part of every kitty that is given to the swarm. */
export const SWARM_SHARE = 0.2;
/** SWARM that goes along with a sheet, into the kitty. */
export const SHEET_AMOUNT = 0.000001;
export const QUIZ_SUBJECTS = ['swarm', 'mintme', 'llms', 'science', 'space', 'geography', 'history', 'music', 'screen', 'words', 'sport', 'food', 'animals'] as const;
export type QuizSubject = (typeof QUIZ_SUBJECTS)[number];
export const QUIZ_LENGTH = 20;
/** What is left after one question on every subject: the topic's, or a second one on these many subjects in turn. */
const EXTRA = QUIZ_LENGTH - QUIZ_SUBJECTS.length;
/** Villagers who enter each week; the eight founders take turns. */
export const VILLAGERS_A_WEEK = 4;

/** One mark a question: 0 is right, 1 to 3 the wrong answer given, - none in time. */
const MARKS = new RegExp(`^[0-3-]{${QUIZ_LENGTH}}$`);
const KITTY_PREFIX = 'pub-escrow:quiz:';
const micro = (swarm: unknown) => Math.round(Number(swarm) * 1e6);

export const kittyAddress = (week: number): string => `${KITTY_PREFIX}${week}`;
export const isKitty = (address: unknown): boolean => typeof address === 'string' && address.startsWith(KITTY_PREFIX);
export const isQuizEntry = (tx: SwarmTransaction): boolean => isKitty(tx.to) || isKitty(tx.from);

function weekOf(address: string): number | null {
  const week = address.slice(KITTY_PREFIX.length);
  return /^[1-9]\d{0,4}$/.test(week) ? Number(week) : null;
}

export const isSubject = (value: unknown): value is QuizSubject => QUIZ_SUBJECTS.includes(value as QuizSubject);

/** The subject of each of the twenty questions of quiz no. `week`, in the order they are asked. */
export function paperOf(week: number, topic?: QuizSubject): QuizSubject[] {
  const twice = new Set(Array.from({ length: EXTRA }, (_, i) => QUIZ_SUBJECTS[((week - 1) * EXTRA + i) % QUIZ_SUBJECTS.length]));
  return QUIZ_SUBJECTS.flatMap((subject) => Array<QuizSubject>(1 + (topic ? (subject === topic ? EXTRA : 0) : twice.has(subject) ? 1 : 0)).fill(subject));
}

export const scoreOf = (marks: string | null): number => (marks ? [...marks].filter((m) => m === '0').length : 0);

// ── Villagers ────────────────────────────────────────────────────────────

/** Who from the village enters quiz no. `week`. */
export const villagersIn = (week: number): string[] => Array.from({ length: VILLAGERS_A_WEEK },
  (_, i) => INITIAL_NPCS[((week - 1) * VILLAGERS_A_WEEK + i) % INITIAL_NPCS.length].name);

/** How often a villager is right in a subject: some know their stars, others their cheeses. */
export const villagerKnows = (name: string, subject: QuizSubject): number => 0.35 + 0.4 * hash01(`quiz:${name}:${subject}`);

/** A villager's marks. */
export function villagerMarks(name: string, week: number, topic?: QuizSubject): string {
  return paperOf(week, topic).map((subject, i) => {
    const roll = hash01(`quiz:${week}:${name}:${i}`);
    const knows = villagerKnows(name, subject);
    return roll < knows ? '0' : String(1 + Math.min(2, Math.floor(((roll - knows) / (1 - knows)) * 3)));
  }).join('');
}

// ── A quiz, read from the ledger ─────────────────────────────────────────

export interface Entrant {
  /** The member's id, or `npc:` and the villager's name. */
  key: string;
  villager?: string;
  /** Null until a player hands in. */
  marks: string | null;
  /** SWARM paid out to them. */
  won: number;
}

export interface QuizNight {
  week: number;
  entrants: Map<string, Entrant>;
  /** Millionths of a SWARM that came in. */
  kittyMicro: number;
  /** What a member paid to have asked about, and who. */
  topic?: QuizSubject;
  topicBy?: string;
  /** SWARM given to the swarm. */
  given: number;
}

const emptyNight = (week: number): QuizNight => ({ week, entrants: new Map(), kittyMicro: 0, given: 0 });

const payerOf = (tx: SwarmTransaction): { key: string; villager?: string } | null => {
  if (isMemberAddress(tx.from)) return { key: tx.from };
  const villager = tx.meta?.villager;
  return tx.from === VILLAGE_CHEST_ADDRESS && typeof villager === 'string' ? { key: `npc:${villager}`, villager } : null;
};

/** Whether an entry or a sheet fits the quiz as it stands, leaving out when it came. Amounts are exact: a hair less would leave the last prize short. */
function fits(night: QuizNight, tx: SwarmTransaction): boolean {
  const payer = payerOf(tx);
  if (tx.type !== 'token_transfer' || tx.fee || !payer) return false;
  const entrant = night.entrants.get(payer.key);
  if (tx.meta?.quiz === 'topic') return !payer.villager && !night.topic && isSubject(tx.meta.topic) && tx.amount === TOPIC_FEE;
  if (tx.meta?.quiz === 'entry') {
    return !entrant && tx.amount === QUIZ_FEE && (!payer.villager || villagersIn(night.week).includes(payer.villager));
  }
  return tx.meta?.quiz === 'sheet' && !payer.villager && !!entrant && entrant.marks === null
    && tx.amount === SHEET_AMOUNT && typeof tx.meta.marks === 'string' && MARKS.test(tx.meta.marks);
}

/** Every quiz on the ledger, by number. */
export function quizNights(ledger: Iterable<SwarmTransaction>): Map<number, QuizNight> {
  const nights = new Map<number, QuizNight>();
  for (const tx of ledger) {
    if (!isQuizEntry(tx)) continue;
    const paidOut = isKitty(tx.from);
    const week = weekOf(paidOut ? tx.from : tx.to);
    if (week === null) continue;
    const night = nights.get(week) ?? emptyNight(week);
    if (paidOut) {
      const winner = tx.meta?.quiz === 'prize' ? night.entrants.get(String(tx.meta.winner)) : undefined;
      if (winner) winner.won += Number(tx.amount) || 0;
      // By its own word, never by who else it names, or the same gift could be paid again and again.
      if (tx.meta?.quiz === 'gift') night.given += Number(tx.amount) || 0;
      continue;
    }
    if (!fits(night, tx)) continue;
    const payer = payerOf(tx)!;
    if (tx.meta?.quiz === 'topic') { night.topic = tx.meta.topic as QuizSubject; night.topicBy = payer.key; }
    else if (tx.meta?.quiz === 'entry') night.entrants.set(payer.key, { ...payer, marks: payer.villager ? villagerMarks(payer.villager, week, night.topic) : null, won: 0 });
    else night.entrants.get(payer.key)!.marks = String(tx.meta?.marks);
    night.kittyMicro += micro(tx.amount);
    nights.set(week, night);
  }
  return nights;
}

export const kittyOf = (night: QuizNight): number => night.kittyMicro / 1e6;

/** The swarm's share, who has the best score, and what each of them gets. A kitty nobody entered for is all the swarm's. */
export function prizesOf(night: QuizNight): { winners: Entrant[]; share: number; best: number; gift: number } {
  const all = [...night.entrants.values()];
  const best = Math.max(0, ...all.map((e) => scoreOf(e.marks)));
  const winners = all.filter((e) => scoreOf(e.marks) === best);
  const giftMicro = winners.length ? Math.floor(night.kittyMicro * SWARM_SHARE) : night.kittyMicro;
  return { winners, best, gift: giftMicro / 1e6, share: winners.length ? Math.floor((night.kittyMicro - giftMicro) / winners.length) / 1e6 : 0 };
}

export const entryId = (week: number, key: string): string => `quiz-${week}-entry-${key}`;
export const sheetId = (week: number, key: string): string => `quiz-${week}-sheet-${key}`;
export const topicId = (week: number, key: string): string => `quiz-${week}-topic-${key}`;
export const giftId = (week: number): string => `quiz-${week}-gift`;
/** The marks a gift carries. The Market Vault counts what comes in by the first two. */
export const giftMeta = (week: number) => ({ marketVault: true, direction: 'vault-sell', quiz: 'gift', week });
export const prizeId = (week: number, key: string): string => `quiz-${week}-prize-${key}`;
/**
 * The id to write `want` under, or null when it is there already. Ids are easy
 * to guess, so one that somebody gave to something else is passed over.
 */
export function freeId(txs: () => Iterable<SwarmTransaction>, want: Pick<SwarmTransaction, 'id' | 'from' | 'to' | 'amount'>): string | null {
  const taken = new Map<string, SwarmTransaction>();
  for (const tx of txs()) if (tx.id.startsWith(want.id)) taken.set(tx.id, tx);
  for (let n = 1; ; n++) {
    const id = n === 1 ? want.id : `${want.id}~${n}`;
    const there = taken.get(id);
    if (!there) return id;
    if (there.from === want.from && there.to === want.to && there.amount === want.amount) return null;
  }
}
/** Where a winner's share goes: a villager's into the chest the village shares. */
export const prizeGoesTo = (winner: Entrant): string => (winner.villager ? VILLAGE_CHEST_ADDRESS : winner.key);

// ── What a block may carry ───────────────────────────────────────────────

interface Terms { ledger: readonly SwarmTransaction[]; at: number }

/** Whether something paid into a kitty may stand in a block stamped `at`. */
export function kittyTakes(tx: SwarmTransaction, { ledger, at }: Terms): boolean {
  const week = weekOf(tx.to);
  if (week === null) return false;
  const [from, until] = tx.meta?.quiz === 'topic' ? [quizOpens(week - 1), week > 1 ? quizOpens(week) : 0] : [quizOpens(week), quizCloses(week)];
  return at >= from && at < until && fits(quizNights(ledger).get(week) ?? emptyNight(week), tx);
}

/** Whether a prize or the swarm's share may leave a kitty. */
export function kittyPays(tx: SwarmTransaction, { ledger, at }: Terms): boolean {
  const week = weekOf(tx.from);
  if (tx.type !== 'token_transfer' || tx.fee || week === null || at < quizCloses(week)) return false;
  const night = quizNights(ledger).get(week);
  if (!night) return false;
  const { winners, share, gift } = prizesOf(night);
  if (tx.meta?.quiz === 'gift') {
    return night.given === 0 && tx.to === COMMUNITY_POOL && tx.meta.marketVault === true && tx.meta.direction === 'vault-sell' && tx.amount === gift;
  }
  const winner = tx.meta?.quiz === 'prize' && winners.find((w) => w.key === tx.meta?.winner);
  return !!winner && winner.won === 0 && tx.to === prizeGoesTo(winner) && tx.amount === share;
}

/** What the village chest may pay a villager's entry with: no more than half of what it holds, as for its other spends. */
export const chestMayEnter = (tx: SwarmTransaction, balance: number): boolean =>
  tx.type === 'token_transfer' && Number(tx.amount) <= balance * CHEST_SPEND_SHARE + 1e-6;

/** A quiz entry the ledger refused that can't stand later either: the quiz has ended, or somebody else chose the topic first. */
export function quizEntryIsLate(tx: SwarmTransaction, at: number): boolean {
  if (!isQuizEntry(tx)) return false;
  const week = weekOf(isKitty(tx.from) ? tx.from : tx.to);
  return week === null || tx.meta?.quiz === 'topic' || at >= quizCloses(week);
}

// ── The record ───────────────────────────────────────────────────────────

export interface RecordLine {
  key: string;
  villager?: string;
  played: number;
  best: number;
  last: number;
  wins: number;
  winnings: number;
}

/** Everybody who was in a quiz that has ended, most winnings first. */
export function quizRecord(nights: Map<number, QuizNight>, now: number): RecordLine[] {
  const lines = new Map<string, RecordLine>();
  for (const night of [...nights.values()].sort((a, b) => a.week - b.week)) {
    if (now < quizCloses(night.week)) continue;
    for (const e of night.entrants.values()) {
      const line = lines.get(e.key) ?? { key: e.key, villager: e.villager, played: 0, best: 0, last: 0, wins: 0, winnings: 0 };
      line.played++;
      line.last = scoreOf(e.marks);
      line.best = Math.max(line.best, line.last);
      if (e.won > 0) line.wins++;
      line.winnings = Math.round((line.winnings + e.won) * 1e6) / 1e6;
      lines.set(e.key, line);
    }
  }
  return [...lines.values()].sort((a, b) => b.winnings - a.winnings || b.best - a.best || (a.key < b.key ? -1 : 1));
}

/** What Bob's Kitty has taken in since the first quiz, and what it gave the swarm. */
export function kittyTotals(nights: Map<number, QuizNight>): { raised: number; given: number } {
  let raisedMicro = 0;
  let givenMicro = 0;
  for (const night of nights.values()) { raisedMicro += night.kittyMicro; givenMicro += micro(night.given); }
  return { raised: raisedMicro / 1e6, given: givenMicro / 1e6 };
}
