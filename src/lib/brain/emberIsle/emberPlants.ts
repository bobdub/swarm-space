/**
 * emberPlants — the trees and flowers of the story as living ones. The owner
 * asked on 1 January 2027 that what lives on the continent follow the same
 * rules as everywhere else, so each is an ordinary piece of the wild land
 * (`nature/wildLand.ts`), a patch of its own at its spot on the plan: an axe
 * fells the tree for everyone and it is back an hour later, a bucket picks its
 * fruit or the flower, and that grows again. Only its look is the story's
 * (`meta.look`, drawn by `components/brain/nature/StoryPlant.tsx`).
 */
import type { Vec3 } from '../earth';
import type { WildKind, WildPatch } from '../nature/wildLand';
import { HEN_EVENT_TTL_MS, WILD_ANCHOR_PREFIX, listNatureEvents } from '@/lib/world/natureEventsStore';
import { EMBER_ISLE_NORTH, EMBER_PROPS, planNormal, type EmberPropKind } from './emberIslePlan';

/** The props that live, and what each is to a tool. */
export const EMBER_PLANT_KINDS: Partial<Record<EmberPropKind, WildKind>> = {
  bigTree: 'tree', fruitTree: 'tree', ropeTree: 'tree', flower: 'flower', blackFlower: 'flower',
};

/** The skeps' block, which the bees put there (`nature/wildHives.ts`). */
export const EMBER_HIVE_ID = 'ember-hive';
/** Were the skeps broken within the last hour? */
export const isEmberHiveDown = (now: number): boolean => listNatureEvents()
  .some((e) => e.kind === 'hive-down' && e.blockId === `hive:${EMBER_HIVE_ID}` && now >= e.at && now - e.at < HEN_EVENT_TTL_MS);

/** The id of a plant's piece, as `isWildTreeDown` takes it. */
export const emberPlantId = (propId: string): string => `ember-${propId}`;

let made: readonly WildPatch[] | null = null;
/** One patch each, numbered on from `first`, and after them the skeps' with nothing growing in it. */
export function emberPlantPatches(first: number): readonly WildPatch[] {
  return made ??= EMBER_PROPS.flatMap((p) => {
    const kind = EMBER_PLANT_KINDS[p.kind];
    return kind || p.kind === 'hive' ? [{ p, kind }] : [];
  }).sort((a, b) => Number(!a.kind) - Number(!b.kind)).map(({ p, kind }, i): WildPatch => {
    const normal = planNormal(p.at), id = emberPlantId(p.id);
    const d = EMBER_ISLE_NORTH.reduce((s, v, k) => s + v * normal[k], 0);
    const flat = EMBER_ISLE_NORTH.map((v, k) => v - d * normal[k]);
    const l = Math.hypot(...flat);
    const f = flat.map((v) => v / l) as Vec3;
    const right: Vec3 = [f[1] * normal[2] - f[2] * normal[1], f[2] * normal[0] - f[0] * normal[2], f[0] * normal[1] - f[1] * normal[0]];
    return {
      index: first + i, anchorId: `${WILD_ANCHOR_PREFIX}${id}`, normal, forward: f, right, character: 'meadow', blooms: [],
      pieces: !kind ? [] : [{ id, kind, x: 0, z: 0, planted: true, meta: { look: p.kind, turn: p.turn ?? 0, ...(kind === 'tree' && { stage: 'mature' }) } }],
    };
  });
}
