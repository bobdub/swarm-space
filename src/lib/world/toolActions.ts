import { toast } from 'sonner';
import { getBuilderBlockEngine, type BuilderBlock } from '@/lib/brain/builderBlockEngine';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { getToolAny, type ToolActionKind } from '@/lib/brain/toolCatalog';
import { applyImpact, emitCellCarved } from '@/lib/brain/sculpting';
import { getNatureSpec } from '@/lib/brain/nature/natureCatalog';
import { EARTH_RADIUS, getEarthPose, getEarthPoseTime, quatRotate, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import {
  HITS_TO_FELL,
  TOPPLE_MS,
  STUMP_FADE_MS,
  registerTreeHit,
  clearTreeChop,
  isTreeFelled,
} from '@/lib/world/treeChopStore';
import { spawnDrop } from '@/lib/world/worldDropsStore';
import { FRUIT_PER_TREE, isTreeGrown, pickFruit, fruitAt, isFruitPicked } from '@/lib/brain/nature/natureGrowth';
import { hiveBuildProgress } from '@/lib/brain/nature/hiveRehome';
import { HONEY_PER_DAY, canCollectHoney, collectHoney } from '@/lib/world/honeyStore';
import { recordNatureEvent } from '@/lib/world/natureEventsStore';
import {
  HITS_TO_BREAK,
  BREAK_MS,
  registerStoneHit,
  clearStoneMine,
  isStoneBroken,
} from '@/lib/world/stoneMineStore';
import { recordPlayerHarvest } from '@/lib/world/playerHarvest';
import { GHOST_WAY_BACK } from '@/lib/brain/life/lifeMetrics';
import { isGhost } from '@/lib/brain/life/lifeStore';
import { swingProgress, swingResisted, swingSuccess } from '@/lib/world/swingFeedback';
import { playerSwingEnergy } from '@/lib/world/swingEnergy';

import { recordLocalPlacement, removeLocalPlacement, type PlacementRecord } from '@/lib/world/worldPlacementsStore';
import { placePrefabAtHit } from '@/lib/world/placementController';
import { gridToWorldPoint } from '@/lib/world/landGrid';
import { tangentToCell } from '@/lib/world/landPlots';
import { canBuildAtWorldPoint, canDigAtNormal, worldPointToTangent } from '@/lib/world/landPermissions';
import { breakRoadBlock, isPavedRoad } from '@/lib/world/roads';
import { digYieldForShell } from '@/lib/world/digYield';
import { workGround } from '@/lib/world/terraformActions';
import { addSaltScoop } from '@/lib/world/saltScoops';
import type { ToolTarget } from '@/lib/world/toolTargets';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { facingForward } from '@/lib/brain/facing';
import { emitImpactFx, emitSwingFx, type ImpactMaterial } from '@/lib/world/swingFxBus';
import {
  carveCell,
  fillCell,
  getCarvedDepth,
  shellAtDepth,
  DIG_STEP_M,
  DIRT_TO_GRASS_OVER,
} from '@/lib/world/carvedCellsStore';
import { isRockShell } from '@/lib/world/digStrata';
import { getHarvested, restoreDraws, spendHarvestedDraws } from '@/lib/remix/harvestedInventory';
import { getToolTarget, setToolTarget } from '@/lib/world/toolTargetStore';
import { groundToolTargetAt, isWaterAt, nearestPitTarget, pitFloorTarget, projectToGround } from '@/lib/world/groundPick';
import { weatherCurvatureBoost } from '@/lib/world/weather';
import { isBeachAt } from '@/lib/brain/beach';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from '@/lib/brain/volcanoOrgan';
import { tryCatchNearbyHen, tryTakeNestEgg } from '@/lib/world/henHunting';
import {
  cutEvolved, evolvedInReach, findEvolved, pickEvolved, scatterEvolved, takeEvolved, type EvolvedBody, type EvolvedWork,
} from '@/lib/world/evolvedHarvest';
import { isByEmberIsle } from '@/lib/brain/emberIsle/emberIsleSite';
import { CROP_YIELD, cropInReach, pickCrop } from '@/lib/brain/emberIsle/cropGrowth';
import { discoverEvolved } from '@/lib/world/speciesDiscovery';
import { speciesLabel } from '@/lib/world/speciesNamesStore';


export type ToolVerb = 'chop' | 'whittle' | 'dig' | 'mine' | 'gather' | 'sharpen' | 'none';

function verbFor(toolPrefabId: string): ToolVerb {
  if (toolPrefabId.startsWith('tool_axe')) return 'chop';
  if (toolPrefabId.startsWith('tool_knife')) return 'whittle';
  if (toolPrefabId.startsWith('tool_shovel')) return 'dig';
  if (toolPrefabId.startsWith('tool_pick')) return 'mine';
  if (toolPrefabId.startsWith('tool_bucket')) return 'gather';
  if (toolPrefabId.startsWith('consumable_salt')) return 'sharpen';
  // Lab-forged tools carry their purpose in their spec (Cut, Pick, Dig,
  // Gather), so the swing runs the matching interaction.
  const kind = getToolAny(toolPrefabId)?.actionKind;
  if (kind && kind !== 'claim' && kind !== 'fish') return FORGED_VERB[kind];
  return 'none';
}

const FORGED_VERB: Record<Exclude<ToolActionKind, 'claim' | 'fish'>, ToolVerb> = {
  chop: 'chop',
  mine: 'mine',
  dig: 'dig',
  gather: 'gather',
  whittle: 'whittle',
};

/** The in-world verb a held tool performs. Exposed for tests. */
export function toolVerbFor(toolPrefabId: string): ToolVerb {
  return verbFor(toolPrefabId);
}

/** Nature kinds made of rock. Only a pick can break them. */
export const ROCK_KINDS: ReadonlySet<string> = new Set(['stone', 'mountain', 'volcano']);

/**
 * Rock is pick work. Returns null when the tool may strike `natureKind`,
 * otherwise the line to show the player. An axe edge only bounces off
 * stone, so the Stone Axe (and every other non-pick) is refused here,
 * before any swing energy is spent.
 */
export function rockToolRefusal(toolPrefabId: string, natureKind: string, toolLabel: string): string | null {
  if (!ROCK_KINDS.has(natureKind)) return null;
  if (verbFor(toolPrefabId) === 'mine') return null;
  return `${toolLabel} can't break stone. Use a Stone Pick.`;
}

function unitFrom(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

function labelForKind(kind: string): string {
  return kind.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

export function bondTermForKind(kind: string): number {
  if (/tree|wood|trunk|log|root/.test(kind)) return 0.42;
  if (/stone|rock|mountain|foundation/.test(kind)) return 0.88;
  if (/grass|flower|fish|water/.test(kind)) return 0.18;
  return 0.55;
}

/** Which particle burst a struck thing produces. */
function materialForKind(kind: string): ImpactMaterial {
  if (/tree|wood|trunk|log|root|plank|door/.test(kind)) return 'wood';
  if (/stone|rock|mountain|foundation|brick|wall/.test(kind)) return 'stone';
  if (/flower|grass|leaf|hive|bee/.test(kind)) return 'flora';
  if (/water|fish|pond|ocean/.test(kind)) return 'water';
  if (/lava|magma/.test(kind)) return 'lava';
  return 'soil';
}

function materialForShell(shellId: string): ImpactMaterial {
  if (shellId.startsWith('lava')) return 'lava';
  if (/aquifer/.test(shellId)) return 'water';
  if (/grass/.test(shellId)) return 'flora';
  if (/bedrock|obsidian|diamond|gold|platinum|mineral|coal/.test(shellId)) return 'stone';
  return 'soil';
}

/** The beach band between sea and land, where the sand is salty. */
function isBeachSand(point: Vec3): boolean {
  // The same sand band the Earth draws and the mini map paints (beach.ts).
  return isBeachAt(worldPosToLocalNormal(point, getEarthPose()), getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID));
}

/** How far (m) a picked ground or water spot may be from the player and still count. */
export const GROUND_TARGET_REACH_M = 6;

/** True when the player has walked away from a picked ground or water spot. */
function isStaleGroundTarget(point: Vec3, selfId?: string): boolean {
  if (!selfId) return false;
  const body = getBrainPhysics().getBody(selfId);
  if (!body) return false;
  const d = Math.hypot(point[0] - body.pos[0], point[1] - body.pos[1], point[2] - body.pos[2]);
  return Number.isFinite(d) && d > GROUND_TARGET_REACH_M;
}

const DRY_BUCKET = "No water within reach. Walk down to the water's edge and scoop there.";

/** What a swing at water that gathered nothing tells the player. */
function surfaceMissMessage(verb: ToolVerb, label: string, dry: boolean): string {
  if (dry && verb === 'gather') return DRY_BUCKET;
  if (dry && verb !== 'dig') return `There is nothing here for the ${label}. This is dry sand.`;
  if (verb === 'gather') return 'No gatherable water at this impact point.';
  if (verb === 'dig') return 'Nothing to dig here. Dig the beach sand for salt.';
  return `${label} can't gather water. Use a bucket.`;
}

/** Scoop a shovelful of beach sand at `point`: +1 Salt. */
function scoopBeachSalt(toolPrefabId: string, point: Vec3): boolean {
  const prefab = getPrefab(toolPrefabId);
  if (!prefab) return false;
  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, prefab.color, prefab.mass);
  emitTargetImpact(point, up, prefab.color, probe.intensity, 'collect', true, 'soil');
  addSaltScoop(worldPosToLocalNormal(point, getEarthPose()));
  recordPlayerHarvest('salt', 1);
  swingSuccess(toolPrefabId, prefab.label, 'Scooped beach sand · +1 Salt.');
  return true;
}

export { digYieldForShell };

const DIG_YIELD_LABEL = { dirt: 'Dirt', clay: 'Clay', gold: 'Gold' } as const;

/** Gold takes the Prospector's Pick: refuse every other tool at the vein. */
export function goldToolRefusal(toolPrefabId: string, shellId: string, toolLabel: string): string | null {
  if (digYieldForShell(shellId) !== 'gold') return null;
  if (getToolAny(toolPrefabId)?.oreVeins) return null;
  return `${toolLabel} can't work the Gold Vein. Use a Prospector's Pick.`;
}

function isSurfaceGatherable(point: Vec3): boolean {
  return isWaterAt(worldPosToLocalNormal(point, getEarthPose()));
}

function resolveSwingProbe(point: Vec3, up: Vec3, color: string, toolMass: number) {
  const probe = getBrainPhysics().sampleSwingAt(point, Math.max(0.02, toolMass * 0.05));
  emitSwingFx({
    variant: 'swing',
    point,
    up,
    color,
    radius: Math.max(1.1, Math.cbrt(toolMass) * 1.8),
    intensity: probe.intensity,
  });
  return probe;
}

function emitTargetImpact(
  point: Vec3,
  up: Vec3,
  color: string,
  intensity: number,
  label: string,
  success: boolean,
  material: ImpactMaterial = 'air',
) {
  emitImpactFx({
    point,
    up,
    color,
    radius: Math.max(0.75, 0.7 + intensity * 3.2),
    intensity,
    label,
    success,
    material,
  });
}


function pointInFrontOfSelf(selfId: string | undefined, reach: number): { point: Vec3; up: Vec3 } | null {
  if (!selfId) return null;
  const physics = getBrainPhysics();
  const body = physics.getBody(selfId);
  const intent = physics.getIntent(selfId);
  const forward = facingForward(intent);
  if (!body || !forward) return null;
  const up = intent?.basis?.up ?? unitFrom(body.pos);
  return {
    point: [
      body.pos[0] + forward[0] * reach,
      body.pos[1] + forward[1] * reach,
      body.pos[2] + forward[2] * reach,
    ],
    up,
  };
}

/** The ground just in front of the player, when it is ground a hole could go in. */
function groundAhead(selfId?: string): Extract<ToolTarget, { kind: 'shell' }> | null {
  const spot = pointInFrontOfSelf(selfId, 1.25);
  if (!spot || !selfId) return null;
  const target = groundToolTargetAt(projectToGround(spot.point));
  if (target.kind !== 'shell') return null;
  // Falling, or facing over a ledge: the ground below can be far away.
  if (isStaleGroundTarget(target.point, selfId)) return null;
  return target;
}

/**
 * The diggable ground just in front of the player, for a tool swung with no
 * target: a pick or shovel, or a bucket on ground not yet broken. Null on
 * water, for other verbs, or off the player's own land.
 */
export function groundInFrontTarget(toolPrefabId: string, selfId?: string): ToolTarget | null {
  const verb = verbFor(toolPrefabId);
  if (verb !== 'dig' && verb !== 'mine' && verb !== 'gather') return null;
  const target = groundAhead(selfId);
  if (!target || (verb === 'gather' && target.depth > 0)) return null;
  return canDigAtNormal(target.localNormal, selfId).ok ? target : null;
}

/**
 * An axe or a pick on a paved block, picked or just ahead: a few swings break
 * the paving. Anyone may, and the ground stays public (`roads.ts`). False when
 * there is no road there.
 */
async function strikeRoad(toolPrefabId: string, picked: Vec3 | undefined, selfId?: string): Promise<boolean> {
  const verb = verbFor(toolPrefabId);
  const prefab = getPrefab(toolPrefabId);
  if (!prefab || !selfId || (verb !== 'chop' && verb !== 'mine')) return false;
  const at = picked ?? pointInFrontOfSelf(selfId, 1.25)?.point;
  const t = at ? worldPointToTangent(at) : null;
  if (!t) return false;
  const { cx, cz } = tangentToCell(t.tx, t.tz);
  if (!isPavedRoad(cx, cz)) return false;
  // The road's own ground, on whichever world: falling or up on a deck, it can be out of reach.
  const point = gridToWorldPoint(t.tx, t.tz, 0.05, getEarthPose());
  if (isStaleGroundTarget(point, selfId)) return false;

  const id = `road:${cx}:${cz}`;
  // The last swing is still being written down.
  if (isStoneBroken(id)) return true;
  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, prefab.color, prefab.mass);
  emitTargetImpact(point, up, prefab.color, probe.intensity, 'break', true, 'stone');
  const left = HITS_TO_BREAK - registerStoneHit(id).hits;
  if (left > 0) {
    swingProgress(toolPrefabId, prefab.label, `The road cracks. ${left} more ${left === 1 ? 'swing' : 'swings'}.`);
    return true;
  }
  try {
    const broken = await breakRoadBlock({ cx, cz, actorId: selfId });
    if ('reason' in broken) toast.error(broken.reason);
    else swingSuccess(toolPrefabId, prefab.label, 'The road breaks up. This is still public land, and anyone can lay a road here.');
  } finally {
    clearStoneMine(id);
  }
  return true;
}

