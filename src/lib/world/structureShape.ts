/**
 * structureShape — the walk-in buildings (User House, Blank Bar) as plain
 * geometry, in one place, so what is drawn, what is solid, where art hangs
 * and what land a building needs can never drift apart.
 *
 * Site frame, metres: r = right, f = forward, u = up from the floor. The
 * door is always in the −f (front) wall, like the village bar's. Renderers
 * draw in the block frame, whose +x is the site's LEFT (x = −r) and whose
 * +z is forward (see `blockFrame.ts`).
 */
import { BLANK_BAR_ID, JETTY_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { BAR_HALF_D_M, BAR_HALF_W_M } from '@/lib/brain/barSite';

export interface BuildingShape {
  prefabId: string;
  /** Half the outside width (r) and depth (f). */
  halfW: number;
  halfD: number;
  wallH: number;
  wallT: number;
  doorHalf: number;
  doorH: number;
  /** Longest single art panel; a longer wall is split into bays. */
  bayM: number;
  /** Steepest ground (highest minus lowest point, m) it can stand on. */
  maxDropM: number;
  /** Too small for the camera behind you: inside, you see through your own eyes. */
  closeUp?: boolean;
}

const HOUSE: BuildingShape = {
  prefabId: USER_HOUSE_ID,
  halfW: 3, halfD: 3, wallH: 2.7, wallT: 0.25,
  doorHalf: 0.65, doorH: 2.15, bayM: 6, maxDropM: 1.2, closeUp: true,
};

const BAR: BuildingShape = {
  prefabId: BLANK_BAR_ID,
  halfW: BAR_HALF_W_M, halfD: BAR_HALF_D_M, wallH: 4, wallT: 0.5,
  doorHalf: 1.4, doorH: 3.2, bayM: 8, maxDropM: 1.8,
};

export function isStructure(prefabId: string | null | undefined): boolean {
  return prefabId === USER_HOUSE_ID || prefabId === BLANK_BAR_ID || prefabId === JETTY_ID;
}

/** The walls and door of a walk-in building, or null (a jetty has none). */
export function buildingShape(prefabId: string): BuildingShape | null {
  if (prefabId === USER_HOUSE_ID) return HOUSE;
  if (prefabId === BLANK_BAR_ID) return BAR;
  return null;
}

/** The floor stands this far above the highest ground under it. */
export const FLOOR_RISE_M = 0.12;

// ── Exterior art panels ─────────────────────────────────────────────────

export interface WallPanel {
  /** Stable id, part of the saved record: never rename. */
  slot: string;
  label: string;
  /** Middle of the panel on the outside face. */
  r: number;
  f: number;
  /** Outward direction. */
  or: -1 | 0 | 1;
  of: -1 | 0 | 1;
  width: number;
  height: number;
}

const panelCache = new Map<string, WallPanel[]>();

/** Every stretch of outside wall that can carry a post, door excluded. */
export function exteriorPanels(prefabId: string): WallPanel[] {
  const cached = panelCache.get(prefabId);
  if (cached) return cached;
  const s = buildingShape(prefabId);
  const out: WallPanel[] = [];
  if (s) {
    const strip = (side: string, name: string, from: number, to: number, at: (a: number) => Pick<WallPanel, 'r' | 'f' | 'or' | 'of'>) => {
      const count = Math.max(1, Math.ceil((to - from) / s.bayM - 1e-6));
      const width = (to - from) / count;
      for (let i = 0; i < count; i++) {
        out.push({
          slot: count === 1 ? side : `${side}-${i + 1}`,
          label: count === 1 ? name : `${name} (part ${i + 1})`,
          ...at(from + width * (i + 0.5)),
          width,
          height: s.wallH,
        });
      }
    };
    const { halfW: w, halfD: d, doorHalf } = s;
    strip('front-left', 'front wall, left of the door', -w, -doorHalf, (a) => ({ r: a, f: -d, or: 0, of: -1 }));
    strip('front-right', 'front wall, right of the door', doorHalf, w, (a) => ({ r: a, f: -d, or: 0, of: -1 }));
    strip('back', 'back wall', -w, w, (a) => ({ r: a, f: d, or: 0, of: 1 }));
    strip('left', 'left wall', -d, d, (a) => ({ r: -w, f: a, or: -1, of: 0 }));
    strip('right', 'right wall', -d, d, (a) => ({ r: w, f: a, or: 1, of: 0 }));
  }
  panelCache.set(prefabId, out);
  return out;
}

const insideCache = new Map<string, WallPanel[]>();

/** The same stretches of wall seen from the room, for Lab pictures only. */
export function interiorPanels(prefabId: string): WallPanel[] {
  const cached = insideCache.get(prefabId);
  if (cached) return cached;
  const s = buildingShape(prefabId);
  const out = !s ? [] : exteriorPanels(prefabId).map((p): WallPanel => {
    // Walls meet at the corners, so an end panel loses the crossing wall's thickness.
    const half = p.of ? s.halfW : s.halfD;
    const along = p.of ? p.r : p.f;
    const from = Math.max(along - p.width / 2, -half + s.wallT);
    const to = Math.min(along + p.width / 2, half - s.wallT);
    const mid = (from + to) / 2;
    const face = s.wallT + 0.015;
    return {
      slot: `in-${p.slot}`,
      label: `inside of the ${p.label}`,
      r: p.of ? mid : p.r - p.or * face,
      f: p.of ? p.f - p.of * face : mid,
      or: -p.or as WallPanel['or'],
      of: -p.of as WallPanel['of'],
      width: to - from,
      height: p.height,
    };
  });
  insideCache.set(prefabId, out);
  return out;
}

export function isInteriorSlot(slot: string): boolean {
  return slot.startsWith('in-');
}

/** Any panel of a building, outside or in. */
export function wallPanel(prefabId: string, slot: string): WallPanel | null {
  return (isInteriorSlot(slot) ? interiorPanels(prefabId) : exteriorPanels(prefabId))
    .find((p) => p.slot === slot) ?? null;
}

/** Turns a panel's art (local +Z) to face out of its wall, in the block frame. */
export function panelYaw(p: Pick<WallPanel, 'or' | 'of'>): number {
  // Block frame: +x is −r, +z is +f.
  return Math.atan2(-p.or, p.of);
}

/** The id a post pinned to one wall of a building is filed under. */
export function wallArtKey(placementId: string, slot: string): string {
  return `${placementId}#${slot}`;
}

// ── Solid boxes ─────────────────────────────────────────────────────────

/** An upright solid box in the site frame, from the floor up to `top`. */
export interface SolidBox { r0: number; r1: number; f0: number; f1: number; top: number }

/** The walls as solid boxes, with the doorway left open. */
export function wallBoxes(s: BuildingShape): SolidBox[] {
  const { halfW: w, halfD: d, wallT: t, doorHalf, wallH: top } = s;
  return [
    { r0: -w, r1: w, f0: d - t, f1: d, top },
    { r0: -w, r1: -doorHalf, f0: -d, f1: -d + t, top },
    { r0: doorHalf, r1: w, f0: -d, f1: -d + t, top },
    { r0: -w, r1: -w + t, f0: -d + t, f1: d - t, top },
    { r0: w - t, r1: w, f0: -d + t, f1: d - t, top },
  ];
}

/** House furniture: a bed, a table and a stove, along the walls. */
export const HOUSE_BED = { r: -1.75, f: 1.55, w: 1.4, d: 2.1, h: 0.5 } as const;
export const HOUSE_TABLE = { r: 1.9, f: -0.4, w: 1.0, d: 1.4, h: 0.75 } as const;
export const HOUSE_STOVE = { r: 2.05, f: 2.05, w: 0.9, d: 0.9, h: 1.0 } as const;

/** What stands on the floor and stops a walker, besides the walls. */
export function furnitureBoxes(prefabId: string): SolidBox[] {
  if (prefabId === USER_HOUSE_ID) {
    return [HOUSE_BED, HOUSE_TABLE, HOUSE_STOVE].map((b) => ({
      r0: b.r - b.w / 2, r1: b.r + b.w / 2, f0: b.f - b.d / 2, f1: b.f + b.d / 2, top: b.h,
    }));
  }
  if (prefabId === BLANK_BAR_ID) {
    // The counter, as in the village bar (10 × 1 m, 2.5 m off the back wall).
    const f = BAR.halfD - 2.5;
    return [{ r0: -5, r1: 5, f0: f - 0.5, f1: f + 0.5, top: 1.1 }];
  }
  return [];
}
