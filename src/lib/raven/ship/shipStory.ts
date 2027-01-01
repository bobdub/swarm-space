/**
 * The day's goal and the story aboard. The goal is the ship's own work: every
 * task of the day, a new goal each midnight. Each task done lights a star in the
 * player's voyage, and a day with all of them done turns up the next clue.
 *
 * The voyage's rules, its story and its private save are the ones it always
 * had (`../voyage.ts`); this only tells them what was done aboard.
 */
import { chapterStates, progressText } from '../chapters';
import { COURSES, courseOffered } from '../crew';
import { catalogueQuest } from '../questCatalogue';
import { progress, silverTarget } from '../rewards';
import { chestLook } from '../rooms';
import { MAX_GOALS, gentleOn, hasBrassKey, isComplete, roomOpen, type Course, type Voyage, type VoyageAction } from '../voyage';
import type { AboardCrewId } from './shipLayout';

/** Who sets the goal, in turn, and what they say about it. */
const SETTERS: ReadonlyArray<{ who: AboardCrewId; name: string; says: string }> = [
  { who: 'otto', name: 'Captain Otto', says: 'Every task on the board before midnight. A small voyage, done properly.' },
  { who: 'roger', name: 'Roger', says: 'Complete all tasks. Partial completion will be logged as partial completion.' },
  { who: 'robert', name: 'Robert', says: 'Finish the lot. It is one big spell made of small ones.' },
  { who: 'mike', name: 'Mike', says: 'All of them, dude. One, then the next one. Then we look for my wallet.' },
  { who: 'edworthy', name: 'Lord Edworthy', says: 'I require a list with every item struck out. I shall supply the flourish.' },
  { who: 'dan', name: 'Dan', says: 'Do each little thing. By night they will have made one big thing.' },
  { who: 'bob', name: 'Bob', says: 'Do everything on the list. Then sit down, so I can sit on you.' },
];

/** The goal of ship's day `day` (from 1): the same work, set by someone else each day. */
export const goalOfDay = (day: number) => SETTERS[(((day - 1) % SETTERS.length) + SETTERS.length) % SETTERS.length];

/** Marks the stars that come from the ship's tasks in the voyage's own list. */
const MARK = 'Aboard: ';

export interface Found {
  /** The clue or bloom that day turned up. */
  clue: string | null;
  /** That one completed its chapter. */
  finale: string | null;
  /** Captain Otto wants a heading: news now, or still so at the end of the day's work. */
  offer: boolean;
}

/**
 * A ship's task is done: light its star. With `all` the day's work is finished
 * and the story moves on. `read` gives the voyage as it stands after a dispatch.
 */
export function recordTask(read: () => Voyage | null, dispatch: (a: VoyageAction) => void, label: string, all: boolean): Found {
  const before = read();
  const none: Found = { clue: null, finale: null, offer: false };
  if (!before) return none;
  // The ship's work is the same every day, so what earns a star never gets harder.
  if (!gentleOn(before)) dispatch({ type: 'keepGentle', on: true });
  // Two tabs at once can leave one behind.
  for (const g of before.goals) if (g.label?.startsWith(MARK)) dispatch({ type: 'remove', id: g.id });
  makeRoom(read, dispatch);
  dispatch({ type: 'add', label: MARK + label });
  const mine = read()?.goals.find((g) => g.label === MARK + label);
  if (mine) {
    dispatch({ type: 'finish', id: mine.id });
    dispatch({ type: 'remove', id: mine.id });
  }
  const found = all ? nextClue(read, dispatch) : none;
  const now = read();
  return { ...found, offer: !!now && courseOffered(now) && (all || !courseOffered(before)) };
}

/** A crewmate finished the day's work: the story moves on for you as well. Null while the voyage is still loading: nothing was recorded. */
export function recordCrewDay(read: () => Voyage | null, dispatch: (a: VoyageAction) => void): Found | null {
  const v = read();
  if (!v) return null;
  if (!gentleOn(v)) dispatch({ type: 'keepGentle', on: true });
  makeRoom(read, dispatch);
  const found = nextClue(read, dispatch);
  return { ...found, offer: courseOffered(read()!) };
}

/**
 * The voyage lists at most `MAX_GOALS`, and an old save may be full of goals that
 * are no longer shown. One the player never worded goes first; what it earned stays.
 */
