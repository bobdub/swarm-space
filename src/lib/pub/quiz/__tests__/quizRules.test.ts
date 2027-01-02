import { describe, expect, it } from 'vitest';
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { ENTRY_PROOF_CUTOFF_MS } from '@/lib/blockchain/issuance';
import { buildDonorLeaderboard } from '@/lib/blockchain/infinity/donorLeaderboard';
import { VILLAGE_CHEST_ADDRESS } from '@/lib/world/tradingStand/villageChest';
import { drawPaper, isQuestionId, questionFor } from '../quizDraw';
import {
  giftId, giftMeta, KITTY, kittyAddress, kittyOf, kittyTotals, paperOf, prizesOf, QUIZ_FEE, QUIZ_LENGTH, QUIZ_SUBJECTS, quizNights, quizRecord, scoreOf,
  SHEET_AMOUNT, TOPIC_FEE, villagerMarks, villagersIn,
} from '../quizLedger';
import { QUESTIONS } from '../questions';
import { quizCloses, quizOpens, quizWeekAt } from '../quizTime';

const ann = 'a'.repeat(16), ben = 'b'.repeat(16);
let n = 0;
const tx = (from: string, week: number, amount: number, meta: Record<string, unknown>, out?: string): SwarmTransaction => ({
  id: `q-${++n}`, type: 'token_transfer', from, to: out ?? kittyAddress(week), amount, fee: 0, nonce: n, publicKey: '', signature: '', timestamp: '', meta: { week, ...meta },
} as SwarmTransaction);
const enter = (who: string, week = 1) => tx(who, week, QUIZ_FEE, { quiz: 'entry' });
const sheet = (who: string, right: number, week = 1) => tx(who, week, SHEET_AMOUNT, { quiz: 'sheet', marks: '0'.repeat(right).padEnd(QUIZ_LENGTH, '1') });

describe('when it ends', () => {
  it('is Thursday 9 pm on New York clocks, every week for ten years', () => {
    const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
    const odd = Array.from({ length: 520 }, (_, i) => clock.format(quizCloses(i + 1))).filter((said) => said !== 'Thursday 21:00');
    expect(odd).toEqual([]);
  });

  it('runs one quiz after the other, from the fork on', () => {
    expect(quizOpens(1)).toBe(ENTRY_PROOF_CUTOFF_MS);
    expect(quizWeekAt(0)).toBe(1);
    for (const w of [1, 2, 9, 10, 44, 45, 300]) {
      expect(quizWeekAt(quizCloses(w) - 1)).toBe(w);
      expect(quizWeekAt(quizCloses(w))).toBe(w + 1);
    }
  });
});

describe('the questions', () => {
  it('are plenty in every subject, each asked once, with four different answers', () => {
    const all = QUIZ_SUBJECTS.flatMap((s) => { expect(QUESTIONS[s].length, s).toBeGreaterThanOrEqual(24); return QUESTIONS[s]; });
    expect(all.filter((q) => q.answers.length !== 4 || new Set(q.answers).size !== 4 || q.answers.some((a) => !a.trim()) || !/[?.]$/.test(q.question)).map((q) => q.question)).toEqual([]);
    expect(new Set(all.map((q) => q.question)).size).toBe(all.length);
  });

  it('cover every subject, and eight times the topic somebody chose', () => {
    for (const week of [1, 2, 3, 14]) {
      expect(paperOf(week)).toHaveLength(QUIZ_LENGTH);
      expect(new Set(paperOf(week)).size).toBe(QUIZ_SUBJECTS.length);
    }
    const space = paperOf(4, 'space');
    expect(space).toHaveLength(QUIZ_LENGTH);
    expect(space.filter((s) => s === 'space')).toHaveLength(8);
    expect(new Set(space).size).toBe(QUIZ_SUBJECTS.length);
  });

  it('are drawn for each player alone, and none comes back before its subject is used up', () => {
    const topicOf = (w: number) => (w === 2 ? 'mintme' as const : undefined);
    expect(drawPaper(ann, 1, topicOf)).toEqual(drawPaper(ann, 1, topicOf));
    expect(drawPaper(ann, 1, topicOf)).not.toEqual(drawPaper(ben, 1, topicOf));
    const mintme = [1, 2, 3, 4].flatMap((w) => drawPaper(ann, w, topicOf)).filter((id) => id.startsWith('mintme:'));
    expect(mintme.length).toBeGreaterThan(10);
    expect(new Set(mintme).size).toBe(mintme.length);
    expect([...questionFor(mintme[0], ann, 1).order].sort()).toEqual([0, 1, 2, 3]);
    expect(['mintme:0', 'mintme:99', 'cars:0', 7].map(isQuestionId)).toEqual([true, false, false, false]);
  });
});

