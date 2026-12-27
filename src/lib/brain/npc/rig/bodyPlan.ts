/**
 * bodyPlan — the proportions and colours of a body, worked out from what the
 * creature is: its slots' chemistry and mass (`npcBody.ts`), its personality
 * and its age. Pure data, the same on every device for the same villager.
 *
 * Nothing here says "human" to the solver: a plan is a trunk, a head and a
 * list of limbs, each with its lengths, joint limits and place in the stride.
 * `gait.ts` and `pose.ts` read only these numbers, so another body plan walks
 * with the same code.
 *
 * Metres, feet at y = 0, facing +z. Seen from behind, the right side is −x
 * (a block's x runs against the tangent plane's `right`, see `blockFrame.ts`).
 */
import type { CompoundConstituent } from '@/lib/virtualHub/compoundCatalog';
import { hash01 } from '../npcIdentity';
import { isVillageBorn } from '../villageArrival';
import { NPC_LIFESPAN_YEARS, type Npc, type NpcSlotKind } from '../npcTypes';

export interface LimbPlan {
  kind: 'leg' | 'arm';
  /** +1 for the left (+x) side, −1 for the right. */
  side: 1 | -1;
  /** Hip or shoulder joint. */
  root: readonly [number, number, number];
  /** Lengths of the two long bones. */
  upper: number;
  lower: number;
  /** Radius at the root; it tapers to the end. */
  thick: number;
  /** Hand length, or foot length from heel to toe. */
  end: number;
  /** Height of the ankle over the sole (legs). */
  ankle: number;
  /** Furthest the knee or elbow folds (radians). */
  maxFold: number;
  /** Where in the stride this limb is, 0 to 1. An arm carries that of the leg across from it. */
  phase: number;
}

export type HairStyle = 'short' | 'bob' | 'long' | 'bun' | 'curly' | 'bald';

export interface BodyPlan {
  /** Changes when the drawn body does. */
  key: string;
  /** 0 newborn to 1 grown. */
  grown: number;
  /** Mass over that of a default body of the same size: slows and flattens the bob. */
  heft: number;
  hipY: number;
  waistY: number;
  neckY: number;
  headY: number;
  headR: number;
  shoulderHalf: number;
  hipHalf: number;
  girth: number;
  limbs: LimbPlan[];
  face: { eye: number; nose: number; ear: number; mouth: number; beard: boolean };
  hair: HairStyle;
  palette: { skin: string; hair: string; iris: string; tunic: string; trim: string; legs: string; sandal: string };
}

/** Brain-years at which a child is grown (it may then have children of its own, `socialStandards.ts`). */
export const GROWN_AT_YEARS = 6;
/** A newborn's height as a share of its grown height. */
const BIRTH_SIZE = 0.55;
/** Growing is redrawn in this many steps. */
const GROWTH_STEPS = 24;
/** Hair turns from here to the end of a lifespan (brain-years). */
const GREY_FROM_YEARS = NPC_LIFESPAN_YEARS * 0.65;
const GREY_STEPS = 6;

/** Slot masses and mineral shares of the default recipes, which draw a body of average build. */
const PLAIN = { head: 5, core: 14, arm: 3, leg: 4, bone: 3 / 17, keratin: 1 / 15 } as const;

const SKINS = ['#f3d3bd', '#e8b997', '#d59f78', '#b97c55', '#94603f', '#6f452e', '#553424'];
const HAIRS = ['#1d1714', '#3a261b', '#5e3b22', '#8a5a2f', '#b8843f', '#7a2f1c'];
const IRISES = ['#4a2f1c', '#6b4a24', '#3f6b4a', '#3e6a94', '#5d6b74'];
const LEGS = ['#4b4033', '#3d4552', '#5a4a3a', '#46523f'];
const TRIMS = ['#ead9b0', '#d8c9a3', '#c9b48a', '#f0e6cf'];

const pick = <T,>(list: readonly T[], u: number): T => list[Math.min(list.length - 1, Math.floor(u * list.length))];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Share of `symbols` among the atoms of a slot. */
function share(of: readonly CompoundConstituent[], symbols: readonly string[]): number {
  let all = 0;
  let some = 0;
  for (const { symbol, count } of of) {
    all += count;
    if (symbols.includes(symbol)) some += count;
  }
  return all > 0 ? some / all : 0;
}

