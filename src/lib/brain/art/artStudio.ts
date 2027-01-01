/**
 * artStudio — when Infinity learns to paint, when it paints, and what is kept.
 *
 *   • Off until the member turns it on. A shy node, a member who muted
 *     Infinity, or a guest gets nothing: no picture, no lesson, no turn.
 *   • It learns from a picture this member finished with Hang in the Main
 *     Brain, where everybody gets it anyway. A second switch (`learnAll`) adds
 *     whatever else they finish there: items, tools and rods. Cleared canvases,
 *     project drawings and other people's pictures are never looked at.
 *   • Taught a prompt (`teachPrompt`), or shown a drawing the member named
 *     themselves, it paints a remix of that when asked for it, never a copy.
 *   • A new picture waits here, seen by nobody else, until it is kept or
 *     thrown away. Kept, it becomes an ordinary Lab picture "Made by
 *     Infinity". No material is spent and no recipe is run.
 *   • Every 25th picture may teach Infinity itself, if it was kept and passes
 *     the gate (`artGate`).
 *
 * All of it is in this device's local storage, one entry for each account.
 * It never goes to a peer, and never near Infinity's language.
 */
import { getCurrentUser } from '@/lib/auth';
import { networkScoped } from '@/lib/blockchain/network';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { getShyMode } from '@/lib/p2p/shyMode';
import { onMemberChange } from '@/lib/account/accountValue';
import { loadHubPrefs, subscribeAccountHubPrefs } from '@/lib/virtualHub/avatars';
import { compositionToMolecule, isLabMaterialId, type LabMaterialId } from '@/lib/remix/labMaterials';
import { deriveMintedPrefab } from '@/lib/remix/labMint';
import { hydrateMintedPrefabs, listMintedPrefabs, mintPrefab, type MintedRecord } from '@/lib/remix/mintedPrefabsStore';
import { summarizePicture, type PictureSummary } from '@/lib/remix/pictureSummary';
import { readPicture, type LabPicture } from '@/lib/world/labPicture';
import { RECENT, judge, signatureOf } from './artGate';
import { paintPicture } from './artGenerator';
import { paintRemix } from './artRemix';
import { addDrawing, drawingsFor, isFilledIn, readTaught, samePrompt, wordsOf, type TaughtDrawing } from './artLessons';
import { emptyArtMemory, isLesson, learnFromPerson, learnFromSelf, lessonOf, styleOf, type ArtMemory } from './artMemory';

/** Every how many of its own pictures Infinity may learn from itself. */
export const SELF_TURN = 25;
/** How often it paints by itself while nobody asks. */
export const IDLE_MS = 2 * 60 * 60 * 1000;
/** Starts the id of every picture Infinity made. */
export const INFINITY_MINT = 'mint:infinity_';
export const MADE_BY = 'Made by Infinity';
export const MAX_TOPIC = 60;
const MAX_LOG = 300;
const MAX_LEARNED = 500;
const TRIES = 6;
/** Remixes too near a drawing are refused, so it gets more tries, each one bolder. */
const REMIX_TRIES = 12;
const KEY = 'infinity-art:v1';

/** One line of the evolution log. */
export interface ArtTurn {
  /** Infinity's own pictures so far. A lesson from a person does not count one. */
  turn: number;
  source: 'human' | 'self';
  at: number;
  /** Q-score of the field it was painted in; people's pictures have none here. */
  q: number | null;
  ink: number;
  colors: number;
  symmetry: number;
  materials: LabMaterialId[];
  outcome?: 'kept' | 'discarded';
  /** True when this picture went into what it knows. */
  learned?: boolean;
}

export interface WaitingPicture { turn: number; title: string; picture: LabPicture; at: number }

export interface ArtState {
  on: boolean;
  /** Learn from everything this member finishes in the Main Brain, not only pictures to hang. */
  learnAll: boolean;
  /** Drawings with their words, from "Teach now" and from names given in the Lab. */
  taught: TaughtDrawing[];
  turn: number;
  memory: ArtMemory;
  log: ArtTurn[];
  waiting: WaitingPicture | null;
  /** Looks of its last pictures, to tell a repeat. */
  recent: number[][];
  /** Pictures already learned from. */
  learned: string[];
}