/** The floor under a player who is down a hole, for the tools that work it. */
function pitUnderfoot(toolPrefabId: string, selfId?: string): Extract<ToolTarget, { kind: 'shell' }> | null {
  const verb = verbFor(toolPrefabId);
  if (!selfId || (verb !== 'dig' && verb !== 'mine')) return null;
  const key = getBrainPhysics().pitOf(selfId);
  return key ? pitFloorTarget(key) : null;
}

/** One message however often a swing off the player's land repeats it. */
function refuseDig(reason?: string): void {
  toast.error(reason ?? 'You cannot dig here.', { id: 'dig-land' });
}

/**
 * Which tools work a hole at each stage: a shovel or bucket breaks new
 * ground, a shovel deepens the hole, and from the bedrock down it takes a pick.
 * No tool cuts the diamond under the gold.
 * Null when this tool may; else what to tell the player.
 */
export function digStageRefusal(toolPrefabId: string, depth: number, shellId: string): string | null {
  const verb = verbFor(toolPrefabId);
  if (shellId === 'diamond_upper') return 'This is solid diamond. Nothing digs through it, so the hole ends here.';
  if (isRockShell(shellId)) return verb === 'mine' ? null : 'You have hit rock. Use a pick from here down.';
  if (depth > 0) return verb === 'dig' ? null : 'This hole needs a shovel now.';
  return verb === 'dig' || verb === 'gather' ? null : 'Break new ground with a shovel or a bucket.';
}

/** Turns from the way the player faces, nearest first, that a bucket looks for water in. */
const WATER_LOOK_TURNS = [0, 1, -1, 2, -2, 3, -3, 4].map((k) => (k * Math.PI) / 4);

/**
 * The nearest real water a bucket can reach from where the player stands,
 * straight ahead before to the side. Null when it is all too far away.
 */
