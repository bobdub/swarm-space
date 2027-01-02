/**
 * Writing to the crew: what a message is about, and what each of them answers.
 *
 * The facts come from the ship as she is (`shipNews.ts`) and the voyage as it
 * stands (`shipStory.ts`); the manner is written here, one voice each. Nothing
 * is made up by a language model and nothing leaves the device.
 *
 * What the crew learn from a chat (`Known`):
 * - your own words. A message nobody understood is explained by what you ask
 *   next, and next time those words are understood;
 * - what each of them is asked most, which is what they tell you first;
 * - your name, what you like and what you ask them to remember.
 */
import type { Line } from '../crew';
import type { CrewId } from '../talk';
import type { Voyage } from '../voyage';
import { GAME_TOPICS, firstLine, type GameTopic } from './crewMindLines';
import { TASK_PAY } from './purse';
import type { ShipNews } from './shipNews';
import { CREW_SPOTS, type AboardCrewId } from './shipLayout';
import { goalOfDay, storySoFar } from './shipStory';

/** What a message can be about and what can be asked with a button. */
export const ASKS = [
  { id: 'where', ask: 'Where are we?' },
  { id: 'tasks', ask: 'What is left to do today?' },
  { id: 'story', ask: 'What is the story so far?' },
  { id: 'talk', ask: 'Tell me something' },
] as const;
const SUBJECTS = ['where', 'tasks', 'story', 'talk', 'supplies', 'time', 'pay', 'crew', 'self', 'you'] as const;
export type Subject = (typeof SUBJECTS)[number];

export interface ChatLine {
  /** You wrote it. */
  me?: true;
  /** Who says it, when it is not the one you are writing to. */
  by?: string;
  text: string;
  /** Wall clock, ms. */
  at: number;
  /** They did not understand. */
  unsure?: true;
  /** Shows where to find real people to talk to. */
  help?: true;
}

export interface Known {
  name: string | null;
  likes: { text: string; who: CrewId }[];
  notes: { text: string; who: CrewId }[];
  /** How often a word of yours went with a subject. */
  words: Record<string, Partial<Record<Subject, number>>>;
  /** What each of them has been asked. */
  asked: Partial<Record<CrewId, Partial<Record<Subject, number>>>>;
}
export const knowNothing = (): Known => ({ name: null, likes: [], notes: [], words: {}, asked: {} });

export type Lesson =
  | { kind: 'name'; name: string }
  | { kind: 'like' | 'note'; text: string; who: CrewId }
  | { kind: 'asked'; who: CrewId; subject: Subject }
  | { kind: 'words'; words: string[]; subject: Subject; weight: number }
  | { kind: 'forget' };

export const MAX_TEXT = 300;
const MAX_FACTS = 20;
const MAX_WORDS = 400;
const MAX_FACT_TEXT = 80;

export function learn(k: Known, l: Lesson): Known {
  switch (l.kind) {
    case 'forget': return knowNothing();
    case 'name': return { ...k, name: l.name };
    case 'like':
    case 'note': {
      const list = l.kind === 'like' ? 'likes' : 'notes';
      const rest = k[list].filter((f) => f.text.toLowerCase() !== l.text.toLowerCase());
      return { ...k, [list]: [...rest, { text: l.text, who: l.who }].slice(-MAX_FACTS) };
    }
    case 'asked': {
      const mine = k.asked[l.who] ?? {};
      return { ...k, asked: { ...k.asked, [l.who]: { ...mine, [l.subject]: (mine[l.subject] ?? 0) + 1 } } };
    }
    case 'words': {
      // A word is moved to the end each time it is used, so the oldest go first.
      const words = { ...k.words };
      for (const w of l.words) {
        const was = words[w] ?? {};
        delete words[w];
        words[w] = { ...was, [l.subject]: (was[l.subject] ?? 0) + l.weight };
      }
      return { ...k, words: Object.fromEntries(Object.entries(words).slice(-MAX_WORDS)) };
    }
  }
}

// ── What is it about? ───────────────────────────────────────────────

const PLAIN = new Set(('the and for are you your was were with that this what whats when where who how why can could would should will shall does did have has had not but '
  + 'please just now then there here from into about some any all our out get got let tell say said know think want need like its it’s i’m im me my we us they them he she him her').split(' '));