export type Quiet = 'guest' | 'off' | 'shy' | 'muted';

const fresh = (): ArtState => ({
  on: false, learnAll: false, taught: [], turn: 0, memory: emptyArtMemory(), log: [], waiting: null, recent: [], learned: [],
});

// ── Storage ──────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
let cached: { key: string; raw: string | null; state: ArtState } | null = null;

function storageKey(): string | null {
  const user = getCurrentUser();
  return user && !isGuestUser(user) ? `${networkScoped(KEY)}:${user.id}` : null;
}

function parse(raw: string | null): ArtState {
  const state = fresh();
  if (!raw) return state;
  try {
    const r = JSON.parse(raw) as Partial<ArtState>;
    const mem = r.memory;
    if (mem && Number.isSafeInteger(mem.humans) && isLesson(mem.human)) {
      state.memory.humans = mem.humans;
      state.memory.human = mem.human;
    }
    if (mem && Array.isArray(mem.self)) state.memory.self = mem.self.filter(isLesson);
    state.on = r.on === true;
    state.learnAll = r.learnAll === true;
    state.taught = readTaught(r.taught);
    state.turn = Number.isSafeInteger(r.turn) ? r.turn! : 0;
    if (Array.isArray(r.log)) state.log = r.log.slice(-MAX_LOG);
    if (Array.isArray(r.recent)) state.recent = r.recent.filter(Array.isArray).slice(-RECENT);
    if (Array.isArray(r.learned)) state.learned = r.learned.slice(-MAX_LEARNED);
    if (r.waiting && readPicture(r.waiting.picture)) state.waiting = r.waiting;
  } catch { /* unreadable: start over */ }
  return state;
}

/** The state as it is stored now. The same object until something changes. */
export function getArtState(): ArtState {
  const key = storageKey();
  if (!key) return EMPTY;
  let raw: string | null = null;
  try { raw = localStorage.getItem(key); } catch { /* private mode */ }
  if (cached?.key !== key || cached.raw !== raw) cached = { key, raw, state: parse(raw) };
  return cached.state;
}
const EMPTY = fresh();

/** Change what is stored. False when it could not be: nothing has changed then. */
function save(patch: Partial<ArtState>): boolean {
  const key = storageKey();
  if (!key) return false;
  try {
    localStorage.setItem(key, JSON.stringify({ ...getArtState(), ...patch }));
  } catch (err) {
    console.warn('[artStudio] could not save', err);
    return false;
  }
  for (const fn of listeners) fn();
  return true;
}

export function subscribeArt(fn: () => void): () => void {
  listeners.add(fn);
  // Somebody else signed in, Infinity was muted, or another tab of this account wrote.
  const stops = [onMemberChange(fn), subscribeAccountHubPrefs(fn)];
  if (typeof window !== 'undefined') window.addEventListener('storage', fn);
  return () => {
    listeners.delete(fn);
    for (const stop of stops) stop();
    if (typeof window !== 'undefined') window.removeEventListener('storage', fn);
  };
}

// ── May it? ──────────────────────────────────────────────────────────────

/** Why Infinity neither paints nor learns right now, or null when it may. */
export function whyQuiet(): Quiet | null {
  if (!storageKey()) return 'guest';
  if (getShyMode()) return 'shy';
  // Only a member who turned it off: never having chosen is not muting it.
  if (loadHubPrefs().infinityChatMode === 'off') return 'muted';
  return getArtState().on ? null : 'off';
}

export function setArtOn(on: boolean): void { save({ on }); }
export function setLearnAll(learnAll: boolean): void { save({ learnAll }); }

/** Forget every lesson, its pictures in waiting and the log. Kept pictures stay where they hang. */
export function forgetArt(): void { save({ ...fresh(), on: getArtState().on, learnAll: getArtState().learnAll }); }

// ── Learning ─────────────────────────────────────────────────────────────

const symmetryOf = (s: PictureSummary) => Math.max(s.symmetryLR, s.symmetryTB);
const round = (v: number) => Math.round(v * 1e4) / 1e4;

