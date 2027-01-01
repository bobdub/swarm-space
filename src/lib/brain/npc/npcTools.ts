/**
 * npcTools — village NPCs collect tools players dropped, and use them.
 *
 * A tool lying on the ground is a world placement of a holdable tool
 * prefab. An NPC that does not own that kind of tool yet goes and gets it,
 * wherever on the Earth it lies, on land or in the sea (`npcTravel.ts`), and
 * picks it up; the pickup is a shared fact (droppedToolsStore), so only one
 * NPC across all peers ends up with it. Tools on another world stay there,
 * and what is in a chest, a shop or the Lab is not on the ground and is never
 * looked at. From then on the NPC carries
 * it and works with it (see wetWork: an axe fells more wood, a knife
 * dresses more game, a bucket carries more water, a rod lands more fish).
 *
 * When every NPC already owns that kind, nobody wants the tool, so it
 * vanishes one minute after it was dropped — for this device and, through
 * the same fact, for every peer, which then stop seeding it.
 *
 * Positions use the village tangent plane (tx along the anchor's right,
 * tz along its forward), the same frame NPCs and resource sites use, or
 * the plane of the land-grid face they are on when far off.
 */
import { recordPoseAt } from '@/lib/brain/recordSky';
import { worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { VILLAGE_SHARK_ROD_ID } from '@/lib/brain/sea/rodCraft';
import { getTool, getToolAny } from '@/lib/brain/toolCatalog';
import { isUnicycle } from '@/lib/brain/unicycle';
import { FIRE_PIT_ID, getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { listPlacements, type PlacementRecord } from '@/lib/world/worldPlacementsStore';
import {
  getDroppedToolFact,
  recordDroppedToolFact,
  toolsOwnedByNpc,
  UNWANTED_TOOL_TTL_MS,
} from '@/lib/world/droppedToolsStore';
import type { Npc } from './npcTypes';
import { isInVent, metresBetween, spotAt, type EarthSpot } from './npcTravel';

/** What a tool is for, as far as village work is concerned. */
export type NpcToolKind =
  | 'chop' | 'whittle' | 'dig' | 'mine' | 'carry' | 'fish'
  /** A sickle forged in the Lab: cuts grass and brings in the garden. */
  | 'reap'
  /** The Boundary Marker: carried as a flag on a walk. Claiming land stays the players' own. */
  | 'mark'
  /** The unicycle, ridden wherever it walks. */
  | 'ride';

/** Inside this distance the NPC is close enough to pick the tool up. */
export const TOOL_PICKUP_RADIUS_M = 1.2;

export interface LooseTool {
  placementId: string;
  prefabId: string;
  universeKey: string;
  kind: NpcToolKind;
  /** What a villager must lack to want it (`ownedNeeds`). */
  need: string;
  createdAt: number;
  /** Where it lies, or null when nobody can get to it. */
  at: EarthSpot | null;
}

/**
 * The kind of a holdable tool prefab, or null for anything NPCs leave
 * alone (the fire pit is built, not carried, and blocks are not tools).
 */
export function toolKindOf(prefabId: string): NpcToolKind | null {
  if (prefabId === FIRE_PIT_ID) return null;
  if (prefabId === VILLAGE_SHARK_ROD_ID) return 'fish';
  if (isUnicycle(prefabId)) return 'ride';
  const tool = getToolAny(prefabId);
  if (tool) {
    if (tool.actionKind === 'claim') return 'mark';
    if (tool.actionKind === 'gather') return 'reap';
    return tool.actionKind;
  }
  if (prefabId.startsWith('tool_bucket')) return 'carry';
  return null;
}

/** Out of the ordinary: made in the Lab, or the Prospector's Pick. */
export function isSpecialTool(prefabId: string): boolean {
  const tool = getToolAny(prefabId);
  return !!tool && (!getTool(prefabId) || !!tool.oreVeins);
}

/** What having this tool answers: a villager with a plain axe still wants one made in the Lab. */
const needOf = (prefabId: string, kind: NpcToolKind): string => (isSpecialTool(prefabId) ? `special:${kind}` : kind);

function localNormalOf(rec: PlacementRecord): Vec3 | null {
  if (rec.localNormal) return rec.localNormal;
  try {
    return worldPosToLocalNormal(rec.hitPoint, recordPoseAt(rec.placedAtPoseTime ?? 0));
  } catch {
    return null;
  }
}

/** Tools lying on the ground in the current Brain that nobody has taken. */
export function listLooseTools(): LooseTool[] {
  const out: LooseTool[] = [];
  for (const rec of listPlacements()) {
    const kind = toolKindOf(rec.prefabId);
    if (!kind || getPrefab(rec.prefabId) === undefined) continue;
    if (rec.world || getDroppedToolFact(rec.placementId)) continue; // nobody of the village goes to another world for a tool
    const n = localNormalOf(rec);
    out.push({
      placementId: rec.placementId,
      prefabId: rec.prefabId,
      universeKey: rec.universeKey || 'global',
      kind,
      need: needOf(rec.prefabId, kind),
      createdAt: rec.createdAt,
      at: n && !isInVent(n) ? spotAt(n) : null,
    });
  }
  return out;
}

/** Kinds of tool this NPC owns. */
export function ownedToolKinds(npcName: string): Set<NpcToolKind> {
  const out = new Set<NpcToolKind>();
  for (const prefabId of toolsOwnedByNpc(npcName)) {
    const kind = toolKindOf(prefabId);
    if (kind) out.add(kind);
  }
  return out;
}

/** What this NPC no longer wants: every kind it owns, and every kind it owns a special one of. */
export function ownedNeeds(npcName: string): Set<string> {
  const out = new Set<string>();
  for (const prefabId of toolsOwnedByNpc(npcName)) {
    const kind = toolKindOf(prefabId);
    if (kind) out.add(kind).add(needOf(prefabId, kind));
  }
  return out;
}

/** The first of `kinds` that `owned` (prefab ids) has a tool for, a special one before a plain one. */
export function toolFor(owned: readonly string[], kinds: readonly NpcToolKind[]): string | null {
  for (const kind of kinds) {
    const mine = owned.filter((id) => toolKindOf(id) === kind);
    if (mine.length > 0) return mine.find(isSpecialTool) ?? mine[0];
  }
  return null;
}

/**
 * The nearest loose tool this NPC wants: one it has nothing like yet,
 * lying where it can get to, and not already being fetched by another NPC
 * on this device. Pure; the caller supplies the claims.
 */
export function pickToolToFetch(
  npc: EarthSpot,
  tools: LooseTool[],
  owned: ReadonlySet<string>,
  takenByOthers: ReadonlySet<string>,
): LooseTool | null {
  let best: LooseTool | null = null;
  let bestD = Infinity;
  for (const t of tools) {
    if (!t.at) continue;
    if (owned.has(t.need)) continue;
    if (takenByOthers.has(t.placementId)) continue;
    const d = metresBetween(t.at, npc);
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}

/**
 * Loose tools nobody wants: every NPC in `roster` already owns that kind
 * and the tool has lain for a minute. A unicycle stays where it was left,
 * since its rider may come back for it. An empty roster wants everything
 * (the village may just not have booted yet), so nothing vanishes.
 */
export function unwantedTools(
  tools: LooseTool[],
  roster: Array<Pick<Npc, 'name'>>,
  ownedFor: (npcName: string) => ReadonlySet<string>,
  now: number,
): LooseTool[] {
  if (roster.length === 0) return [];
  const owned = roster.map((n) => ownedFor(n.name));
  return tools.filter((t) => t.kind !== 'ride'
    && now - t.createdAt >= UNWANTED_TOOL_TTL_MS && owned.every((set) => set.has(t.need)));
}

/**
 * Pick the tool up for `npc`. Returns true when this NPC holds it now;
 * false when another NPC (here or on a peer) got there first, or it had
 * already vanished.
 */
export function pickUpTool(npc: Pick<Npc, 'name'>, tool: LooseTool, by: string, now = Date.now()): boolean {
  const standing = recordDroppedToolFact({
    placementId: tool.placementId,
    prefabId: tool.prefabId,
    universeKey: tool.universeKey,
    outcome: 'pickup',
    npcName: npc.name,
    by,
    at: now,
  }, now);
  return standing?.outcome === 'pickup' && standing.npcName === npc.name;
}

/**
 * Let unwanted tools vanish. The fact is stamped one minute after the
 * drop, so every peer that decides the same records the same moment.
 */
export function vanishUnwantedTools(
  tools: LooseTool[],
  roster: Array<Pick<Npc, 'name'>>,
  by: string,
  now = Date.now(),
): number {
  let n = 0;
  for (const t of unwantedTools(tools, roster, ownedNeeds, now)) {
    const standing = recordDroppedToolFact({
      placementId: t.placementId,
      prefabId: t.prefabId,
      universeKey: t.universeKey,
      outcome: 'vanish',
      by,
      at: t.createdAt + UNWANTED_TOOL_TTL_MS,
    }, now);
    if (standing?.outcome === 'vanish') n += 1;
  }
  return n;
}
