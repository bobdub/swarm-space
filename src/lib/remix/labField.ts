/**
 * labField — singleton seam between the Lab UI and the UQRC field engine.
 *
 * Every finished stroke stirs its material into the field (`stirLab`) and
 * lets it settle a few ticks; `readLab` says how lively the field is where a
 * material's elements sit, and `pigmentMixer` turns that into light. There is
 * no clock: the same strokes in the same order always give the same field.
 * The `Field` from `src/lib/uqrc/field.ts` is created on first access.
 *
 * INVARIANT — this module is the only place `/remix` may construct or
 * tick a `Field`. UI components never import `field.ts` directly, the
 * same way the Builder Bar never touches `field.axes`.
 */
import {
  createField,
  curvatureMap,
  inject,
  qScore,
  serializeField,
  step,
  textSites,
  type Field,
  type FieldSnapshot,
} from '@/lib/uqrc/field';
import { getLabMaterial, type LabMaterialId } from './labMaterials';
import type { FieldReading } from './pigmentMixer';

export interface LabFieldStats {
  ticks: number;
  qScore: number;
}

let _field: Field | null = null;
const _listeners = new Set<(s: LabFieldStats) => void>();

function ensureField(): Field {
  if (!_field) _field = createField();
  return _field;
}

export function getLabField(): Field {
  return ensureField();
}

export function getLabStats(): LabFieldStats {
  const f = ensureField();
  return { ticks: f.ticks, qScore: qScore(f) };
}

export function snapshotLab(): FieldSnapshot {
  return serializeField(ensureField());
}

export function subscribeLab(fn: (s: LabFieldStats) => void): () => void {
  _listeners.add(fn);
  fn(getLabStats());
  return () => { _listeners.delete(fn); };
}

/** Ticks the field settles after each stroke. */
const SETTLE_TICKS = 6;
/** Q and curvature at which a reading is about two thirds of the way to full. */
const LIVELY = 0.02;

/** Stir one stroke's material into a field: its elements, one axis each. */
function stir(f: Field, id: LabMaterialId, units: number): void {
  const amplitude = 0.3 * Math.min(1, 0.35 + units / 12);
  getLabMaterial(id).constituents.forEach((c, i) => inject(f, `${id} ${c.symbol}`, amplitude, i % f.axes.length));
  for (let i = 0; i < SETTLE_TICKS; i++) step(f);
}

function read(f: Field, id: LabMaterialId): FieldReading {
  const curve = curvatureMap(f);
  let local = 0, sites = 0;
  for (const c of getLabMaterial(id).constituents) for (const x of textSites(`${id} ${c.symbol}`, f.L)) { local += curve[x]; sites++; }
  const level = (v: number) => 1 - Math.exp(-v / LIVELY);
  return { q: level(qScore(f)), curvature: level(sites ? local / sites : 0) };
}

/** A finished stroke of `units` of a material changes the Lab field. */
export function stirLab(id: LabMaterialId, units: number): void {
  stir(ensureField(), id, units);
  for (const fn of _listeners) fn(getLabStats());
}

/** How lively the Lab field is where this material sits. */
export function readLab(id: LabMaterialId): FieldReading {
  return read(ensureField(), id);
}

/** Reset the Lab to a fresh `u(0)`. */
export function resetLab(): void {
  _field = createField();
  for (const fn of _listeners) fn(getLabStats());
}

/** Test seam — drop the singleton between unit tests. */
export function _disposeLabFieldForTest(): void {
  _field = null;
  _listeners.clear();
}

// ── Infinity's own field ─────────────────────────────────────────────────

/** A field of Infinity's own, settled around a topic and a choice of materials. */
export interface StudioField {
  q: number;
  /** How lively the field is where a material sits. */
  reading: (id: LabMaterialId) => FieldReading;
  /** Which way the field leans a line at a place on the paper (both 0..1), about -1..1. */
  lean: (x: number, y: number) => number;
}

/** Ticks Infinity's field is smoothed before it paints. */
const STUDIO_TICKS = 40;

export function openStudioField(topic: string, materials: Partial<Record<LabMaterialId, number>>): StudioField {
  const f = createField();
  inject(f, topic, 0.8, 0);
  // The same words read backwards fall elsewhere, so up and down differ from left and right.
  inject(f, [...topic].reverse().join(''), 0.8, 1);
  for (const [id, share] of Object.entries(materials) as [LabMaterialId, number][]) if (share > 0) stir(f, id, share * 12);
  for (let i = 0; i < STUDIO_TICKS; i++) step(f);
  // A few words touch few places on the ring; widen them until they reach across the paper.
  const wide = (u: Float32Array) => {
    const out = new Float32Array(f.L);
    let top = 1e-6;
    for (let x = 0; x < f.L; x++) {
      for (let d = -24; d <= 24; d++) out[x] += u[(x + d + f.L) % f.L] * (1 - Math.abs(d) / 25);
      top = Math.max(top, Math.abs(out[x]));
    }
    return out.map((v) => v / top);
  };
  const across = wide(f.axes[0]), down = wide(f.axes[1]);
  const site = (v: number) => Math.max(0, Math.min(f.L - 1, Math.floor(v * f.L)));
  return {
    q: qScore(f),
    reading: (id) => read(f, id),
    lean: (x, y) => (across[site(x)] - down[site(y)]) / 2,
  };
}