function entry(s: PictureSummary, source: ArtTurn['source'], turn: number, q: number | null): ArtTurn {
  const materials = Object.entries(s.materials).filter(([, v]) => v > 0.05).sort((a, b) => b[1] - a[1])
    .map(([id]) => id).filter(isLabMaterialId).slice(0, 3);
  return {
    turn, source, at: Date.now(), q: q === null ? null : round(q),
    ink: round(s.ink), colors: round(s.colors), symmetry: round(symmetryOf(s)), materials,
  };
}

/** What a person's picture adds: to the style, and to the words it goes by if it has any. */
function lesson(state: ArtState, picture: LabPicture, name: string, named?: boolean): Partial<ArtState> {
  const summary = summarizePicture(picture);
  const prompt = cleanTopic(name);
  return {
    memory: learnFromPerson(state.memory, lessonOf(summary)),
    log: [...state.log, { ...entry(summary, 'human', state.turn, null), learned: true }].slice(-MAX_LOG),
    ...(wordsOf(prompt).length ? { taught: addDrawing(state.taught, { prompt, picture, at: Date.now(), ...(named ? { named } : {}) }) } : {}),
  };
}

/**
 * `maker` finished this picture in the Lab, for the Main Brain. Only the member signed in now teaches.
 * With a `name` of their own, Infinity learns what it is called too.
 */
export function learnFinishedPicture(id: string, maker: string, picture: LabPicture, name = ''): boolean {
  if (whyQuiet() || getCurrentUser()?.id !== maker || id.startsWith(INFINITY_MINT)) return false;
  const state = getArtState();
  const sound = readPicture(picture);
  if (!sound?.strokes.length || state.learned.includes(id)) return false;
  return save({
    ...lesson(state, sound, isFilledIn(name) ? '' : name, true),
    learned: [...state.learned, id].slice(-MAX_LEARNED),
  });
}

/** `maker` finished something else in the Lab for the Main Brain: an item, a tool or a rod. */
export function learnFinishedDrawing(id: string, maker: string, drawing: LabPicture, name = ''): boolean {
  return getArtState().learnAll && learnFinishedPicture(id, maker, drawing, name);
}

/** The member painted `prompt` for Infinity. False when it may not learn, or there is nothing to learn. */
export function teachPrompt(prompt: string, drawing: LabPicture): boolean {
  if (whyQuiet()) return false;
  const sound = readPicture(drawing);
  if (!wordsOf(cleanTopic(prompt)).length || !sound?.strokes.length) return false;
  return save(lesson(getArtState(), sound, prompt));
}

/** Forget the drawings for one prompt. What they added to the style stays. */
export function forgetPrompt(prompt: string): void {
  save({ taught: getArtState().taught.filter((t) => !samePrompt(t.prompt, prompt)) });
}

/** This member's earlier Main Brain pictures that Infinity has not seen. */
export function earlierPictures(records: MintedRecord[] = listMintedPrefabs()): MintedRecord[] {
  const me = getCurrentUser()?.id;
  const { learned } = getArtState();
  return records.filter((r) => r._origin === 'local' && r.actorId === me && !r.projectId
    && !r.id.startsWith(INFINITY_MINT) && !learned.includes(r.id) && !!readPicture(r.prefab.picture)?.strokes.length);
}

/** Only when the member asks for it. */
export function learnEarlierPictures(): number {
  // Oldest first, so the newest shape the style most.
  return earlierPictures().reverse().filter((r) => learnFinishedPicture(r.id, r.actorId, r.prefab.picture!, r.prefab.label)).length;
}

// ── Painting ─────────────────────────────────────────────────────────────

const cleanTopic = (topic: string) => topic.replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC);

/** Mark what became of one of its pictures. */
const settle = (log: ArtTurn[], turn: number, patch: Partial<ArtTurn>) =>
  log.map((t) => (t.source === 'self' && t.turn === turn ? { ...t, ...patch } : t));

/**
 * Paint a picture and put it in waiting, in place of the one that waited.
 * Null when Infinity is quiet, or when nothing it tried was worth showing.
 */