export function waterInReach(selfId?: string): ToolTarget | null {
  const self = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  if (!self) return null;
  const pose = getEarthPose();
  const up = unitFrom([self.pos[0] - pose.center[0], self.pos[1] - pose.center[1], self.pos[2] - pose.center[2]]);
  // Any level direction will do when the player's facing is not known.
  const facing = facingForward(getBrainPhysics().getIntent(selfId!)) ?? (Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  const lift = facing[0] * up[0] + facing[1] * up[1] + facing[2] * up[2];
  const ahead = unitFrom([facing[0] - lift * up[0], facing[1] - lift * up[1], facing[2] - lift * up[2]]);
  const side: Vec3 = [
    ahead[1] * up[2] - ahead[2] * up[1],
    ahead[2] * up[0] - ahead[0] * up[2],
    ahead[0] * up[1] - ahead[1] * up[0],
  ];
  for (let reach = 1; reach < GROUND_TARGET_REACH_M; reach += 1) {
    for (const turn of WATER_LOOK_TURNS) {
      const c = Math.cos(turn) * reach;
      const s = Math.sin(turn) * reach;
      const point = projectToGround([
        self.pos[0] + ahead[0] * c + side[0] * s,
        self.pos[1] + ahead[1] * c + side[1] * s,
        self.pos[2] + ahead[2] * c + side[2] * s,
      ], pose);
      // From a high deck, or in flight, the water below can be far away.
      if (isSurfaceGatherable(point) && !isStaleGroundTarget(point, selfId)) return groundToolTargetAt(point, pose);
    }
  }
  return null;
}

/**
 * Land gate for a swing. Sculpting, digging and striking placed blocks
 * are all world mutations, so they honour the same plot ownership rule
 * as placement.
 */
function landBlocks(point: Vec3, selfId?: string): boolean {
  if (!selfId) return false;
  const perm = canBuildAtWorldPoint(point, selfId);
  if (perm.ok) return false;
  toast.error(perm.reason ?? 'You cannot alter this land.');
  return true;
}

async function applyImpactToBlock(params: {
  toolPrefabId: string;
  blockId: string;
  blockKind: string;
  label: string;
  point: Vec3;
  selfId?: string;
}): Promise<boolean> {
  const { toolPrefabId, blockId, blockKind, label, point, selfId } = params;
  const toolPrefab = getPrefab(toolPrefabId);
  const tool = getToolAny(toolPrefabId);
  const block = getBuilderBlockEngine().getBlock(blockId);
  if (!toolPrefab || !block) return false;
  if (landBlocks(point, selfId)) return false;

  if (!tool) {
    toast.message(toolPrefab.label, { description: 'This tool does not yet resolve through sculpting.' });
    return false;
  }

  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, toolPrefab.color, tool.mass);
  const swing = applyImpact({
    tool,
    swingEnergy: playerSwingEnergy(tool.mass, probe.intensity),
    curvatureLoad: probe.curvatureLoad,
    target: {
      kind: 'block',
      block,
      bondTerm: bondTermForKind(blockKind),
    },
    actorId: selfId,
  });

  emitTargetImpact(
    point,
    up,
    toolPrefab.color,
    probe.intensity,
    swing.cut ? 'cut' : 'resist',
    swing.cut,
    materialForKind(blockKind),
  );


  if (!swing.cut) {
    swingResisted(toolPrefabId, toolPrefab.label, label);
    return true;
  }

  const durability = typeof block.meta.durability === 'number' ? (block.meta.durability as number) : 1;
  const next = Math.max(0, durability - Math.min(1, swing.effectiveCut * 0.35));
  if (next <= 0) {
    getBuilderBlockEngine().removeBlock(block.bodyId);
    swingSuccess(toolPrefabId, toolPrefab.label, `${label} yielded.`);
  } else {
    getBuilderBlockEngine().upgradeBlock(block.bodyId, { meta: { ...block.meta, durability: next } });
    swingProgress(toolPrefabId, toolPrefab.label, `${label} ${(next * 100).toFixed(0)}% intact.`);
  }
  return true;
}

export async function applyToolToPlacement(toolPrefabId: string, target: PlacementRecord, selfId?: string): Promise<boolean> {
  const prefab = getPrefab(target.prefabId);
  if (!prefab) return false;
  if (toolPrefabId.startsWith('consumable_salt')) {
    toast.message('Salt Rock', { description: 'Sharpening held/world tools is the next pass.' });
    return false;
  }
  const hit = target.hitPoint;
  return applyImpactToBlock({
    toolPrefabId,
    blockId: target.placementId,
    blockKind: target.prefabId,
    label: prefab.label,
    point: hit,
    selfId,
  });
}

/** What one bucket/hand gather of a nature block adds to the Gathered tally. */
export const GATHER_YIELD: Record<string, 'water' | 'fibre'> = {
  water: 'water',
  flower: 'fibre',
  grass: 'fibre',
};

const GATHER_LABEL: Record<'water' | 'fibre', string> = {
  water: 'Water',
  fibre: 'Fibre',
};

/** Is there fruit or honey to take? Other gatherables are always ready. */
function gatherReady(block: { kind: string; bodyId: string; id: string; meta: Record<string, unknown> }): boolean {
  const now = Date.now();
  if (block.kind === 'tree') {
    const f = fruitAt(block.bodyId, now);
    return f.ripe && !isFruitPicked(block.bodyId, f.crop);
  }
  if (block.kind === 'hive') {
    return hiveBuildProgress(block.meta?.builtAt, now) >= 1 && canCollectHoney(block.id);
  }
  return true;
}

function clearTargetIfBlock(blockId: string): void {
  const cur = getToolTarget();
  if (cur && cur.kind === 'nature' && cur.blockId === blockId) setToolTarget(null);
}

/** Reach (m, surface distance from the avatar) per nature kind a verb can work. */
const AUTO_REACH: Record<ToolVerb, Record<string, number>> = {
  chop: { tree: 4.2 },
  mine: { stone: 3.4, mountain: 14, volcano: 18 },
  // Trees (for fruit) and the hive (for honey) are only offered when there
  // is something to take — see `gatherReady`.
  gather: { flower: 2.8, grass: 2.8, water: 3.2, tree: 4.2, hive: 3.6 },
  whittle: {},
  dig: {},
  sharpen: {},
  none: {},
};

/**
 * Proximity target: when the player swings without having tapped a
 * target, pick the nearest workable nature block in front of / around
 * them. This is what makes "walk up to a tree and swing" work.
 */
export function resolveNearbyTarget(toolPrefabId: string, selfId?: string): ToolTarget | null {
  if (!selfId) return null;
  const reachTable = AUTO_REACH[verbFor(toolPrefabId)];
  if (!reachTable || Object.keys(reachTable).length === 0) return null;
  const physics = getBrainPhysics();
  const self = physics.getBody(selfId);
  if (!self) return null;
  const forward = facingForward(physics.getIntent(selfId));
  let best: { block: ReturnType<ReturnType<typeof getBuilderBlockEngine>['listBlocks']>[number]; score: number } | null = null;
  for (const block of getBuilderBlockEngine().listBlocks((b) => b.kind in reachTable)) {
    if (block.kind === 'tree' && isTreeFelled(block.bodyId)) continue;
    // Seedlings are too young to chop or to bear fruit.
    if (block.kind === 'tree' && !isTreeGrown(block, Date.now())) continue;
    if (verbFor(toolPrefabId) === 'gather' && !gatherReady(block)) continue;
    if (block.kind === 'stone' && isStoneBroken(block.bodyId)) continue;
    const body = physics.getBody(block.bodyId);
    if (!body) continue;
    const dx = body.pos[0] - self.pos[0];
    const dy = body.pos[1] - self.pos[1];
    const dz = body.pos[2] - self.pos[2];
    const d = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(d) || d > reachTable[block.kind]) continue;
    // Prefer things in front: facing bonus up to 40% of distance.
    const facing = forward && d > 1e-3 ? (dx * forward[0] + dy * forward[1] + dz * forward[2]) / d : 0;
    const score = d * (1 - 0.4 * Math.max(0, facing));
    if (!best || score < best.score) best = { block, score };
  }
  if (!best) return null;
  const kind = best.block.kind;
  return {
    kind: 'nature',
    id: best.block.bodyId,
    label: getNatureSpec(kind as Parameters<typeof getNatureSpec>[0])?.label ?? labelForKind(kind),
    natureKind: kind,
    blockId: best.block.bodyId,
  };
}

/** A knife swung near a beast of Ember's Brew catches it (`emberHunting.ts`). True when it did. */
async function knifeAtEmberAnimal(toolPrefabId: string, selfId?: string): Promise<boolean> {
  if (!toolPrefabId.startsWith('tool_knife') || !selfId) return false;
  const body = getBrainPhysics().getBody(selfId);
  if (!body || !isByEmberIsle(worldPosToLocalNormal(body.pos, getEarthPose()))) return false;
  // Loaded only there: they know their whole island.
  return (await import('@/lib/world/emberHunting')).tryCatchEmberAnimal(toolPrefabId, selfId);
}

/**
 * A knife swung with a shark in reach drives it off (it dives away for a
 * minute; see `sea/sharks.ts`). True when it did.
 */
async function knifeAtShark(toolPrefabId: string, selfId?: string): Promise<boolean> {
  if (!toolPrefabId.startsWith('tool_knife') || !selfId) return false;
  const body = getBrainPhysics().getBody(selfId);
  if (!body) return false;
  const n = worldPosToLocalNormal(body.pos, getEarthPose());
  // Loaded on demand: the sea modules pull in terrain and sea life.
  const { knifeShark } = await import('@/lib/brain/sea/sharks');
  if (!knifeShark(n, getEarthPoseTime(), Date.now())) return false;
  toast.success('You drove the shark off!', { id: 'shark-warning', description: 'It dives away and keeps clear for a minute.' });
  return true;
}

/**
 * What a gather or a catch among evolved life gives, by its closest kin. A
 * good called after that kin is not named: the toast says the species only.
 */
const EVOLVED_YIELD = {
  mushroom: { kind: 'food', qty: 1, says: 'Food' },
  tree: { kind: 'food', qty: FRUIT_PER_TREE, says: 'Food' },
  flower: { kind: 'fibre', qty: 1, says: 'Fibre' },
  fruit: { kind: 'food', qty: 1, says: 'Food' },
  bee: { kind: 'honey', qty: HONEY_PER_DAY, says: 'Honey' },
  egg: { kind: 'egg', qty: 1, says: 'to your bag' },
  chicken: { kind: 'chicken', qty: 1, says: 'to your bag' },
} as const;

function evolvedWorkOf(toolPrefabId: string): EvolvedWork | null {
  const verb = verbFor(toolPrefabId);
  if (verb === 'none' || verb === 'sharpen') return null;
  if (verb === 'gather' || verb === 'chop') return verb;
  return toolPrefabId.startsWith('tool_knife') ? 'hunt' : 'other';
}

