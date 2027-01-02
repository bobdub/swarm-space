/**
 * pubAnchors — runtime registry of interactable pub furniture.
 *
 * The bar prefab registers each interactable piece by the BuilderBlock
 * bodyId it already owns; the proximity hook resolves live world
 * positions through `blockWorldPos` so anchors move with the Earth like
 * everything else. Tag strings are the contract with
 * `src/lib/world/barInteractions.ts`.
 */

import { getBuilderBlockEngine, blockWorldPos } from '@/lib/brain/builderBlockEngine';
import { upAt } from '@/lib/brain/worldGround';
import { findBarInteractionByTag, INTERACT_RADIUS_M, type BarInteraction } from './barInteractions';


export interface PubAnchor {
  /** Unique key for this anchor instance. */
  key: string;
  /** Anchor tag from BAR_INTERACTIONS. */
  tag: string;
  /** BuilderBlock bodyId whose live world position this anchor tracks. */
  bodyId: string;
  /** Table this anchor opens, when the interaction is a game. */
  tableId?: string;
}

const anchors = new Map<string, PubAnchor>();

export function registerPubAnchor(anchor: PubAnchor): () => void {
  anchors.set(anchor.key, anchor);
  return () => { anchors.delete(anchor.key); };
}

export function listPubAnchors(): PubAnchor[] {
  return [...anchors.values()];
}

export interface NearbyAnchor {
  anchor: PubAnchor;
  interaction: BarInteraction;
  distance: number;
}

/**
 * Closest anchor to `pos` that is inside its own activation radius and
 * whose interaction has graduated from `planned`.
 */
export function findNearbyAnchor(
  pos: [number, number, number] | null,
  tableId?: string | null,
): NearbyAnchor | null {
  if (!pos) return null;
  const engine = getBuilderBlockEngine();
  // Local "up" so a wall-mounted dartboard is judged by how close you
  // stand to the wall, not by the 1.7 m it hangs above your feet.
  const [ux, uy, uz] = upAt(pos);
  let best: NearbyAnchor | null = null;
  for (const anchor of anchors.values()) {
    // Once a game is open, measure against that game's own anchor rather
    // than whichever nearby furniture happens to be closest. Otherwise a
    // card table beside the dartboard can falsely look like walking away.
    if (tableId && anchor.tableId !== tableId) continue;
    const interaction = findBarInteractionByTag(anchor.tag);
    if (!interaction || interaction.status === 'planned') continue;
    if (interaction.beside && !tableId) continue;
    const block = engine.getBlock(anchor.bodyId);
    if (!block) continue;
    const wp = blockWorldPos(block);
    const dx = wp[0] - pos[0];
    const dy = wp[1] - pos[1];
    const dz = wp[2] - pos[2];
    const vert = dx * ux + dy * uy + dz * uz;
    const horiz = Math.max(0, Math.hypot(dx, dy, dz) ** 2 - vert * vert) ** 0.5;
    const radius = interaction.radiusM || INTERACT_RADIUS_M;
    if (horiz > radius || Math.abs(vert) > 3) continue;
    if (!best || horiz < best.distance) best = { anchor, interaction, distance: horiz };
  }
  return best;
}


// ── Seat anchors ────────────────────────────────────────────────────
// Physical stools bound to a table. Sitting teleports the avatar onto
// the stool body so every peer sees them at the table.

export interface PubSeatAnchor {
  tableId: string;
  /** Stable seat index around the table. */
  index: number;
  /** BuilderBlock bodyId of the stool. */
  bodyId: string;
  /** Stool height in metres (used to lift the avatar onto the seat). */
  height: number;
}

const seatAnchors = new Map<string, PubSeatAnchor>();

function seatKey(tableId: string, index: number) {
  return `${tableId}#${index}`;
}

export function registerPubSeatAnchor(seat: PubSeatAnchor): () => void {
  const key = seatKey(seat.tableId, seat.index);
  seatAnchors.set(key, seat);
  return () => { seatAnchors.delete(key); };
}

export function listPubSeatAnchors(tableId: string): PubSeatAnchor[] {
  return [...seatAnchors.values()]
    .filter((s) => s.tableId === tableId)
    .sort((a, b) => a.index - b.index);
}

/** Live world position of the seating surface of a stool, or null. */
export function pubSeatWorldPos(
  tableId: string,
  index: number,
): [number, number, number] | null {
  const seats = listPubSeatAnchors(tableId);
  if (seats.length === 0) return null;
  const seat = seats[((index % seats.length) + seats.length) % seats.length];
  const block = getBuilderBlockEngine().getBlock(seat.bodyId);
  if (!block) return null;
  const wp = blockWorldPos(block);
  const up = upAt(wp);
  const lift = seat.height / 2 + 0.9; // stool top + torso centre
  return [
    wp[0] + up[0] * lift,
    wp[1] + up[1] * lift,
    wp[2] + up[2] * lift,
  ];
}
