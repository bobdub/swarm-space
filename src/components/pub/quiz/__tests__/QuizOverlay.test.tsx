import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quizNights, type QuizNight } from '@/lib/pub/quiz/quizLedger';
import { quizCloses, quizOpens } from '@/lib/pub/quiz/quizTime';
import { localTime, worldTime } from '@/lib/pub/quiz/quizWords';

const m = vi.hoisted(() => ({
  now: 0, nights: new Map() as unknown, user: null as null | { id: string },
  enter: vi.fn(async () => 1), choose: vi.fn(async () => 2), handIn: vi.fn(async () => {}),
}));
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => m.now }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: m.user }) }));
vi.mock('@/lib/pub/quiz/useQuiz', () => ({ useQuiz: () => ({ nights: m.nights, names: { me: 'Dana', 'npc:Aria': 'Aria' }, ready: true, now: m.now }) }));
vi.mock('@/lib/pub/quiz/quizPlay', async (load) => ({
  ...await load<object>(), enterQuiz: m.enter, chooseTopic: m.choose, handIn: m.handIn, quizEntryProblem: () => null, topicProblem: () => null,
}));
const { default: QuizOverlay } = await import('../QuizOverlay');
const { LocalTimeButton } = await import('@/components/brain/LocalTimeButton');

const night = (over: Partial<QuizNight>): QuizNight => ({ week: 2, entrants: new Map(), kittyMicro: 0, given: 0, ...over });
const show = () => render(<QuizOverlay onClose={() => {}} />);
const wax = (name: RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  m.now = quizCloses(1) + 1000;
  m.user = { id: 'me' };
  m.nights = quizNights([]);
});
afterEach(cleanup);

describe('the quiz sheet', () => {
  it('takes the fee from the sheet itself', async () => {
    show();
    expect(screen.getByText(`No. 2, won at ${worldTime(quizCloses(2))}`)).toBeTruthy();
    await act(async () => { fireEvent.click(wax(/Enter for 2 SWARM/)); });
    expect(m.enter).toHaveBeenCalledOnce();
  });

  it('asks twenty questions, cheers a right answer, tells a missed one, and hands in', async () => {
    m.nights = new Map([[2, night({ entrants: new Map([['me', { key: 'me', marks: null, won: 0 }]]), kittyMicro: 2e6 })]]);
    show();
    const { QUESTIONS } = await import('@/lib/pub/quiz/questions');
    const all = Object.values(QUESTIONS).flat();
    for (let i = 0; i < 20; i++) {
      fireEvent.click(wax(i === 0 ? /first question/ : /Next question/));
      const q = all.find((x) => x.question === screen.getAllByRole('heading', { level: 3 })[0].textContent)!;
      fireEvent.click(screen.getByText(q.answers[i < 15 ? 0 : 1]));
      if (i < 19) expect(screen.getByText(new RegExp(`^${Math.min(i + 1, 15)} right out of ${i + 1}$`))).toBeTruthy();
    }
    expect(screen.getByText('15')).toBeTruthy();
    expect(m.handIn).toHaveBeenCalledWith(2);
  });

  it('a question nobody answers in time counts as missed', async () => {
    vi.useFakeTimers();
    m.nights = new Map([[2, night({ entrants: new Map([['me', { key: 'me', marks: null, won: 0 }]]) })]]);
    show();
    fireEvent.click(wax(/first question/));
    m.now += 21_000;
    await act(async () => { vi.advanceTimersByTime(300); });
    vi.useRealTimers();
    expect(screen.getByText('0 right out of 1')).toBeTruthy();
  });

  it('always has a practice round to start, which enters nothing and hands nothing in', async () => {
    m.now = quizOpens(1) - 1000;
    m.user = null;
    show();
    expect(screen.getByText(worldTime(quizOpens(1)))).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enter for/ })).toBeNull();
    fireEvent.click(wax(/Start a practice round/));
    for (let i = 0; i < 20; i++) {
      if (i) fireEvent.click(wax(/Next question/));
      expect(screen.getByText(new RegExp(`^Practice, question ${i + 1} of 20`))).toBeTruthy();
      fireEvent.click(screen.getByText('a.'));
    }
    expect(screen.queryByText(/Handing your sheet/)).toBeNull();
    fireEvent.click(wax(/Another practice round/));
    expect(screen.getByText(/^Practice, question 1 of 20/)).toBeTruthy();
    expect(m.enter).not.toHaveBeenCalled();
    expect(m.handIn).not.toHaveBeenCalled();
  });

  it('never practises a question the player is about to be asked', async () => {
    const { drawPaper, practicePaper } = await import('@/lib/pub/quiz/quizDraw');
    const real = drawPaper('me', 2, () => 'mintme');
    for (let i = 0; i < 50; i++) {
      const paper = practicePaper(real);
      expect(new Set(paper).size).toBe(20);
      expect(paper.filter((id) => real.includes(id))).toEqual([]);
    }
  });

  it('sells the next topic, and shows who chose it', async () => {
    const { unmount } = show();
    fireEvent.click(screen.getByRole('tab', { name: 'Next topic' }));
    fireEvent.click(screen.getByLabelText('MintMe'));
    await act(async () => { fireEvent.click(wax(/Choose it for 5 SWARM/)); });
    expect(m.choose).toHaveBeenCalledWith('mintme');
    unmount();
    m.nights = new Map([[3, night({ week: 3, topic: 'mintme', topicBy: 'me' })]]);
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Next topic' }));
    expect(screen.getByText(/Chosen by Dana/)).toBeTruthy();
  });

  it('keeps the record: names, scores, winnings and all the kitty ever earned', () => {
    m.nights = new Map([[1, night({
      week: 1, kittyMicro: 4e6, given: 0.8,
      entrants: new Map([['me', { key: 'me', marks: '0'.repeat(16) + '1111', won: 3.2 }], ['npc:Aria', { key: 'npc:Aria', villager: 'Aria', marks: '1'.repeat(20), won: 0 }]]),
    })]]);
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'The record' }));
    expect(screen.getByText("Bob's Kitty, all time").nextSibling?.textContent).toBe('4 SWARM');
    expect(screen.getByText('Given to the swarm').nextSibling?.textContent).toBe('0.8 SWARM');
    expect(screen.getByRole('row', { name: /Dana \(you\) 16 16 1 3.2$/ })).toBeTruthy();
    expect(screen.getByRole('row', { name: /Aria 0 0 0 0$/ })).toBeTruthy();
  });
});

describe('the button under the pub clock', () => {
  it('tells your own time beside the time in Swarm Space', () => {
    render(<LocalTimeButton />);
    fireEvent.click(wax(/Your local time/));
    expect(screen.getByText(localTime(m.now))).toBeTruthy();
    expect(screen.getByText(`In Swarm Space it is ${worldTime(m.now)}.`)).toBeTruthy();
    expect(screen.getByText(localTime(quizCloses(2)))).toBeTruthy();
  });
});