/**
 * Work the evolved body in reach with this tool, if the
 * tool fits its closest kin (`evolvedHarvest.ts`). Every yield goes straight
 * to the bag: drops on the ground are for things all peers share. Returns
 * false, having done nothing, when there is nothing for the tool here.
 */
function tryWorkEvolved(toolPrefabId: string, selfId?: string): boolean {
  const work = evolvedWorkOf(toolPrefabId);
  const self = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  const prefab = getPrefab(toolPrefabId);
  if (!work || !self || !prefab) return false;
  const pose = getEarthPose();
  const height = Math.hypot(self.pos[0] - pose.center[0], self.pos[1] - pose.center[1], self.pos[2] - pose.center[2]) - EARTH_RADIUS;
  const { body, spent } = findEvolved(worldPosToLocalNormal(self.pos, pose), height, work);
  if (!body) {
    if (spent) {
      swingProgress(toolPrefabId, prefab.label, spent === 'bee'
        ? 'You have emptied this comb. The bees will fill it again in a few minutes.'
        : 'You have picked this one bare. It will bear again in a few minutes.');
    }
    return spent !== null;
  }
  const r = EARTH_RADIUS + body.height + 0.3;
  const w = quatRotate(pose.spinQuat, [body.n[0] * r, body.n[1] * r, body.n[2] * r]);
  const point: Vec3 = [pose.center[0] + w[0], pose.center[1] + w[1], pose.center[2] + w[2]];
  const cuts = work !== 'gather' && body.kin !== 'chicken';
  // Same land rule as for any tree or hive.
  if (cuts && landBlocks(point, selfId)) return true;
  // Before the body is taken: what is worked is met.
  discoverEvolved(body);
  const name = speciesLabel(body.speciesId);
  const up = quatRotate(pose.spinQuat, body.n);
  const probe = resolveSwingProbe(point, up, prefab.color, prefab.mass);
  const show = (label: string, ok: boolean, material: ImpactMaterial = 'flora') =>
    emitTargetImpact(point, up, prefab.color, probe.intensity, label, ok, material);

  if (cuts && body.kin === 'tree') return chopEvolved(toolPrefabId, body, probe, show);
  if (cuts) {
    show('break', true);
    scatterEvolved(body);
    swingSuccess(toolPrefabId, prefab.label, `Their home breaks. ${name} will build a new one elsewhere.`);
    return true;
  }
  if (body.kin === 'tree' && !body.grown) {
    show('no fruit', false);
    swingProgress(toolPrefabId, prefab.label, 'The fruit is still green. Come back when it is ripe.');
    return true;
  }
  if (body.kin === 'tree' || body.kin === 'bee') pickEvolved(body);
  else takeEvolved(body);
  const got = EVOLVED_YIELD[body.kin as keyof typeof EVOLVED_YIELD];
  show(body.kin === 'chicken' ? 'caught' : 'collect', true);
  recordPlayerHarvest(got.kind, got.qty);
  swingSuccess(toolPrefabId, prefab.label, `${body.kin === 'chicken' ? 'Caught' : 'Gathered from'} ${name} · +${got.qty} ${got.says}.`);
  return true;
}

/** A Bucket in the fields of Ember's Brew (`emberIsle/cropGrowth.ts`). False when nothing there is for it. */
function tryPickCrop(toolPrefabId: string, selfId?: string): boolean {
  const self = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  const prefab = getPrefab(toolPrefabId);
  if (!self || !prefab) return false;
  const pose = getEarthPose();
  const height = Math.hypot(self.pos[0] - pose.center[0], self.pos[1] - pose.center[1], self.pos[2] - pose.center[2]) - EARTH_RADIUS;
  const crop = cropInReach(worldPosToLocalNormal(self.pos, pose), height);
  if (!crop || (!crop.ripe && resolveNearbyTarget(toolPrefabId, selfId))) return false;
  const point: Vec3 = [self.pos[0], self.pos[1], self.pos[2]];
  const up = unitFrom(point);
  emitTargetImpact(point, up, prefab.color, resolveSwingProbe(point, up, prefab.color, prefab.mass).intensity, crop.ripe ? 'collect' : 'not ripe', crop.ripe, 'flora');
  if (!crop.ripe) {
    swingProgress(toolPrefabId, prefab.label, 'This is still growing. Come back when it is ripe.');
    return true;
  }
  pickCrop(crop);
  const got = CROP_YIELD[crop.kind];
  recordPlayerHarvest(got.kind, 1);
  swingSuccess(toolPrefabId, prefab.label, `Picked ${got.name} · +1 ${got.says}.`);
  return true;
}

/** The tool for each kin, said when another one was swung at it. */
const EVOLVED_TOOL: Record<string, string> = {
  mushroom: 'Use a Bucket.',
  tree: 'Use a Bucket for its fruit or an Axe for its wood.',
  flower: 'Use a Bucket.',
  fruit: 'Use a Bucket.',
  egg: 'Use a Bucket.',
  chicken: 'Use a Stone Knife.',
  fish: 'Cast a Fishing Rod at it.',
  shark: 'Cast a Fishing Rod at it.',
  dragon: 'It is not for hunting. Run: it hunts you.',
};

/** Say why a bucket, axe or knife did nothing to the creature in reach. False when there is none. */
function wrongToolForEvolved(toolPrefabId: string, selfId?: string): boolean {
  const work = evolvedWorkOf(toolPrefabId);
  const self = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  if (!work || work === 'other' || !self) return false;
  const pose = getEarthPose();
  const height = Math.hypot(self.pos[0] - pose.center[0], self.pos[1] - pose.center[1], self.pos[2] - pose.center[2]) - EARTH_RADIUS;
  const says = EVOLVED_TOOL[evolvedInReach(worldPosToLocalNormal(self.pos, pose), height) ?? ''];
  if (!says) return false;
  swingProgress(toolPrefabId, getPrefab(toolPrefabId)?.label ?? '', says);
  return true;
}

/** Chop tree-kin: the same edge against the same wood as any tree, and as many cuts. */
function chopEvolved(
  toolPrefabId: string,
  body: EvolvedBody,
  probe: { intensity: number; curvatureLoad: number },
  show: (label: string, ok: boolean, material?: ImpactMaterial) => void,
): boolean {
  const tool = getToolAny(toolPrefabId);
  const label = getPrefab(toolPrefabId)?.label ?? '';
  if (!tool) return false;
  const swing = applyImpact({
    tool,
    swingEnergy: playerSwingEnergy(tool.mass, probe.intensity),
    curvatureLoad: probe.curvatureLoad,
    // Not a block of the shared world, so no actor: nothing goes on the world bus.
    target: { kind: 'block', block: { id: `${body.siteId}:${body.id}` } as BuilderBlock, bondTerm: bondTermForKind('tree') },
  });
  show(swing.cut ? 'chop' : 'resist', swing.cut, 'wood');
  if (!swing.cut) {
    swingResisted(toolPrefabId, label, 'The trunk');
    return true;
  }
  const name = speciesLabel(body.speciesId);
  const left = HITS_TO_FELL - cutEvolved(body);
  if (left > 0) {
    swingProgress(toolPrefabId, label, `${name} shakes — ${left} more ${left === 1 ? 'swing' : 'swings'}.`);
    return true;
  }
  takeEvolved(body);
  recordPlayerHarvest('wood', WOOD_PER_TREE);
  swingSuccess(toolPrefabId, 'Timber!', `${name} comes down · +${WOOD_PER_TREE} Wood.`);
  return true;
}