/** Stable colour of a villager, the one it has in every render mode. */
export function colorFromId(id: string): string {
  let h = 5381 >>> 0;
  for (let i = 0; i < id.length; i++) h = (((h << 5) + h) ^ id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360}, 70%, 55%)`;
}

/** How grown a villager is. The founders came to the village as adults, whatever age this device counts. */
export function growth(npc: Pick<Npc, 'name' | 'ageYears'>): number {
  if (!isVillageBorn(npc.name)) return 1;
  const t = clamp(npc.ageYears / GROWN_AT_YEARS, 0, 1);
  return Math.round(t * GROWTH_STEPS) / GROWTH_STEPS;
}

function greyness(npc: Pick<Npc, 'ageYears'>): number {
  const t = clamp((npc.ageYears - GREY_FROM_YEARS) / (NPC_LIFESPAN_YEARS - GREY_FROM_YEARS), 0, 1);
  return Math.round(t * GREY_STEPS) / GREY_STEPS;
}

function mixHex(a: string, b: string, t: number): string {
  const at = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(at(a, i) + (at(b, i) - at(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Everything the drawn body depends on; equal keys mean the same drawing. */
export function planKey(npc: Pick<Npc, 'id' | 'name' | 'ageYears'>): string {
  return `${npc.id}:${growth(npc)}:${greyness(npc)}`;
}

/** Where a leg of `pair` is in the stride: sides take turns, and pairs follow one another down the body. */
export function legPhase(pair: number, pairs: number, side: 1 | -1): number {
  return ((side === 1 ? 0 : 0.5) + pair / (2 * pairs)) % 1;
}

export type PlanSource = Pick<Npc, 'id' | 'name' | 'sex' | 'seed' | 'ageYears' | 'body'>;

export function villagerPlan(npc: PlanSource): BodyPlan {
  const slot = (kind: NpcSlotKind) => npc.body.find((s) => s.kind === kind);
  const mass = (kind: NpcSlotKind, plain: number) => (slot(kind)?.mass ?? plain) / plain;
  const u = (what: string) => hash01(`${npc.name}:look:${what}`);

  const grown = growth(npc);
  const size = BIRTH_SIZE + (1 - BIRTH_SIZE) * grown;
  // More mineral in the leg makes a longer bone; more sulphur in the keratin, thicker hair and nails.
  const bone = share(slot('leg_l')?.constituents ?? [], ['Ca', 'P']) / PLAIN.bone || 1;
  const keratin = share(slot('arm_l')?.constituents ?? [], ['S']) / PLAIN.keratin || 1;

  const tall = size * (0.94 + 0.12 * u('height'));
  const legs = clamp(Math.sqrt(bone), 0.6, 1.6) * (0.9 + 0.1 * grown);
  const thigh = 0.2 * tall * legs;
  const shin = 0.205 * tall * legs;
  const ankle = 0.045 * tall;
  const hipY = thigh + shin + ankle;
  const girth = 0.1 * tall * Math.cbrt(mass('core', PLAIN.core)) * (0.92 + 0.16 * u('girth')) * (1.12 - 0.12 * grown);
  const shoulderHalf = tall * (0.128 + 0.008 * npc.seed.riskTolerance + (npc.sex === 'male' ? 0.008 : 0)) * (0.92 + 0.08 * grown);
  const hipHalf = 0.055 * tall;
  const waistY = hipY + 0.03 * tall;
  const shoulderY = hipY + 0.275 * tall;
  const neckY = shoulderY + 0.03 * tall;
  // Children have large heads for their size.
  const headR = 0.108 * tall * Math.cbrt(mass('head', PLAIN.head)) * (1.32 - 0.32 * grown);
  const limbThick = Math.sqrt(mass('arm_l', PLAIN.arm));

  const limbs: LimbPlan[] = [];
  for (const side of [1, -1] as const) {
    limbs.push({
      kind: 'leg', side, root: [side * hipHalf, hipY, 0], upper: thigh, lower: shin,
      thick: 0.047 * tall * Math.sqrt(mass(side === 1 ? 'leg_l' : 'leg_r', PLAIN.leg)),
      end: 0.125 * tall, ankle, maxFold: 2.5, phase: legPhase(0, 1, side),
    });
  }
  for (const side of [1, -1] as const) {
    limbs.push({
      kind: 'arm', side, root: [side * shoulderHalf, shoulderY, 0], upper: 0.142 * tall, lower: 0.132 * tall,
      thick: 0.031 * tall * limbThick, end: 0.072 * tall, ankle: 0, maxFold: 2.6,
      phase: legPhase(0, 1, side === 1 ? -1 : 1),
    });
  }

  const grey = greyness(npc);
  const old = grey > 0.5;
  const style = u('hair');
  const hair: HairStyle = npc.sex === 'male'
    ? (old && style < 0.5 ? 'bald' : style < 0.7 ? 'short' : 'curly')
    : (['bob', 'long', 'bun', 'curly'] as const)[Math.min(3, Math.floor(style * 4))];

  return {
    key: planKey(npc),
    grown,
    heft: (mass('core', PLAIN.core) * PLAIN.core + mass('head', PLAIN.head) * PLAIN.head) / (PLAIN.core + PLAIN.head),
    hipY, waistY, neckY, headY: neckY + headR * 0.98, headR, shoulderHalf, hipHalf, girth, limbs,
    face: {
      eye: headR * (0.2 + 0.03 * npc.seed.curiosity) * (1.18 - 0.18 * grown),
      nose: headR * (0.12 + 0.07 * u('nose')) * (0.7 + 0.3 * grown),
      ear: headR * (0.21 + 0.09 * u('ear')),
      mouth: headR * (0.27 + 0.1 * u('mouth') + 0.05 * npc.seed.relationalWarmth),
      beard: npc.sex === 'male' && grown === 1 && u('beard') < 0.5 * keratin,
    },
    hair,
    palette: {
      skin: pick(SKINS, u('skin')),
      hair: mixHex(pick(HAIRS, u('hair-colour')), '#d9d9d6', grey),
      iris: pick(IRISES, u('iris')),
      tunic: colorFromId(npc.id),
      trim: pick(TRIMS, u('trim')),
      legs: pick(LEGS, u('legs')),
      sandal: '#6b452a',
    },
  };
}