const wordsOf = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}']{2,20}/gu) ?? [])].filter((w) => !PLAIN.has(w) && !(w in Object.prototype));

/** In this order: the first that fits. */
const RULES: ReadonlyArray<[Subject, RegExp]> = [
  ['you', /\b(do|did|what|who).*\b(know|learned|learnt|remember)\b.*\bme\b|\bwho am i\b|\bmy name\b/],
  ['self', /\b(who|what) are you\b|\babout yourself\b|\byour (name|job)\b/],
  ['pay', /\b(credits?|earn(ed|ing)?|pay|paid|pays|rewards?)\b/],
  ['crew', /\bwho(’s|'s|s| is| else is)? (aboard|here|on board|flying|driving|the pilot|at the controls)\b|\b(crewmates?|pilot)\b/],
  ['where', /\bwhere\b|\b(location|position|lost|coordinates|how far|heading|destination|bearing|are we there)\b/],
  ['time', /\b(what time|the time|what day|which day|clock|how late|dawn|midday|midnight|tonight)\b/],
  ['story', /\b(story|plot|chapter|clues?|wallet|floorboard|paw prints|mystery|chest|brass key|what happened|happens next)\b/],
  ['tasks', /\b(tasks?|jobs?|chores?|goals?|to ?do|todo|left today|today|finished|routine|shower|breakfast|exercise)\b/],
  ['supplies', /\b(air|oxygen|power|heat|cold|food|stew|hungry|supplies|engines?)\b/],
  ['talk', /\b(joke|something|chat|bored|advice|cheer|story time|sad|tired)\b/],
];

const TOPIC_WORDS: Record<GameTopic, RegExp> = {
  wood: /\b(wood|trees?|timber)\b/, stone: /\b(stones?|rocks?)\b/, water: /\b(water|spring|bucket)\b/, forage: /\b(forag\w*|berries|fruit|honey)\b/,
  dig: /\b(dig\w*|dug|holes?|clay|gems?)\b/, fish: /\b(fish\w*|sharks?|rod)\b/, hens: /\b(hens?|chickens?|eggs?)\b/, cook: /\b(cook\w*|grill|recipes?)\b/,
  build: /\b(buil\w*|house|walls?)\b/, sail: /\b(sail\w*|boats?|rowing)\b/, stars: /\b(stars?|constellations?)\b/, ghost: /\b(ghosts?|died|dead)\b/, reborn: /\b(reborn|alive)\b/,
};

/** At least this much of what your words have meant before must agree. */
const SURE_WEIGHT = 2;
const SURE_SHARE = 0.6;

export function subjectOf(text: string, words: Known['words']): { subject: Subject; learned: boolean } | null {
  const plain = text.toLowerCase();
  for (const [subject, rule] of RULES) if (rule.test(plain)) return { subject, learned: false };
  const sum: Partial<Record<Subject, number>> = {};
  let total = 0;
  for (const w of wordsOf(text)) {
    for (const s of SUBJECTS) {
      const n = words[w]?.[s] ?? 0;
      sum[s] = (sum[s] ?? 0) + n;
      total += n;
    }
  }
  const best = SUBJECTS.reduce((a, b) => ((sum[b] ?? 0) > (sum[a] ?? 0) ? b : a));
  const n = sum[best] ?? 0;
  return n >= SURE_WEIGHT && n / total >= SURE_SHARE ? { subject: best, learned: true } : null;
}

/** Someone who writes this is not playing. Erring towards showing where help is. */
const DISTRESS = /\b(suicid\w*|kill(ing)? my ?self|end (it all|my life)|self[- ]?harm\w*|hurt(ing)? my ?self|cut(ting)? my ?self|(want|wish|going|ready) to die|wish i (was|were) dead|better off dead|don[’']?t want to (live|be alive|be here any ?more)|no reason to live|can[’']?t go on)\b/i;

// ── Who answers, and how ────────────────────────────────────────────

/** What each of them leads with, until you have shown what you ask them for. */
const FIRST_NEWS: Record<CrewId, Subject> = {
  otto: 'where', roger: 'where', mike: 'story', bob: 'tasks', robert: 'supplies', edworthy: 'tasks', dan: 'story', storyella: 'where', death: 'tasks',
};

type Voice = Record<'hello' | 'where' | 'tasks' | 'allDone' | 'story' | 'learned' | 'unsure' | 'thanks' | 'self', string>;
const VOICE: Record<CrewId, Voice> = {
  otto: {
    hello: 'Ahoy. Pull up a crate.', where: 'I’ve looked out of the window and at the chart. They nearly agree.', tasks: 'The board, then. I read it out loud. It helps the board.',
    allDone: 'Every task struck out. I’ve sailed with admirals who couldn’t say that.', story: 'From the log, in my own hand, which is why it slopes.',
    learned: 'Logged. In ink.', unsure: 'That one went over the rail. Ask me where we are, what’s left today, or how the story goes, and I’ll know it next time.',
    thanks: 'Steady as she goes.', self: 'Captain Otto. I set the course. The course mostly ignores me.',
  },
  roger: {
    hello: 'Channel open. This is Roger. I am also the channel.', where: 'Position requested. Position found.', tasks: 'Reading today’s tasks.',
    allDone: 'All tasks complete. Remaining tasks: none. I have checked twice for enjoyment.', story: 'Summary of the story, with the wallet still missing.',
    learned: 'Stored. I will not need telling twice. I rarely need telling once.', unsure: 'Message received. Meaning not received. Ask about our position, today’s tasks or the story, and I will file your words with it.',
    thanks: 'Gratitude logged.', self: 'I am Roger, the voice of The Raven. I remember your order.',
  },
  mike: {
    hello: 'Hey, dude. Good timing. I was about to do nothing.', where: 'Okay so I looked outside. There’s an outside.', tasks: 'Right, the list. Don’t look at the whole thing. Look at the first thing.',
    allDone: 'Dude. You did all of it. We can sit down now. We’re allowed.', story: 'So, my wallet. Here’s where we’re at.',
    learned: 'Cool. I’ll remember that. Unlike where I put my wallet.', unsure: 'You lost me, dude. Not hard to do. Is it where we are, today’s stuff, or the story? I’ll get it next time.',
    thanks: 'Any time. I’ve got loads of time.', self: 'I’m Mike. Dragon. I understand inertia.',
  },
  bob: {
    hello: 'You’re here. Is there food, or is it just you?', where: 'I looked out. Then I looked at you to see if you’d looked.', tasks: 'Do you have to do all that before you sit down?',
    allDone: 'You’ve done everything. So your lap’s free?', story: 'Everyone’s looking for a wallet. Has anyone looked under me?',
    learned: 'I’ll remember. I remember everything. Mostly doors.', unsure: 'I heard you. I just don’t know why you said it. Is it about where we are, what you’ve to do, or the wallet?',
    thanks: 'You can thank me with fish.', self: 'I’m Bob. I’m the cat. Were you not sure?',
  },
  robert: {
    hello: 'Ah, come in, mind the orb. It’s sulking.', where: 'I asked the orb. It showed me this cabin, so I used the window.', tasks: 'Today’s spell, in its several small parts.',
    allDone: 'The whole spell, cast start to finish. And nothing’s on fire. Remarkable.', story: 'The tale so far. I’ve left out the bits I caused.',
    learned: 'Noted, in the grimoire, under G.', unsure: 'That’s not a spell I know. Try where we are, today’s tasks or the story, and I’ll write yours down beside it.',
    thanks: 'My pleasure. Entirely accidental.', self: 'Robert the Wizard. I turn big jobs into little spells, and occasionally time backwards.',
  },
  edworthy: {
    hello: 'Good day to you. I was just sharpening a remark.', where: 'I have consulted the window, with some reluctance.', tasks: 'The day’s obligations, in order of distinction.',
    allDone: 'The list is struck out in its entirety. I am, briefly, without words.', story: 'The affair of the wallet, as it presently stands.',
    learned: 'I have entered it in your file. It is a handsome file.', unsure: 'I confess the meaning escapes me. Our position, your obligations or the story? I shall annotate your phrase accordingly.',
    thanks: 'Think nothing of it. I shall think of it often.', self: 'Lord Edworthy. Correspondence, lists and exceedingly important unfinished business.',
  },
  dan: {
    hello: 'Hello, you. The bees said someone was coming.', where: 'You and a window make a place. Here’s which one.', tasks: 'Little things, waiting to be a big thing.',
    allDone: 'All of them. Hear that? That’s what a finished day hums like.', story: 'Every story is two things that met. This one’s a wallet and a cat.',
    learned: 'I’ve planted that. It’ll come up when it’s wanted.', unsure: 'That’s a seed I haven’t met. Where we are, what’s to do, or the story? Then I’ll know its flower.',
    thanks: 'Pass it on to someone small.', self: 'I’m Dan, the lil bee shaman. I look for the third thing.',
  },
  storyella: {
    hello: 'She is pleased to see you.', where: 'She has been outside to look.', tasks: 'She has been counting on her wings.',
    allDone: 'She says it is all done. She did a loop.', story: 'She tells it better with the wings.',
    learned: 'She will keep that somewhere bright.', unsure: 'She did not follow. She can tell you where we are, what is left today, or the story, and will know your words next time.',
    thanks: 'She sparkled.', self: 'She is Storyella, the Fairy. Her wings say what she means.',
  },
  death: {
    hello: 'Hello. No scythe, see? Kettle’s on.', where: 'I do get about. Even so, I checked.', tasks: 'No hurry. I’m the last one who’d hurry you.',
    allDone: 'All done. Sit. Tea. That’s the whole plan.', story: 'I know how most stories go. Not this one. It’s nice.',
    learned: 'I’ll remember. I’m good at that.', unsure: 'Sorry, I missed that. Where we are, what’s left today, or the story? I’ll know it next time.',
    thanks: 'You’re very welcome.', self: 'Death. Off duty. I came for the tea.',
  },
};

const isAboard = (who: CrewId): who is AboardCrewId => CREW_SPOTS.some((s) => s.id === who);
const list = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const lower = (s: string) => s[0].toLowerCase() + s.slice(1);

export function tellWhere(n: ShipNews): string {
  return [`${n.place}.`, ...n.ways.map((w) => `${w}.`), n.course ? `Our course is set for ${n.course.replace(/^The /, 'the ')}.` : ''].filter(Boolean).join(' ');
}

export function tellTasks(n: ShipNews): { text: string; all: boolean } {
  if (!n.day) return { text: 'The tasks begin when someone takes her up, and there is a new goal every ship’s day.', all: false };
  const those = (s: string) => n.tasks.filter((t) => t.state === s);
  const done = those('done').length;
  if (done === n.tasks.length) return { text: `Day ${n.day}: all ${done} tasks are done. A new goal comes at midnight.`, all: true };
  const open = those('open').map((t) => `${lower(t.label)} (${t.where})`);
  const later = those('later').map((t) => `${lower(t.label)} (${lower(t.when)})`);
  const missed = those('missed').map((t) => lower(t.label));
  return {
    all: false,
    text: [
      `Day ${n.day}: ${done} of ${n.tasks.length} done.`,
      open.length ? `You can do now: ${list(open)}.` : '',
      later.length ? `Later: ${list(later)}.` : '',
      missed.length ? `Too late today: ${list(missed)}. There is a new goal at midnight.` : '',
      n.checkIn?.state === 'open' && n.others.length ? 'The morning check-in at the bridge clock is open too.' : '',
    ].filter(Boolean).join(' '),
  };
}

function tellSupplies(n: ShipNews): string {
  const low = n.supplies.filter((s) => s.low);
  return `${n.supplies.map((s) => `${s.name} ${s.left}%`).join(', ')}. ${n.food ? `${n.food} ${n.food === 1 ? 'meal' : 'meals'} between the ship, the pot and your bag.` : 'There is no food left.'}`
    + (low.length ? ` ${list(low.map((s) => s.name))} ${low.length > 1 ? 'need' : 'needs'} seeing to.` : '');
}

const tellCrew = (n: ShipNews): string =>
  `${n.others.length ? `${list(n.others)} ${n.others.length > 1 ? 'are' : 'is'} aboard with you` : 'Nobody else is aboard but us'}. ${n.pilot ? `${n.pilot === 'you' ? 'You have' : `${n.pilot} has`} the controls.` : 'Nobody is at the controls.'}`;

function tellYou(k: Known, who: CrewId, nameOf: (id: CrewId) => string): string {
  const heard = (f: { text: string; who: CrewId }) => (f.who === who ? f.text : `${f.text} (${nameOf(f.who)} told me)`);
  const facts = [
    k.name ? `You are ${k.name}.` : '',
    k.likes.length ? `You like ${list(k.likes.slice(-4).map(heard))}.` : '',
    k.notes.length ? `You asked us to remember: ${k.notes.slice(-4).map(heard).join('; ')}.` : '',
  ].filter(Boolean);
  return facts.length ? facts.join(' ') : 'Not much yet. Tell me your name, or something you like.';
}

export interface ChatContext {
  news: ShipNews;
  voyage: Voyage;
  known: Known;
  /** Said to them so far, oldest first. */
  before: readonly ChatLine[];
  /** A Shy Node: nobody learns anything. */
  shy: boolean;
  at: number;
  /** What they noticed in the game, or their next piece of talk. */
  talk: () => Line[];
  nameOf: (id: CrewId) => string;
}

export interface Reply {
  lines: ChatLine[];
  lessons: Lesson[];
  /** Something in the game you brought up with them. */
  topic: GameTopic | null;
}

/** Storyella says one thing; Roger puts it into words. */
const inVoice = (who: CrewId, at: number, texts: string[]): ChatLine[] =>
  who === 'storyella' ? [{ text: 'oooooooooo', at }, { by: 'Roger', text: texts.join(' '), at }] : [{ text: texts.join(' '), at }];

/** What they say about a subject. */
function tell(who: CrewId, subject: Subject, c: ChatContext): ChatLine[] {
  const v = VOICE[who];
  const say = (...texts: string[]) => inVoice(who, c.at, texts.filter(Boolean));
  switch (subject) {
    case 'where': return say(v.where, tellWhere(c.news));
    case 'tasks': {
      const t = tellTasks(c.news);
      return say(t.all ? v.allDone : v.tasks, t.text);
    }
    case 'story': {
      const s = storySoFar(c.voyage);
      return say(v.story, ...s.told, s.clues.length ? `Found so far: ${s.clues.join(' ')}` : '', s.next);
    }
    case 'supplies': return say(tellSupplies(c.news));
    case 'time': return say(`It is ${c.news.time} by the village sun.${c.news.day ? ` Day ${c.news.day} aboard.` : ''}`);
    case 'pay': return say(`Each task done on time pays ${TASK_PAY} Credits, once a day, while you are connected with a crewmate aboard. Talk is free.`);
    case 'crew': return say(tellCrew(c.news));
    case 'self': return say(v.self);
    case 'you': return say(tellYou(c.known, who, c.nameOf));
    case 'talk': {
      const liked = c.known.likes[c.known.likes.length - 1];
      const lines = c.talk().map((l): ChatLine => (c.nameOf(who).includes(l.speaker) || l.speaker.includes(c.nameOf(who)) ? { text: l.text, at: c.at } : { by: l.speaker, text: l.text, at: c.at }));
      return lines.length ? lines : say(liked ? `You like ${liked.text}. I was thinking about that.` : v.hello);
    }
  }
}

/** What you ask them for most, else what they are best placed to tell. */
export function newsFrom(who: CrewId, k: Known): Subject {
  const asked = k.asked[who] ?? {};
  const best = SUBJECTS.reduce((a, b) => ((asked[b] ?? 0) > (asked[a] ?? 0) ? b : a));
  return (asked[best] ?? 0) >= 2 ? best : FIRST_NEWS[who];
}

/** You open a chat with them: they say hello and tell you how things stand. */
export function greet(who: CrewId, c: ChatContext): ChatLine[] {
  const { name } = c.known;
  const hello = `${VOICE[who].hello}${name ? ` It’s ${name}, isn’t it.` : ''}`;
  const goal = c.news.day ? goalOfDay(c.news.day) : null;
  const first = goal && goal.who === who ? [`Today’s goal is mine to set. ${goal.says}`] : [];
  const news = tell(who, newsFrom(who, c.known), c);
  if (who === 'storyella') return [news[0], { ...news[1], text: `${hello} ${news[1]?.text ?? ''}`.trim() }];
  return [{ text: [hello, ...first].join(' '), at: c.at }, ...news];
}

const tidy = (s: string) => s.trim().replace(/[.!?\s]+$/, '').slice(0, MAX_FACT_TEXT);

export function reply(who: CrewId, text: string, c: ChatContext): Reply {
  const v = VOICE[who];
  const say = (...texts: string[]) => inVoice(who, c.at, texts);
  const done = (lines: ChatLine[], lessons: Lesson[] = [], topic: GameTopic | null = null): Reply => ({ lines, lessons: c.shy ? [] : lessons, topic: c.shy ? null : topic });
  if (DISTRESS.test(text)) {
    return done([{
      text: 'I’m made up, so I’m stopping the game for a moment. That sounds really heavy, and you deserve someone real with you for it. If you are in danger now, please call your local emergency number. If not, a helpline or someone you trust can listen today.',
      at: c.at, help: true,
    }]);
  }
  const shy = 'Your node is shy, so I won’t keep that.';

  const name = /^(?:hi,? |hello,? )?(?:my name is|my name’s|my name's|call me|i am called|i’m called|i'm called)\s+(.+)/i.exec(text.trim());
  if (name) {
    const called = tidy(name[1]).split(/[,.;]| and /)[0].slice(0, 24);
    if (called) return done(say(c.shy ? shy : `${called}. ${v.learned}`), [{ kind: 'name', name: called }]);
  }
  const like = /\bi (?:really |also |just )*(?:like|love|enjoy)\s+(?!to know|to ask|it\b|that\b|you\b)(.+)/i.exec(text);
  const note = /^(?:please )?remember (?:that |to )?(.+)/i.exec(text.trim());
  if (/^(?:please )?forget (?:me|everything|all|what (?:i|you))/i.test(text.trim())) {
    return done(say(c.shy ? shy : 'Done. All of us have forgotten what you told us.'), [{ kind: 'forget' }]);
  }
  const topic = GAME_TOPICS.find((t) => TOPIC_WORDS[t].test(text.toLowerCase())) ?? null;
  if (like || (note && !/\bme\b/i.test(note[1]))) {
    const fact = tidy((like ?? note)![1]);
    return done(say(c.shy ? shy : `${v.learned} ${like ? `You like ${fact}.` : `I’ll remember: ${fact}.`}`), [{ kind: like ? 'like' : 'note', text: fact, who }], topic);
  }

  if (who === 'dan' && /\b(book|fate|syncs?)\b/i.test(text)) {
    return done(say('book.fate? I carry it with me. Two things that met by chance make a page. Open it here, or come and find me in the galley.'));
  }

  const about = subjectOf(text, c.known.words);
  if (about) {
    const words = wordsOf(text);
    const lessons: Lesson[] = [{ kind: 'asked', who, subject: about.subject }];
    if (!about.learned && words.length) lessons.push({ kind: 'words', words, subject: about.subject, weight: 1 });
    // What you ask next explains what they did not understand.
    const last = c.before[c.before.length - 1];
    const puzzle = last?.unsure ? [...c.before].reverse().find((l) => l.me) : undefined;
    const meant = puzzle ? wordsOf(puzzle.text) : [];
    if (meant.length) lessons.push({ kind: 'words', words: meant, subject: about.subject, weight: 3 });
    return done(tell(who, about.subject, c), lessons, topic);
  }
  if (topic && isAboard(who)) return done([{ text: firstLine(who, topic).text, at: c.at }], [], topic);
  const plain = text.trim().toLowerCase();
  if (/^(hi|hiya|hey|hello|ahoy|kia ora|good (morning|evening|day|night)|yo)\b/.test(plain)) return done(say(v.hello));
  if (/\b(thanks|thank you|cheers|ta|bye|goodbye|see you|good job|nice)\b/.test(plain)) return done(say(v.thanks));
  const lines = say(v.unsure);
  lines[lines.length - 1].unsure = true;
  return done(lines);
}