export async function applyToolToTarget(toolPrefabId: string, target: ToolTarget | null, selfId?: string): Promise<boolean> {
  // A ghost (life triad at 0, `lib/brain/life/`) cannot swing tools or
  // weapons; it can only forage (bucket / gather tools on nature).
  if (isGhost() && (verbFor(toolPrefabId) !== 'gather' || target?.kind === 'placement')) {
    toast.message('You are a ghost', {
      id: 'life-ghost-tool',
      description: `Your hands pass through it. ${GHOST_WAY_BACK}`,
    });
    return false;
  }
  if (await knifeAtShark(toolPrefabId, selfId)) return true;
  // A knife swung within reach of a free-range hen catches her, unless it
  // is aimed at something the player built.
  if (target?.kind !== 'placement' && tryCatchNearbyHen(toolPrefabId, selfId)) return true;
  if (target?.kind !== 'placement' && await knifeAtEmberAnimal(toolPrefabId, selfId)) return true;
  // Standing at a flock's nest with an egg in it: a bucket collects the egg.
  if (target?.kind !== 'placement' && verbFor(toolPrefabId) === 'gather' && tryTakeNestEgg(toolPrefabId, selfId)) return true;
  // Evolved life in reach is worked by the rules of what it most resembles.
  if (target?.kind !== 'placement' && tryWorkEvolved(toolPrefabId, selfId)) return true;
  if ((!target || target.kind === 'surface' || target.kind === 'shell') && verbFor(toolPrefabId) === 'gather' && tryPickCrop(toolPrefabId, selfId)) return true;
  // A ground or water spot picked earlier only counts while the player is
  // still beside it; walking off leaves it behind (the swing then works on
  // what is in front of them).
  if (target && (target.kind === 'surface' || target.kind === 'shell') && isStaleGroundTarget(target.point, selfId)) {
    setToolTarget(null);
    target = null;
  }
  // Down a hole, a pick or shovel works its floor.
  const underfoot = target?.kind === 'placement' ? null : pitUnderfoot(toolPrefabId, selfId);
  if (underfoot) target = underfoot;
  if (!target) target = resolveNearbyTarget(toolPrefabId, selfId);
  // A bucket with nothing picked, or only dry ground, looks for the water itself.
  const gathering = verbFor(toolPrefabId) === 'gather';
  if (gathering && (!target || ((target.kind === 'surface' || target.kind === 'shell') && !isSurfaceGatherable(target.point)))) {
    target = waterInReach(selfId) ?? target;
  }
  // An axe or a pick on a road breaks its paving.
  const ground = target?.kind === 'surface' || target?.kind === 'shell' ? target.point : undefined;
  if (!underfoot && (!target || ground) && await strikeRoad(toolPrefabId, ground, selfId)) return true;
  // Nothing for the tool to do but a creature beside the player: they meant that.
  if ((!target || (target.kind === 'surface' && !(gathering && isSurfaceGatherable(target.point))))
    && wrongToolForEvolved(toolPrefabId, selfId)) return true;
  // A tool swung with nothing picked and nothing in reach works the ground
  // just in front of the player, so "stand and swing" digs.
  if (!target && (verbFor(toolPrefabId) === 'dig' || verbFor(toolPrefabId) === 'mine')) {
    // Off the Earth it lowers the ground itself (`terraform.ts`).
    const worked = workGround('dig', toolPrefabId, selfId);
    if (worked !== null) return worked;
  }
  if (!target) target = groundInFrontTarget(toolPrefabId, selfId);
  if (!target) {
    // A shovel swung on the beach with nothing picked scoops the sand
    // just in front of the player.
    if (verbFor(toolPrefabId) === 'dig') {
      const body = selfId ? getBrainPhysics().getBody(selfId) : undefined;
      const spot = pointInFrontOfSelf(selfId, 1.25)?.point
        ?? (body ? ([body.pos[0], body.pos[1], body.pos[2]] as Vec3) : null);
      if (spot && isBeachSand(spot)) return scoopBeachSalt(toolPrefabId, spot);
    }
    // Say why nothing was dug, when it is the land.
    if (verbFor(toolPrefabId) === 'dig' || verbFor(toolPrefabId) === 'mine') {
      const ahead = groundAhead(selfId);
      const perm = ahead ? canDigAtNormal(ahead.localNormal, selfId) : null;
      if (perm && !perm.ok) refuseDig(perm.reason);
    }
    // A bucket on the dry beach is after the sea: say where it is.
    const self = gathering && selfId ? getBrainPhysics().getBody(selfId) : undefined;
    if (self && isBeachSand([self.pos[0], self.pos[1], self.pos[2]])) {
      swingProgress(toolPrefabId, getPrefab(toolPrefabId)?.label ?? '', DRY_BUCKET);
    }
    return swingToolInAir(toolPrefabId, selfId);
  }
  if (target.kind === 'placement') return applyToolToPlacement(toolPrefabId, target.placement, selfId);

  const verb = verbFor(toolPrefabId);
  const prefab = getPrefab(toolPrefabId);
  if (!prefab || verb === 'none') return false;

  if (target.kind === 'surface') {
    // A shovel on the beach takes up salty sand: it counts as Salt, the
    // stuff a Salt Rock is pressed from.
    if (verb === 'dig' && isBeachSand(target.point)) return scoopBeachSalt(toolPrefabId, target.point);
    const up = unitFrom(target.point);
    const probe = resolveSwingProbe(target.point, up, prefab.color, prefab.mass);
    const ok = verb === 'gather' && target.surfaceKind === 'water' && isSurfaceGatherable(target.point);
    emitTargetImpact(target.point, up, prefab.color, probe.intensity, ok ? 'collect' : 'miss', ok, 'water');
    if (!ok) {
      swingProgress(toolPrefabId, prefab.label, surfaceMissMessage(verb, prefab.label, isBeachSand(target.point)));
      return false;
    }
    recordPlayerHarvest('water', 1);
    swingSuccess(toolPrefabId, prefab.label, 'Collected water · +1 Water.');
    return true;
  }

  if (target.kind === 'shell') {
    if (verb === 'dig' && isBeachSand(target.point)) return scoopBeachSalt(toolPrefabId, target.point);
    return digShell(toolPrefabId, target, selfId);
  }



  // Pond fish are for the fishing rod: no tool in hand takes or hurts one.
  if (target.natureKind === 'fish') {
    clearTargetIfBlock(target.blockId);
    return false;
  }

  // Fruit from a grown tree, honey from the hive. Neither is used up: the
  // tree ripens a new crop and the hive refills by tomorrow.
  if (verb === 'gather' && (target.natureKind === 'tree' || target.natureKind === 'hive')) {
    return gatherFromLiving(toolPrefabId, prefab.label, prefab.color, prefab.mass, target.natureKind, target.blockId);
  }

  const gathered = verb === 'gather' ? GATHER_YIELD[target.natureKind] : undefined;
  if (gathered) {
    // A stale target (already collected) must not pay out a second time.
    if (!getBuilderBlockEngine().getBlock(target.blockId)) {
      clearTargetIfBlock(target.blockId);
      return false;
    }
    const body = getBrainPhysics().getBody(target.blockId);
    const point = body ? ([body.pos[0], body.pos[1], body.pos[2]] as Vec3) : ([0, 0, 0] as Vec3);
    const up = unitFrom(point);
    const probe = resolveSwingProbe(point, up, prefab.color, prefab.mass);
    emitTargetImpact(point, up, prefab.color, probe.intensity, 'collect', true, materialForKind(target.natureKind));
    // A bucket never empties the pond: the water closes over the scoop.
    if (gathered !== 'water') {
      getBuilderBlockEngine().removeBlock(target.blockId);
      clearTargetIfBlock(target.blockId);
    }
    recordPlayerHarvest(gathered, 1);
    swingSuccess(
      toolPrefabId,
      prefab.label,
      `Collected ${labelForKind(target.natureKind).toLowerCase()} · +1 ${GATHER_LABEL[gathered]}.`,
    );
    return true;
  }

  // Any tool but a bucket breaks the honey hive; the bees go and build a
  // new one in another tree.
  if (target.natureKind === 'hive') {
    return chopHive(toolPrefabId, prefab.label, prefab.color, prefab.mass, target.blockId, selfId);
  }

  // Trees take several cuts: each accepted swing shakes the trunk, and the
  // last one topples it and scatters wood on the ground.
  if (verb === 'chop' && target.natureKind === 'tree') {
    return chopTree(toolPrefabId, target.blockId, selfId);
  }

  // Rock is pick-only: the Stone Axe and every other tool is turned away.
  const rockRefusal = rockToolRefusal(toolPrefabId, target.natureKind, prefab.label);
  if (rockRefusal) {
    const body = getBrainPhysics().getBody(target.blockId);
    const point = body ? ([body.pos[0], body.pos[1], body.pos[2]] as Vec3) : ([0, 0, 0] as Vec3);
    const up = unitFrom(point);
    const probe = resolveSwingProbe(point, up, prefab.color, prefab.mass);
    emitTargetImpact(point, up, prefab.color, probe.intensity, 'wrong tool', false, 'stone');
    swingProgress(toolPrefabId, prefab.label, rockRefusal);
    return false;
  }

  // Loose boulders break apart under a pick, like a tree under an axe.
  if (verb === 'mine' && target.natureKind === 'stone') {
    return mineStone(toolPrefabId, target.blockId, selfId);
  }

  // Rock faces yield stone to a pick, chip by chip. The mountain stays —
  // only loose stone comes away.
  if (verb === 'mine' && (target.natureKind === 'mountain' || target.natureKind === 'volcano')) {
    return mineRock(toolPrefabId, target.blockId, target.natureKind, selfId);
  }





  const body = getBrainPhysics().getBody(target.blockId);
  const point = body ? ([body.pos[0], body.pos[1], body.pos[2]] as Vec3) : ([0, 0, 0] as Vec3);
  return applyImpactToBlock({
    toolPrefabId,
    blockId: target.blockId,
    blockKind: target.natureKind,
    label: getNatureSpec(target.natureKind as Parameters<typeof getNatureSpec>[0])?.label ?? labelForKind(target.natureKind),
    point,
    selfId,
  });
}

