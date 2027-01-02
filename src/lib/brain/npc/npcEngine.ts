/**
 * npcEngine — singleton API surface for NPC lifecycle.
 *
 * SCAFFOLD STAGE — exposes spawn / despawn / step but does NOT register
 * any timer or auto-run. Boot wiring (8 Hz step loop, body rendering,
 * field sampling bridge) lands in the follow-up patch, mirroring the
 * weighted-coin scheduler discipline.
 *
 * Invariants:
 *   - Only this module places NPC body blocks via builderBlockEngine.
 *   - Never writes field.axes / body.pos / pin templates directly.
 *   - Population cap and personality uniqueness enforced via npcRegistry.
 */
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { reseedUntilUnique, seedFromString } from './personalitySeed';
import { buildNpcBodyGraph } from './npcBody';
import { initChemistry, clearChemistry } from './npcChemistry';
import { resolveLocalAnchorId } from './localAnchor';
import { npcIdForName } from './npcIdentity';
import { VILLAGE_CENTRE } from './villageSite';
import { faceAnchor } from './npcTravel';
import {
  isSeedUnique,
  register,
  unregister,
  update,
  getNpc,
  listNpcs,
  npcCount,
  subscribe as subscribeRegistry,
} from './npcRegistry';
import type { Npc, NpcSex, PersonalitySeed } from './npcTypes';

function seedOffset(id: string): { tx: number; tz: number } {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const a = ((h >>> 0) / 0x100000000) * Math.PI * 2;
  const r = 6 + (((h >>> 16) & 0xffff) / 0xffff) * 6;
  return { tx: VILLAGE_CENTRE.tx + Math.cos(a) * r, tz: VILLAGE_CENTRE.tz + Math.sin(a) * r };
}

/** What a villager's body is glued to: the village, or the face it is on when far off. */
const bodyAnchor = (npc: Npc): string => (npc.face ? faceAnchor(npc.face) : npc.anchorPeerId);

function syncNpcBlocks(npc: Npc): void {
  const engine = getBuilderBlockEngine();
  const anchorPeerId = bodyAnchor(npc);
  const up = npc.up ?? 0;
  for (const slot of npc.body) {
    const id = `${npc.id}:${slot.kind}`;
    // The 8 Hz heartbeat syncs every slot of every NPC. Skip slots whose
    // block already matches, so a standing NPC neither touches the support
    // lattice nor fires an `upgrade` event to every engine listener.
    const current = engine.getBlock(id);
    if (current
      && current.anchorPeerId === anchorPeerId
      && current.rightOffset === npc.tx + slot.rightOffset
      && current.forwardOffset === npc.tz + slot.forwardOffset
      && current.upOffset === slot.upOffset + up
      && current.yaw === slot.yaw
      && current.meta.npcId === npc.id
      && current.meta.compoundName === slot.compoundName
      && current.meta.constituents === slot.constituents
      && current.meta.npcName === npc.name
      && current.meta.npcSex === npc.sex
      && current.meta.slotKind === slot.kind) continue;
    engine.upgradeBlock(id, {
      // Only when it changes: naming it makes the engine pin the block anew.
      ...(current?.anchorPeerId === anchorPeerId ? null : { anchorPeerId }),
      rightOffset: npc.tx + slot.rightOffset,
      forwardOffset: npc.tz + slot.forwardOffset,
      upOffset: slot.upOffset + up,
      yaw: slot.yaw,
      meta: {
        npcId: npc.id,
        compoundName: slot.compoundName,
        constituents: slot.constituents,
        npcName: npc.name,
        npcSex: npc.sex,
        slotKind: slot.kind,
      },
    });
  }
}


export interface SpawnArgs {
  /** Display name. */
  name: string;
  sex: NpcSex;
  /** Earth-local anchor where the body-graph is glued. */
  anchorPeerId: string;
  /** Optional tangent-plane spawn offset relative to the anchor, metres. */
  tx?: number;
  /** Optional tangent-plane spawn offset relative to the anchor, metres. */
  tz?: number;
  /** Either a base string (will be seeded + uniqueness-rerolled) or a precomputed seed. */
  seed: string | PersonalitySeed;
  /** Brain-years already lived, when restoring a saved villager. New births start at 0. */
  ageYears?: number;
  /** Original birth time (ISO), when restoring a saved villager. */
  bornAt?: string;
  /** Home plot it already had, when restoring a saved villager. */
  homePlot?: number;
}

export type SpawnResult =
  | { ok: true; npc: Npc }
  | { ok: false; reason: 'cap-reached' | 'duplicate-personality' | 'duplicate-id' };