function makeRoom(read: () => Voyage | null, dispatch: (a: VoyageAction) => void): void {
  const goals = read()?.goals ?? [];
  if (goals.length < MAX_GOALS) return;
  dispatch({ type: 'remove', id: (goals.find((g) => !g.label) ?? goals[goals.length - 1]).id });
}

function nextClue(read: () => Voyage | null, dispatch: (a: VoyageAction) => void): Found {
  const v = read()!;
  const open = chapterStates(v).filter((c) => c.open);
  const chapter = open.find((c) => !c.finale) ?? open.find((c) => c.offers.some((o) => !o.found));
  const quest = chapter?.offers.find((o) => !o.found && !isComplete(v, o.quest.id))?.quest;
  if (!chapter || !quest) return { clue: null, finale: null, offer: false };
  dispatch({ type: 'acceptQuest', id: quest.id });
  dispatch({ type: 'finish', id: quest.id });
  dispatch({ type: 'remove', id: quest.id });
  const after = chapterStates(read()!).find((c) => c.chapter === chapter.chapter);
  return {
    clue: catalogueQuest(quest.id)!.clue,
    finale: !chapter.finale && after?.finale ? chapter.chapter.finaleResult : null,
    offer: false,
  };
}

/** The end of the second voyage: a petal from Dan's garden lifts the star book's last page, once both chapters are done and the chest is open. */
const LAST_PAGE = 'Dan’s petal lifts the star book’s last page. Botty’s third note reads: “Wallet moved for safekeeping. Location: with a friend.” That’s the end of the second voyage.';
const lastPageTurned = (v: Voyage): boolean => !!v.chestOpen && chapterStates(v).some((c) => c.chapter.course === 'flower' && !!c.finale);

/** Something the player can decide for the story now. */
export interface Choice { label: string; does: VoyageAction[] }

const headFor = (course: Course, later: boolean): Choice => ({
  label: COURSES[course].label,
  // Her days are short: the story need not wait for tomorrow morning ashore.
  does: later ? [{ type: 'chooseLaterCourse', course }] : [{ type: 'chooseCourse', course }, { type: 'setOff' }],
});

export interface StorySoFar {
  /** Short sentences, oldest news first. */
  told: string[];
  /** Everything found so far. */
  clues: string[];
  /** What moves it on. */
  next: string;
  choices: Choice[];
}

export function storySoFar(v: Voyage): StorySoFar {
  if (!v.course) {
    if (courseOffered(v)) {
      return {
        told: ['Mike’s wallet is still missing.', 'Captain Otto is waiting for you to set a heading.'], clues: [],
        next: 'Follow Bob’s paw prints to the tavern, or ask Dan to plant his flower.',
        choices: [headFor('tavern', false), headFor('flower', false)],
      };
    }
    const left = Math.max(1, silverTarget(v) - progress(v).remainder);
    return {
      told: ['Mike’s wallet is missing, and the crew mean to find it.'], clues: [],
      next: `${left} more ${left === 1 ? 'task' : 'tasks'} aboard, and Captain Otto will ask you for a heading.`, choices: [],
    };
  }
  const chapters = chapterStates(v);
  const told: string[] = [];
  for (const c of chapters) {
    told.push(c.chapter.intro);
    if (c.finale) told.push(c.chapter.finaleResult);
    else if (c.found.length) told.push(progressText(c.chapter, c.found.length));
  }
  if (v.chestOpen) told.push(chestLook(v).text);
  if (lastPageTurned(v)) told.push(LAST_PAGE);
  const clues = chapters.flatMap((c) => c.found.map((q) => q.clue));
  const choices: Choice[] = [];
  if (chapters.some((c) => c.waiting)) choices.push({ label: 'Set off now', does: [{ type: 'setOff' }] });
  if (chapters[0].finale && !v.laterCourse) choices.push(headFor(v.course === 'tavern' ? 'flower' : 'tavern', true));
  if (hasBrassKey(v) && roomOpen(v) && !v.chestOpen) choices.push({ label: 'Open Botty’s chest with the brass key', does: [{ type: 'openChest' }] });
  const more = chapters.some((c) => c.offers.some((o) => !o.found));
  const next = choices.length ? 'There is a choice for you to make.'
    : more ? 'Finish every task in a day and the next clue turns up.'
    : `You have found everything the crew know of. The wallet is ${lastPageTurned(v) ? 'with a friend' : 'still missing'}.`;
  return { told, clues, next, choices };
}