function gatherFromLiving(
  toolPrefabId: string,
  toolLabel: string,
  color: string,
  mass: number,
  kind: 'tree' | 'hive',
  blockId: string,
): boolean {
  const block = getBuilderBlockEngine().getBlock(blockId);
  if (!block) {
    clearTargetIfBlock(blockId);
    return false;
  }
  const body = getBrainPhysics().getBody(blockId);
  const point = body ? ([body.pos[0], body.pos[1], body.pos[2]] as Vec3) : ([0, 0, 0] as Vec3);
  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, color, mass);
  const now = Date.now();

  if (kind === 'tree') {
    const pick = pickFruit(block, now);
    if (!pick.ok) {
      emitTargetImpact(point, up, color, probe.intensity, 'no fruit', false, 'flora');
      const why = pick.reason === 'young'
        ? 'This tree is too young to bear fruit.'
        : pick.reason === 'picked'
          ? 'You picked this tree already. More fruit will grow.'
          : 'The fruit is still green. Come back when it is red.';
      swingProgress(toolPrefabId, toolLabel, why);
      return false;
    }
    emitTargetImpact(point, up, color, probe.intensity, 'collect', true, 'flora');
    recordPlayerHarvest('food', pick.count);
    swingSuccess(toolPrefabId, toolLabel, `Picked ${pick.count} fruit · +${pick.count} Food.`);
    return true;
  }

  if (hiveBuildProgress(block.meta?.builtAt, now) < 1) {
    emitTargetImpact(point, up, color, probe.intensity, 'building', false, 'flora');
    swingProgress(toolPrefabId, toolLabel, 'The bees are still building this hive. No honey yet.');
    return false;
  }
  const honey = collectHoney(block.id);
  if (honey <= 0) {
    emitTargetImpact(point, up, color, probe.intensity, 'empty', false, 'flora');
    swingProgress(toolPrefabId, toolLabel, 'You took honey today already. The bees will have more tomorrow.');
    return false;
  }
  emitTargetImpact(point, up, color, probe.intensity, 'collect', true, 'flora');
  recordPlayerHarvest('honey', honey);
  swingSuccess(toolPrefabId, toolLabel, `Collected honey · +${honey} Honey.`);
  return true;
}

function chopHive(
  toolPrefabId: string,
  toolLabel: string,
  color: string,
  mass: number,
  blockId: string,
  selfId?: string,
): boolean {
  const block = getBuilderBlockEngine().getBlock(blockId);
  if (!block) {
    clearTargetIfBlock(blockId);
    return false;
  }
  const body = getBrainPhysics().getBody(blockId);
  const point = body ? ([body.pos[0], body.pos[1], body.pos[2]] as Vec3) : ([0, 0, 0] as Vec3);
  // Same land rule as any other strike: no breaking things on land you can't alter.
  if (landBlocks(point, selfId)) return false;
  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, color, mass);
  const now = Date.now();
  if (hiveBuildProgress(block.meta?.builtAt, now) < 1) {
    emitTargetImpact(point, up, color, probe.intensity, 'building', false, 'flora');
    swingProgress(toolPrefabId, toolLabel, 'The bees are still building this hive.');
    return false;
  }
  emitTargetImpact(point, up, color, probe.intensity, 'break', true, 'flora');
  // Shared with every peer: the comb falls and the colony moves house.
  recordNatureEvent('hive-down', block.bodyId, block.anchorPeerId, block.rightOffset, block.forwardOffset, now);
  clearTargetIfBlock(blockId);
  swingSuccess(toolPrefabId, toolLabel, block.meta.look ? 'The hive breaks and the bees fly off. They are back once it is mended, in an hour.' : 'The hive breaks. The bees fly off to build a new one in another tree.');
  return true;
}

/** Earth-local unit direction of a world-space point. */
function localDirFromWorld(point: Vec3): Vec3 {
  const pose = getEarthPose();
  const dx = point[0] - pose.center[0];
  const dy = point[1] - pose.center[1];
  const dz = point[2] - pose.center[2];
  const r = Math.hypot(dx, dy, dz) || 1;
  return quatRotate(pose.invSpinQuat, [dx / r, dy / r, dz / r]);
}

/** Nudge an Earth-local direction sideways by a small tangent distance (m). */
function offsetLocalDir(dir: Vec3, ax: number, az: number): Vec3 {
  const ref: Vec3 = Math.abs(dir[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let rx = ref[1] * dir[2] - ref[2] * dir[1];
  let ry = ref[2] * dir[0] - ref[0] * dir[2];
  let rz = ref[0] * dir[1] - ref[1] * dir[0];
  const rn = Math.hypot(rx, ry, rz) || 1;
  rx /= rn; ry /= rn; rz /= rn;
  const fx = dir[1] * rz - dir[2] * ry;
  const fy = dir[2] * rx - dir[0] * rz;
  const fz = dir[0] * ry - dir[1] * rx;
  const s = 1 / EARTH_RADIUS;
  const px = dir[0] + (rx * ax + fx * az) * s;
  const py = dir[1] + (ry * ax + fy * az) * s;
  const pz = dir[2] + (rz * ax + fz * az) * s;
  const n = Math.hypot(px, py, pz) || 1;
  return [px / n, py / n, pz / n];
}

/** Wood pieces a felled tree scatters; each is worth exactly 1 Wood. */
export const WOOD_PER_TREE = 3;
/** Fibre (bark and leaves) a felled tree scatters; each is worth 1 Fibre. */
export const FIBRE_PER_TREE = 2;

/**
 * Chop a tree. Every swing still runs the shared `applyImpact` predicate,
 * so a blunt edge or a heavy curvature load is refused exactly as it is
 * anywhere else. Accepted cuts accumulate: the trunk shakes, and on the
 * final hit it topples, drops wood, and the stump fades away.
 */
async function chopTree(toolPrefabId: string, blockId: string, selfId?: string): Promise<boolean> {
  const toolPrefab = getPrefab(toolPrefabId);
  const tool = getToolAny(toolPrefabId);
  const block = getBuilderBlockEngine().getBlock(blockId);
  if (!toolPrefab || !block) return false;
  // Already falling: its wood is on the way, further swings do nothing.
  if (isTreeFelled(blockId)) {
    clearTargetIfBlock(blockId);
    return false;
  }
  if (!isTreeGrown(block, Date.now())) {
    swingProgress(toolPrefabId, toolPrefab.label, 'This tree is still growing. Let it grow up first.');
    return false;
  }

  const body = getBrainPhysics().getBody(blockId);
  const point: Vec3 = body ? [body.pos[0], body.pos[1], body.pos[2]] : [0, 0, 0];
  if (landBlocks(point, selfId)) return false;

  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, toolPrefab.color, tool?.mass ?? toolPrefab.mass);

  if (!tool) {
    emitTargetImpact(point, up, toolPrefab.color, probe.intensity, 'miss', false, 'wood');
    toast.message(toolPrefab.label, { description: 'This tool cannot fell a tree.' });
    return false;
  }

  const swing = applyImpact({
    tool,
    swingEnergy: playerSwingEnergy(tool.mass, probe.intensity),
    curvatureLoad: probe.curvatureLoad,
    target: { kind: 'block', block, bondTerm: bondTermForKind('tree') },
    actorId: selfId,
  });

  emitTargetImpact(
    point,
    up,
    toolPrefab.color,
    probe.intensity,
    swing.cut ? 'chop' : 'resist',
    swing.cut,
    'wood',
  );

  if (!swing.cut) {
    swingResisted(toolPrefabId, toolPrefab.label, 'The trunk');
    return true;
  }

  const state = registerTreeHit(blockId);

  if (state.hits < HITS_TO_FELL) {
    const left = HITS_TO_FELL - state.hits;
    swingProgress(toolPrefabId, toolPrefab.label, `The tree shakes — ${left} more ${left === 1 ? 'swing' : 'swings'}.`);
    return true;
  }

  // Felled. Tell every peer, so the tree comes down (and any hive in it
  // moves) for everyone. Wood lands a moment later, once the trunk is down.
  recordNatureEvent('fell', block.bodyId, block.anchorPeerId, block.rightOffset, block.forwardOffset, state.toppledAt ?? Date.now());
  clearTargetIfBlock(blockId);
  swingSuccess(toolPrefabId, 'Timber!', `The tree comes down · ${WOOD_PER_TREE} wood and ${FIBRE_PER_TREE} fibre to pick up.`);
  const treeDir = localDirFromWorld(point);
  window.setTimeout(() => {
    for (let i = 0; i < WOOD_PER_TREE; i++) {
      const angle = (i / WOOD_PER_TREE) * Math.PI * 2;
      spawnDrop({
        kind: 'wood',
        qty: 1,
        localDir: offsetLocalDir(treeDir, Math.cos(angle) * 1.4, Math.sin(angle) * 1.4),
        upOffset: 0,
      });
    }
    // Bark and leaves fall along the trunk, a little further out.
    for (let i = 0; i < FIBRE_PER_TREE; i++) {
      const angle = ((i + 0.5) / FIBRE_PER_TREE) * Math.PI * 2;
      spawnDrop({
        kind: 'fibre',
        qty: 1,
        localDir: offsetLocalDir(treeDir, Math.cos(angle) * 2.3, Math.sin(angle) * 2.3),
        upOffset: 0,
      });
    }
  }, TOPPLE_MS);
  window.setTimeout(() => {
    try { getBuilderBlockEngine().removeBlock(blockId); } catch { /* already gone */ }
    clearTreeChop(blockId);
  }, TOPPLE_MS + STUMP_FADE_MS);
  return true;
}

/** Loose stone pieces a boulder of `size` (≈0.55..1.05) breaks into. */
export function stoneYieldFor(size: unknown): number {
  const s = typeof size === 'number' && Number.isFinite(size) ? size : 0.8;
  return Math.max(2, Math.min(4, Math.round(1 + s * 2.4)));
}

/**
 * Mine a granite boulder with a pick. Every bite still runs the shared
 * `applyImpact` predicate. Accepted bites accumulate: the boulder jolts
 * and chips smaller, and on the final one it cracks apart, scattering
 * stone drops that the player picks up like wood from a felled tree.
 */
async function mineStone(toolPrefabId: string, blockId: string, selfId?: string): Promise<boolean> {
  const toolPrefab = getPrefab(toolPrefabId);
  const tool = getToolAny(toolPrefabId);
  const block = getBuilderBlockEngine().getBlock(blockId);
  if (!toolPrefab || !block) return false;
  // Already breaking apart: its stone is on the ground, further bites do nothing.
  if (isStoneBroken(blockId)) {
    clearTargetIfBlock(blockId);
    return false;
  }

  const body = getBrainPhysics().getBody(blockId);
  const point: Vec3 = body ? [body.pos[0], body.pos[1], body.pos[2]] : [0, 0, 0];
  if (landBlocks(point, selfId)) return false;

  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, toolPrefab.color, tool?.mass ?? toolPrefab.mass);

  if (!tool) {
    emitTargetImpact(point, up, toolPrefab.color, probe.intensity, 'miss', false, 'stone');
    swingProgress(toolPrefabId, toolPrefab.label, 'This tool cannot break stone.');
    return false;
  }

  const swing = applyImpact({
    tool,
    swingEnergy: playerSwingEnergy(tool.mass, probe.intensity),
    curvatureLoad: probe.curvatureLoad,
    target: { kind: 'block', block, bondTerm: bondTermForKind('stone') },
    actorId: selfId,
  });

  emitTargetImpact(
    point,
    up,
    toolPrefab.color,
    probe.intensity,
    swing.cut ? 'mine' : 'resist',
    swing.cut,
    'stone',
  );

  if (!swing.cut) {
    swingResisted(toolPrefabId, toolPrefab.label, 'The stone');
    return true;
  }

  const state = registerStoneHit(blockId);
  if (state.hits < HITS_TO_BREAK) {
    const left = HITS_TO_BREAK - state.hits;
    swingProgress(toolPrefabId, toolPrefab.label, `The stone cracks — ${left} more ${left === 1 ? 'swing' : 'swings'}.`);
    return true;
  }

  // Broken. Stone scatters as the boulder falls apart.
  clearTargetIfBlock(blockId);
  const pieces = stoneYieldFor(block.meta.size);
  swingSuccess(toolPrefabId, toolPrefab.label, `The stone breaks apart · ${pieces} stone and a gem to pick up.`);
  const stoneDir = localDirFromWorld(point);
  // Every broken boulder holds one gem, a good traded at the Trading Stand.
  spawnDrop({ kind: 'gem', qty: 1, localDir: stoneDir, upOffset: 0 });
  for (let i = 0; i < pieces; i++) {
    const angle = (i / pieces) * Math.PI * 2;
    spawnDrop({
      kind: 'stone',
      qty: 1,
      localDir: offsetLocalDir(stoneDir, Math.cos(angle) * 1.1, Math.sin(angle) * 1.1),
      upOffset: 0,
    });
  }
  window.setTimeout(() => {
    try { getBuilderBlockEngine().removeBlock(blockId); } catch { /* already gone */ }
    clearStoneMine(blockId);
  }, BREAK_MS);
  return true;
}