/**
 * Spawn a new NPC. Its id comes from its name (`npcIdForName`), so the
 * same villager has the same id on every device. Routes every body slot through
 * `BuilderBlockEngine.placeBlock` — same path used by trees and
 * habitats. No field writes happen here.
 */
export function spawnNpc(args: SpawnArgs): SpawnResult {
  const anchorPeerId = resolveLocalAnchorId(args.anchorPeerId);
  const baseSeed = typeof args.seed === 'string'
    ? reseedUntilUnique(args.seed, isSeedUnique)
    : args.seed;

  const id = npcIdForName(args.name);
  const body = buildNpcBodyGraph(baseSeed);
  const offset = (typeof args.tx === 'number' && typeof args.tz === 'number')
    ? { tx: args.tx, tz: args.tz }
    : seedOffset(id);
  const npc: Npc = {
    id,
    name: args.name,
    sex: args.sex,
    seed: baseSeed,
    anchorPeerId,
    tx: offset.tx,
    tz: offset.tz,
    body,
    skills: {},
    ageYears: typeof args.ageYears === 'number' && Number.isFinite(args.ageYears) && args.ageYears > 0
      ? args.ageYears
      : 0,
    bornAt: args.bornAt ?? new Date().toISOString(),
    homePlot: args.homePlot,
  };

  const result = register(npc);
  if (!result.ok) return result;

  // Phase 8 — derive chemistry composition + start an empty inventory.
  initChemistry(npc);

  // Place body slots through the builder engine — the only sanctioned
  // world-mutation path for any block (mirrors wetWorkGrowth).
  const engine = getBuilderBlockEngine();
  for (const slot of body) {
    engine.placeBlock({
      id: `${id}:${slot.kind}`,
      kind: `npc:${slot.kind}`,
      anchorPeerId,
      rightOffset: npc.tx + slot.rightOffset,
      forwardOffset: npc.tz + slot.forwardOffset,
        upOffset: slot.upOffset,
      yaw: slot.yaw,
      mass: slot.mass,
      basin: slot.basin,
      meta: {
        npcId: id,
        compoundName: slot.compoundName,
        constituents: slot.constituents,
        npcName: npc.name,
        npcSex: npc.sex,
        slotKind: slot.kind,
      },
    });
  }

  return { ok: true, npc };
}

/** Despawn — remove every body slot block, unregister the NPC. */
export function despawnNpc(id: string): boolean {
  const npc = getNpc(id);
  if (!npc) return false;
  const engine = getBuilderBlockEngine();
  for (const slot of npc.body) {
    engine.removeBlock(`${id}:${slot.kind}`);
  }
  clearChemistry(id);
  return unregister(id);
}

/**
 * Engine step — placeholder for the future 8 Hz tick.
 *
 * In the boot patch this will:
 *   1. age every NPC by `dtSeconds / brainYearSeconds`
 *   2. sample drive signals around each body
 *   3. update relational edges + skills
 *   4. issue `upgradeBlock` calls for posture changes
 * Today it is a no-op so the API surface is stable.
 */
export function step(_dtSeconds: number): void {
  // intentional no-op in scaffold
}

export function syncNpcBodyBlocks(npc: Npc): void {
  syncNpcBlocks(npc);
}

export function reanchorNpc(npcId: string, anchorPeerId: string): boolean {
  const npc = getNpc(npcId);
  if (!npc) return false;
  if (npc.anchorPeerId === anchorPeerId) return true;
  const next: Npc = { ...npc, anchorPeerId };
  update(next);
  const engine = getBuilderBlockEngine();
  for (const slot of next.body) {
    engine.upgradeBlock(`${npcId}:${slot.kind}`, {
      anchorPeerId: bodyAnchor(next),
      rightOffset: next.tx + slot.rightOffset,
      forwardOffset: next.tz + slot.forwardOffset,
      upOffset: slot.upOffset + (next.up ?? 0),
      yaw: slot.yaw,
      meta: {
        npcId: npcId,
        compoundName: slot.compoundName,
        constituents: slot.constituents,
        npcName: next.name,
        npcSex: next.sex,
        slotKind: slot.kind,
      },
    });
  }
  return true;
}

// Re-export read API so consumers don't reach into the registry directly.
export { getNpc, listNpcs, npcCount };

/** Subscribe to registry changes (spawn / despawn / update). */
export function subscribe(fn: (list: Npc[]) => void): () => void {
  return subscribeRegistry(fn);
}

/** Convenience: build a deterministic seed without spawning. */
export function previewSeed(baseString: string): PersonalitySeed {
  return seedFromString(baseString);
}