describe('the kitty', () => {
  it('goes to the best score, less a fifth for the swarm; equals share it', () => {
    const played = [enter(ann), enter(ben), sheet(ann, 12), sheet(ben, 15)];
    const one = quizNights(played).get(1)!;
    expect(prizesOf(one)).toMatchObject({ best: 15, gift: 0.8, share: 3.200002, winners: [{ key: ben }] });
    const level = quizNights([enter(ann), enter(ben), sheet(ann, 15), sheet(ben, 15)]).get(1)!;
    expect(prizesOf(level)).toMatchObject({ share: 1.600001, winners: [{ key: ann }, { key: ben }] });
  });

  it('is all the swarm\'s when a topic was paid for and nobody came', () => {
    const night = quizNights([tx(ann, 2, TOPIC_FEE, { quiz: 'topic', topic: 'food' })]).get(2)!;
    expect(night).toMatchObject({ topic: 'food', topicBy: ann });
    expect(prizesOf(night)).toMatchObject({ gift: TOPIC_FEE, share: 0, winners: [] });
  });

  it('counts each fee, sheet and topic once, and nothing else', () => {
    const night = quizNights([
      tx(ann, 1, TOPIC_FEE, { quiz: 'topic', topic: 'space' }), tx(ben, 1, TOPIC_FEE, { quiz: 'topic', topic: 'food' }),
      enter(ann), enter(ann), tx(ben, 1, 1, { quiz: 'entry' }), sheet(ben, 20), sheet(ann, 9), sheet(ann, 20),
      tx(ann, 1, 50, {}), tx(VILLAGE_CHEST_ADDRESS, 1, QUIZ_FEE, { quiz: 'entry', villager: 'Somebody' }),
    ]).get(1)!;
    expect(night.topic).toBe('space');
    expect([...night.entrants.values()].map((e) => [e.key, scoreOf(e.marks)])).toEqual([[ann, 9]]);
    expect(kittyOf(night)).toBe(7.000001);
  });

  it('remembers what it earned and gave, and the donor board thanks it by name', () => {
    const gift = (week: number, amount: number) => ({ ...tx(kittyAddress(week), week, amount, giftMeta(week), 'community-pool'), id: giftId(week) });
    const ledger = [enter(ann), sheet(ann, 10), gift(1, 0.4), enter(ann, 2), sheet(ann, 10, 2), gift(2, 0.4)];
    expect(kittyTotals(quizNights(ledger))).toEqual({ raised: 4.000002, given: 0.8 });
    expect(buildDonorLeaderboard(ledger).donors).toMatchObject([{ name: KITTY, amounts: { SWARM: 0.8 }, donations: 2 }]);
  });
});

describe('the villagers and the record', () => {
  it('four villagers a week take turns, good at some things and never perfect at all', () => {
    expect(new Set([...villagersIn(1), ...villagersIn(2)]).size).toBe(8);
    const scores = Array.from({ length: 50 }, (_, i) => villagersIn(i + 1).map((v) => scoreOf(villagerMarks(v, i + 1)))).flat();
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    expect(mean).toBeGreaterThan(8);
    expect(mean).toBeLessThan(14);
    expect(villagerMarks('Aria', 3, 'food')).toMatch(/^[0-3]{20}$/);
  });

  it('writes down score and winnings once the quiz has ended', () => {
    const nights = quizNights([enter(ann), enter(ben), sheet(ann, 12), sheet(ben, 15), tx(kittyAddress(1), 1, 3.2, { quiz: 'prize', winner: ben }, ben)]);
    expect(quizRecord(nights, quizCloses(1) - 1)).toEqual([]);
    expect(quizRecord(nights, quizCloses(1))).toMatchObject([
      { key: ben, best: 15, wins: 1, winnings: 3.2, played: 1 }, { key: ann, best: 12, wins: 0, winnings: 0 },
    ]);
  });
});