/**
 * Mine a rock face. Same shared `applyImpact` predicate as every other
 * swing — a blunt head or a heavy curvature load is refused identically.
 * An accepted bite chips stone loose onto the ground; the rock itself
 * stays standing.
 */
async function mineRock(
  toolPrefabId: string,
  blockId: string,
  kind: string,
  selfId?: string,
): Promise<boolean> {
  const toolPrefab = getPrefab(toolPrefabId);
  const tool = getToolAny(toolPrefabId);
  const block = getBuilderBlockEngine().getBlock(blockId);
  if (!toolPrefab || !block) return false;

  const body = getBrainPhysics().getBody(blockId);
  const point: Vec3 = body ? [body.pos[0], body.pos[1], body.pos[2]] : [0, 0, 0];
  if (landBlocks(point, selfId)) return false;

  const up = unitFrom(point);
  const probe = resolveSwingProbe(point, up, toolPrefab.color, tool?.mass ?? toolPrefab.mass);

  if (!tool) {
    emitTargetImpact(point, up, toolPrefab.color, probe.intensity, 'miss', false, 'stone');
    toast.message(toolPrefab.label, { description: 'This tool cannot break rock.' });
    return false;
  }

  const swing = applyImpact({
    tool,
    swingEnergy: playerSwingEnergy(tool.mass, probe.intensity),
    curvatureLoad: probe.curvatureLoad,
    target: { kind: 'block', block, bondTerm: bondTermForKind(kind) },
    actorId: selfId,
  });

  emitTargetImpact(
    point,
    up,
    toolPrefab.color,
    probe.intensity,
    swing.cut ? 'mine' : 'resist',
    swing.cut,
    'stone',
  );

  if (!swing.cut) {
    swingResisted(toolPrefabId, toolPrefab.label, 'The rock');
    return true;
  }

  const rockDir = localDirFromWorld(point);
  spawnDrop({
    kind: 'stone',
    qty: 1,
    localDir: offsetLocalDir(rockDir, (Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 2.2),
    upOffset: 0,
  });
  swingSuccess(toolPrefabId, toolPrefab.label, 'Stone chips loose.');
  return true;
}



/**
 * Dig one step into the Earth shells at a ground cell.
 *
 * Goes through the SAME `applyImpact` predicate as every other cut, so
 * shell density / bond / local curvature (now including weather load)
 * decide whether the spade bites. A successful cut deepens the pit and
 * publishes `cell-carved` for the renderer + persistence layers.
 */
async function digShell(
  toolPrefabId: string,
  target: Extract<ToolTarget, { kind: 'shell' }>,
  selfId?: string,
): Promise<boolean> {
  const prefab = getPrefab(toolPrefabId);
  // A bucket only breaks loose topsoil: it cuts as a shovel does, one step.
  const bucket = verbFor(toolPrefabId) === 'gather';
  const tool = getToolAny(bucket ? 'tool_shovel_stone' : toolPrefabId);
  if (!prefab) return false;
  // A ghost may scoop water with a bucket, but not dig.
  if (isGhost()) {
    toast.message('You are a ghost', { id: 'life-ghost-tool', description: `You cannot dig. ${GHOST_WAY_BACK}` });
    return false;
  }
  const perm = canDigAtNormal(target.localNormal, selfId);
  if (!perm.ok) {
    refuseDig(perm.reason);
    return false;
  }
  // A grassing pit rises between swings: cut the floor as it is now, not
  // as it was when the spot was picked.
  const liveDepth = getCarvedDepth(target.cellKey);
  if (liveDepth !== target.depth) target = { ...target, depth: liveDepth };

  const up = unitFrom(target.point);
  const probe = resolveSwingProbe(target.point, up, prefab.color, prefab.mass);

  if (!tool) {
    emitTargetImpact(target.point, up, prefab.color, probe.intensity, 'miss', false, 'soil');
    toast.message(prefab.label, { description: 'This tool cannot break ground.' });
    return false;
  }

  const shell = shellAtDepth(target.depth);
  if (!shell) {
    toast.message(prefab.label, { description: 'The ground here will not yield further.' });
    return false;
  }

  const goldRefusal = goldToolRefusal(toolPrefabId, shell.id, prefab.label);
  if (goldRefusal) {
    emitTargetImpact(target.point, up, prefab.color, probe.intensity, 'resist', false, 'stone');
    swingResisted(toolPrefabId, prefab.label, shell.label, "gold needs a Prospector's Pick");
    return true;
  }

  const stageRefusal = digStageRefusal(toolPrefabId, target.depth, shell.id);
  if (stageRefusal) {
    swingProgress(toolPrefabId, prefab.label, stageRefusal);
    return false;
  }

  const material = materialForShell(shell.id);
  const swing = applyImpact({
    tool,
    swingEnergy: playerSwingEnergy(tool.mass, probe.intensity),
    // Storms load the field: digging in rain is measurably harder.
    curvatureLoad: probe.curvatureLoad + weatherCurvatureBoost(target.localNormal),
    target: {
      kind: 'shell',
      shell,
      rFrac: 1 - target.depth / EARTH_RADIUS,
      cellKey: target.cellKey,
    },
    actorId: selfId,
  });

  emitTargetImpact(
    target.point,
    up,
    prefab.color,
    probe.intensity,
    swing.cut ? shell.label : (swing.reason === 'sharpness_below_threshold' ? 'too dull' : 'resist'),
    swing.cut,
    material,
  );

  if (!swing.cut) {
    const hint = swing.reason === 'lava_burns_tool'
      ? 'lava burns the tool'
      : swing.reason === 'sharpness_below_threshold'
        ? `needs a sharper edge (≥ ${shell.sharpnessThreshold.toFixed(2)})`
        : swing.reason === 'wrong_action_kind'
          ? `${prefab.label} is the wrong tool`
          : undefined;
    swingResisted(toolPrefabId, prefab.label, shell.label, hint);
    return true;
  }

  const step = bucket ? DIG_STEP_M : DIG_STEP_M * Math.min(2, swing.effectiveCut);
  const carved = carveCell(target.localNormal, step, target.cellKey);
  if (!carved) {
    toast.message(prefab.label, { description: 'This pit has reached its floor.' });
    return true;
  }

  emitCellCarved({ cellKey: carved.cellKey, shellId: carved.shellId, swing });

  // The earth the cut went through comes up on the spade.
  const dug = digYieldForShell(shell.id);
  const floor = shellAtDepth(carved.depth);
  const reached = floor && floor.id !== shell.id ? ` You reached the ${floor.label.toLowerCase()}.` : '';
  const down = `${Math.round(carved.depth)} m down.`;
  if (dug) {
    recordPlayerHarvest(dug, 1);
    swingSuccess(toolPrefabId, prefab.label, `Dug into the ${shell.label.toLowerCase()} · +1 ${DIG_YIELD_LABEL[dug]} · ${down}${reached}`);
  } else {
    swingProgress(toolPrefabId, prefab.label, `Broke through the ${shell.label.toLowerCase()} · ${down}${reached}`);
  }

  // Keep the target live so repeated swings deepen the same pit.
  setToolTarget({
    ...target,
    depth: carved.depth,
    shellId: carved.shellId,
    label: `${floor?.label ?? 'Bedrock'} (n=${floor?.n ?? shell.n})`,
  });
  return true;
}


/** Bag key Dirt is held under. */
const DIRT_KEY = 'good:dirt';

/** True when the held tool can shovel Dirt back into a pit. */
export function canFillPits(toolPrefabId: string): boolean {
  return verbFor(toolPrefabId) === 'dig';
}

/** Dirt the player holds right now. */
export function heldDirt(): number {
  return Math.floor(getHarvested(DIRT_KEY));
}

/**
 * The pit a fill would go into: the picked ground spot when it is a pit
 * the player is still beside, otherwise the ground just in front of them.
 * Null when neither is a pit.
 */
export function pitToFill(
  toolPrefabId: string,
  target: ToolTarget | null,
  selfId?: string,
): Extract<ToolTarget, { kind: 'shell' }> | null {
  if (!canFillPits(toolPrefabId)) return null;
  const underfoot = pitUnderfoot(toolPrefabId, selfId);
  if (underfoot && underfoot.depth > 0) return underfoot;
  if (target?.kind === 'shell' && !isStaleGroundTarget(target.point, selfId) && getCarvedDepth(target.cellKey) > 0) {
    return target;
  }
  const front = groundInFrontTarget(toolPrefabId, selfId);
  if (front?.kind === 'shell' && getCarvedDepth(front.cellKey) > 0) return front;
  // The spot in front can land in the next cell over, so a player standing
  // in a pit also fills the pit under their feet or just ahead of them.
  for (const reach of [0.6, 0]) {
    const spot = pointInFrontOfSelf(selfId, reach);
    if (!spot) break;
    const near = groundToolTargetAt(projectToGround(spot.point));
    if (near.kind === 'shell' && getCarvedDepth(near.cellKey) > 0) return near;
  }
  // A pit is drawn around the spot that was dug, which can sit near the
  // edge of its dig cell: a player standing in the drawn hole, or right
  // beside it, still fills it.
  const body = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  if (body) return nearestPitTarget(body.pos, PIT_FILL_REACH_M);
  return null;
}

/** How far (m) from a pit's centre a player can stand and still fill it. */
export const PIT_FILL_REACH_M = 3;

/**
 * Shovel one Dirt from the bag back into a pit, raising its floor one
 * step. After `DIRT_TO_GRASS_OVER` Dirt the pit grasses over by itself
 * (see `carvedCellsStore.fillCell`). Honours the same land rule as digging.
 */
export async function fillPitWithDirt(
  toolPrefabId: string,
  target: ToolTarget | null,
  selfId?: string,
): Promise<boolean> {
  const prefab = getPrefab(toolPrefabId);
  if (!prefab) return false;
  if (!canFillPits(toolPrefabId)) {
    toast.message(prefab.label, { description: 'Use a shovel to fill a pit.' });
    return false;
  }
  const pit = pitToFill(toolPrefabId, target, selfId);
  if (!pit) {
    swingProgress(toolPrefabId, prefab.label, 'There is no pit here to fill. Stand beside one, or tap it.');
    return false;
  }
  const perm = canDigAtNormal(pit.localNormal, selfId);
  if (!perm.ok) {
    refuseDig(perm.reason);
    return false;
  }

  const draws = spendHarvestedDraws([{ symbol: DIRT_KEY, count: 1 }]);
  if (!draws) {
    swingProgress(toolPrefabId, prefab.label, 'You have no Dirt. Dig some up with the shovel first.');
    return false;
  }
  const filled = fillCell(pit.cellKey);
  if (!filled) {
    // The pit closed on its own a moment ago: keep the Dirt.
    restoreDraws(draws);
    swingProgress(toolPrefabId, prefab.label, 'This pit has already grown over.');
    return false;
  }

  const up = unitFrom(pit.point);
  const probe = resolveSwingProbe(pit.point, up, prefab.color, prefab.mass);
  emitTargetImpact(pit.point, up, prefab.color, probe.intensity, 'fill', true, 'soil');

  let line: string;
  if (!filled.cell) line = 'Filled the pit level · −1 Dirt.';
  else if (filled.startedGrassing) line = 'Filled in enough · −1 Dirt. Grass will slowly grow over this pit.';
  else if (filled.filledDirt < DIRT_TO_GRASS_OVER) {
    line = `Filled in · −1 Dirt. ${filled.filledDirt} of ${DIRT_TO_GRASS_OVER} Dirt before grass starts to grow.`;
  } else line = 'Filled in · −1 Dirt. Grass is growing over this pit.';
  swingSuccess(toolPrefabId, prefab.label, line);

  const depth = filled.cell?.depth ?? 0;
  const floor = shellAtDepth(depth);
  setToolTarget(filled.cell
    ? { ...pit, depth, shellId: floor?.id ?? pit.shellId, label: `${floor?.label ?? 'Ground'} (n=${floor?.n ?? 0}) · ${depth.toFixed(1)} m` }
    : null);
  return true;
}

export async function swingToolInAir(toolPrefabId: string, selfId?: string): Promise<boolean> {
  const prefab = getPrefab(toolPrefabId);
  if (!prefab) return false;
  if (await knifeAtShark(toolPrefabId, selfId)) return true;
  const reach = toolPrefabId.startsWith('tool_knife') ? 0.95 : toolPrefabId.startsWith('tool_bucket') ? 1.45 : 1.25;
  const swing = pointInFrontOfSelf(selfId, reach);
  if (!swing) {
    return true;
  }
  const probe = resolveSwingProbe(swing.point, swing.up, prefab.color, prefab.mass);
  emitTargetImpact(swing.point, swing.up, prefab.color, probe.intensity, 'air', false);
  return true;
}

export async function swingToolBackIntoWorld(toolPrefabId: string, selfId?: string): Promise<boolean> {
  const ok = await swingToolInAir(toolPrefabId, selfId);
  if (!ok) return false;
  return true;
}

/**
 * Put the held tool down on the ground just in front of the player, as a
 * new placement (fresh id, so it never collides with the tombstone left
 * when it was picked up). Village NPCs can then come and collect it (see
 * npc/npcTools). Tools equipped straight from the bar carry no real spot
 * of their own, so the player's position is the only sensible place.
 * Falls back to the original spot when the player has no body yet.
 */
export async function dropHeldToolOnGround(
  held: { prefabId: string; source: PlacementRecord },
  selfId?: string,
  /** Metres to the player's right, for what would be hidden straight ahead. */
  aside = 0,
): Promise<PlacementRecord> {
  const spot = pointInFrontOfSelf(selfId, 0.7);
  const ahead = aside && selfId ? facingForward(getBrainPhysics().getIntent(selfId)) : null;
  if (spot && ahead) {
    const u = spot.up;
    const right = [ahead[1] * u[2] - ahead[2] * u[1], ahead[2] * u[0] - ahead[0] * u[2], ahead[0] * u[1] - ahead[1] * u[0]];
    for (let i = 0; i < 3; i++) spot.point[i] += right[i] * aside;
  }
  if (spot) {
    const now = Date.now();
    const handle = placePrefabAtHit({
      hitPoint: spot.point,
      prefabId: held.prefabId,
      actorId: selfId ?? held.source.actorId,
      yaw: held.source.yaw ?? 0,
      noLabour: true,
      placementId: `drop:${held.prefabId}:${now.toString(36)}:${Math.floor(Math.random() * 1e6).toString(36)}`,
    });
    if (handle) return recordLocalPlacement(handle);
  }
  return recordLocalPlacement({ ...held.source, createdAt: Date.now() });
}

export async function consumeHeldToolDrop(target: PlacementRecord): Promise<void> {
  await removeLocalPlacement(target.placementId);
}