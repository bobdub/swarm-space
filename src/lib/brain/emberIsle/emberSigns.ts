/**
 * emberSigns — the signposts at the crossings of Ember's Brew. Which way each
 * arm points is worked out from the plan's own roads, so moving a road turns
 * the arms with it. How far it is comes from the books, in their own miles,
 * and never from the island, which is far smaller than the story. Where the
 * books give no distance the arm has only the name: never make one up.
 */
import { EMBER_PROPS, EMBER_TRACES, planMetres, traceLine, type PlanPoint } from './emberIslePlan';

/** Where each sign's way ends: the door or the thing itself. */
const ENDS = {
  'Potions of Ale': [990, 660], "Jill's House": [929, 752], 'Farmer Bill': [430, 762], "Sue's Hut": [695, 603], "Cane's Cottage": [95, 795], 'Poe & Rose': [197, 897],
  "Nate's Stand": [488, 626], "Frog's Bridge": [300, 634], "Toad's Bridge": [724, 420], 'The Lake': [775, 440], 'Well of Souls': [478, 412], "Ember's Throne": [945, 112], "Scarecrow's": [425, 382], 'The Stump': [692, 411],
} as const satisfies Record<string, PlanPoint>;
export type SignName = keyof typeof ENDS;

/**
 * What each post says, by its id in `EMBER_PROPS`: the place, and how far the
 * books say it is from there. *Embers Brew* unless it says otherwise.
 */
export const EMBER_SIGNS: Readonly<Record<string, readonly (readonly [name: SignName, far?: string])[]>> = {
  // From the farmer's, "He walked three miles / To be exact" to the tree whose branch fell, before the trail to Cane.
  'signpost-forest': [["Cane's Cottage"], ['Poe & Rose'], ['Farmer Bill', '3 miles'], ["Frog's Bridge"], ['Well of Souls']],
  // Nate's stand is by this post: "Down the street, two miles exact" to Sue, "about five miles" to the bar. The
  // children's own trail between their homes is "Just over three miles one way" (*Embers Adventures*).
  'signpost-farm': [['Farmer Bill'], ["Jill's House", 'just over 3 miles'], ["Frog's Bridge"], ["Sue's Hut", '2 miles'], ['Potions of Ale', '5 miles']],
  // "So onward, he went, / Three miles, to be exact" from Sue to the bar.
  'signpost-sue': [["Sue's Hut"], ["Nate's Stand", '2 miles'], ['Potions of Ale', '3 miles']],
  // "The trip back to town was lonely, / And quiet-60 miles, to be exact."
  'signpost-bar': [['Potions of Ale'], ["Jill's House"], ["Sue's Hut", '3 miles'], ["Nate's Stand", '5 miles'], ["Ember's Throne", '60 miles']],
  // "Passing pumpkins on your right at the field – / Three and half miles to reach 'Potions Of Ale'".
  'signpost-lake': [["Ember's Throne"], ['Potions of Ale', '3½ miles'], ["Toad's Bridge"]],
  // "A mile and half he ran through" the pumpkins to the scarecrow; past the lake and the toad "Ten miles, he walked /
  // To be exact" to the farmer; to the bar "Five miles they walked", then "Two miles more" (*Embers Adventures*).
  'signpost-stump': [['Well of Souls', '1½ miles'], ['Farmer Bill', '10 miles'], ['Potions of Ale', '7 miles']],
  'signpost-well': [['Well of Souls'], ["Scarecrow's"], ['The Stump', '1½ miles'], ['The Lake'], ["Frog's Bridge"]],
};

/** `far` is what the books say, if they do; `dir` is the way you set off, a unit step right and north. */
export interface SignArm { name: SignName; far?: string; dir: [number, number] }

/** Ways that end this near another are walked across to it (m). */
const JOIN_M = 25;
/** You are on your way this far along (m): what an arm points to. */
const AHEAD_M = 14;
/** Nobody goes round by road to what is this near across the grass (m), if the road is much longer. */
const ACROSS_M = 35;

interface Ways { at: [number, number][]; next: { to: number; m: number }[][] }
let ways: Ways | null = null;
/** The spots of all the roads and paths, a metre apart, and which are joined. */
export function roads(): Ways {
  if (ways) return ways;
  const out: Ways = { at: [], next: [] };
  const link = (a: number, b: number) => {
    const m = Math.hypot(out.at[a][0] - out.at[b][0], out.at[a][1] - out.at[b][1]);
    out.next[a].push({ to: b, m }); out.next[b].push({ to: a, m });
  };
  const lines = EMBER_TRACES.filter((t) => t.kind === 'road' || t.kind === 'path').map((t) => {
    const from = out.at.length;
    for (const p of traceLine(t, 1)) { out.at.push(p); out.next.push([]); if (out.at.length - 1 > from) link(out.at.length - 2, out.at.length - 1); }
    return { from, to: out.at.length - 1 };
  });
  // Each end of a way meets the nearest spot of every other way that is close by.
  for (const l of lines) for (const end of [l.from, l.to]) for (const o of lines) {
    if (o === l) continue;
    let best = -1, near = JOIN_M;
    for (let k = o.from; k <= o.to; k++) {
      const d = Math.hypot(out.at[k][0] - out.at[end][0], out.at[k][1] - out.at[end][1]);
      if (d < near) { near = d; best = k; }
    }
    if (best >= 0) link(end, best);
  }
  return ways = out;
}

/** How far every spot of the roads is from spot `end`, and which one to go to next; no further than it takes to reach `start`. */
export function roadsTo(end: number, start: number): { far: number[]; toward: number[] } {
  const { at, next } = roads();
  // From the end, so that following it leads there.
  const far = at.map(() => Infinity), toward = at.map((_, k) => k), open = new Set([end]);
  far[end] = 0;
  while (open.size) {
    let k = -1;
    for (const o of open) if (k < 0 || far[o] < far[k]) k = o;
    open.delete(k);
    if (k === start) break;
    for (const { to: o, m } of next[k]) if (far[k] + m < far[o]) { far[o] = far[k] + m; toward[o] = k; open.add(o); }
  }
  return { far, toward };
}

/** The walk from one spot to another by road: its length, and a point a little along it. */
export function emberWalk(from: PlanPoint, to: PlanPoint): { metres: number; ahead: [number, number] } {
  const { at } = roads(), [a, b] = [planMetres(from), planMetres(to)];
  const off = (p: readonly number[], k: number) => Math.hypot(at[k][0] - p[0], at[k][1] - p[1]);
  const nearest = (p: readonly number[]) => at.reduce((m, _, k) => (off(p, k) < off(p, m) ? k : m), 0);
  const [start, end] = [nearest(a), nearest(b)];
  const { far, toward } = roadsTo(end, start);
  let k = start, gone = 0;
  while (k !== end && gone < AHEAD_M) { gone += off(at[k], toward[k]); k = toward[k]; }
  const metres = off(a, start) + far[start] + off(b, end), across = Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (across < ACROSS_M && metres > across * 1.6) return { metres: across, ahead: [b[0], b[1]] };
  return { metres, ahead: k === end ? [b[0], b[1]] : at[k] };
}

/** The arms of one post, top to bottom. */
export function signArms(id: string): SignArm[] {
  const from = EMBER_PROPS.find((p) => p.id === id)!.at, [x, z] = planMetres(from);
  return EMBER_SIGNS[id].map(([name, far]) => {
    const { ahead } = emberWalk(from, ENDS[name]);
    const l = Math.hypot(ahead[0] - x, ahead[1] - z);
    return { name, far, dir: [(ahead[0] - x) / l, (ahead[1] - z) / l] };
  });
}