export function paintNext(topic = ''): WaitingPicture | null {
  if (whyQuiet()) return null;
  const state = getArtState();
  const about = cleanTopic(topic);
  const lessons = drawingsFor(state.taught, about).map((t) => t.picture);
  const style = styleOf(state.memory);
  const turn = state.turn + 1;
  for (let attempt = 0; attempt < (lessons.length ? REMIX_TRIES : TRIES); attempt++) {
    const seed = `${turn}.${attempt}`;
    const painting = lessons.length ? paintRemix(lessons, style, about, seed, 1 + attempt * 0.08) : paintPicture(style, about, seed);
    if (!painting) continue;
    const summary = summarizePicture(painting.picture);
    // A remix has passed its own test. It may be plain, and like the last one of the same thing.
    if (!lessons.length && judge(summary, state.recent) !== 'ok') continue;
    const waiting: WaitingPicture = {
      turn, title: about || `Painting ${turn}`, picture: painting.picture, at: Date.now(),
    };
    const log = state.waiting ? settle(state.log, state.waiting.turn, { outcome: 'discarded' }) : state.log;
    const saved = save({
      turn, waiting,
      log: [...log, entry(summary, 'self', turn, painting.q)].slice(-MAX_LOG),
      recent: [...state.recent, signatureOf(summary)].slice(-RECENT),
    });
    return saved ? waiting : null;
  }
  return null;
}

/** Paint by itself: nothing waits, and the last one is a while ago. */
export function paintWhenIdle(now = Date.now()): WaitingPicture | null {
  if (whyQuiet()) return null;
  const { waiting, log } = getArtState();
  const last = log.filter((t) => t.source === 'self').pop()?.at ?? 0;
  return waiting || now - last < IDLE_MS ? null : paintNext();
}

export function discardWaiting(): void {
  const { waiting, log } = getArtState();
  if (waiting) save({ waiting: null, log: settle(log, waiting.turn, { outcome: 'discarded' }) });
}

/** The member likes it: make it a Lab picture everybody can see, and on a 25th turn learn from it. */
export async function keepWaiting(): Promise<MintedRecord | null> {
  const user = getCurrentUser();
  const { waiting } = getArtState();
  if (!waiting || !user || whyQuiet()) return null;
  const summary = summarizePicture(waiting.picture);
  // What it is made of, worked out from its colours: for its weight and name only, nothing is spent.
  const made = Object.fromEntries(Object.entries(summary.materials).map(([id, v]) => [id, Math.round(v * 8)]));
  const label = `${waiting.title} · ${MADE_BY}`;
  const molecule = compositionToMolecule(made, label);
  if (!molecule) return null;
  // Taken out of waiting first, so a second press can't make it twice.
  const before = getArtState();
  if (!save({ waiting: null })) return null;
  const prefab = deriveMintedPrefab(molecule, { sizePreset: 'painting', picture: waiting.picture });
  prefab.id = `${INFINITY_MINT}${waiting.turn}_${user.id}_${waiting.at.toString(36)}`;
  let rec: MintedRecord;
  try {
    await hydrateMintedPrefabs();
    rec = await mintPrefab({ prefab, actorId: user.id });
  } catch (err) {
    if (getCurrentUser()?.id === user.id) save({ waiting: before.waiting });
    throw err;
  }
  if (getCurrentUser()?.id !== user.id) return rec;
  const state = getArtState();
  // As it was when Keep was pressed: its own look was the last then, and a newer one may follow by now.
  const others = before.recent.slice(0, -1);
  // Turned off, or told to forget, while it was being kept: then it teaches nothing.
  const teaches = waiting.turn % SELF_TURN === 0 && !whyQuiet()
    && state.log.some((t) => t.source === 'self' && t.turn === waiting.turn) && judge(summary, others) === 'ok';
  save({
    log: settle(state.log, waiting.turn, { outcome: 'kept', ...(teaches ? { learned: true } : {}) }),
    ...(teaches ? { memory: learnFromSelf(state.memory, lessonOf(summary)) } : {}),
  });
  return rec;
}
