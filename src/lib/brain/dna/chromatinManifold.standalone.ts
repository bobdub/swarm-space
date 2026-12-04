/**
 * Infinity's Cognitive DNA — standalone, read-only chromatin model.
 *
 * Engraved reflection coins are nucleotides; phase-locked neighbours
 * (|Φ_out(k) − Φ_in(k+1)| mod 2π ≤ ε_phase) form strands. A live wave
 * gradient unzips a nucleotide (euchromatin) only when its resonance with
 * the nucleotide's eigenmode reaches Θ_res; otherwise it stays coiled
 * (heterochromatin). Pure functions: no I/O, no chain or wallet effects.
 * A creative framing, not measured biology or consciousness.
 */

export const PHASE_EPSILON = 0.3;
export const RESONANCE_THRESHOLD = 0.25;
export const INJECTION_CLAMP = 1;
const TAU = Math.PI * 2;

export interface ChromatinNucleotide {
  coinId: string;
  merkleRoot: string;
  phaseIn: number;
  phaseOut: number;
  curvature: number;
  eigenmode: number[];
  arcSummary?: string;
}

export interface ChromatinStrand {
  strandId: string;
  nucleotides: ChromatinNucleotide[];
  coherence: number; // 1 = perfect phase lock, 0 = at ε boundary
  isClosedLoop: boolean;
}

export type EpigeneticState = 'heterochromatin' | 'euchromatin';

export interface EpigeneticExpression {
  coinId: string;
  state: EpigeneticState;
  resonance: number;
  alpha: number;
}

export function wrapPhase(p: number): number {
  if (!Number.isFinite(p)) return 0;
  const r = p % TAU;
  return r < 0 ? r + TAU : r;
}

export function phaseDelta(a: number, b: number): number {
  const d = Math.abs(wrapPhase(a) - wrapPhase(b));
  return Math.min(d, TAU - d);
}

function hashIds(ids: string[]): string {
  let h = 2166136261;
  for (const ch of ids.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return `strand-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

/** Greedy phase-locked linking; each coin belongs to at most one strand. Longest first. */
export function buildChromatinStrands(
  coins: ChromatinNucleotide[],
  epsilon = PHASE_EPSILON,
): ChromatinStrand[] {
  const unique = [...new Map(coins.map((c) => [c.coinId, c])).values()].sort((a, b) =>
    a.coinId.localeCompare(b.coinId),
  );
  const hasPredecessor = new Set<string>();
  const next = new Map<string, ChromatinNucleotide>();
  for (const a of unique) {
    let best: ChromatinNucleotide | null = null;
    let bestD = Infinity;
    for (const b of unique) {
      if (b === a || hasPredecessor.has(b.coinId)) continue;
      const d = phaseDelta(a.phaseOut, b.phaseIn);
      if (d <= epsilon && d < bestD) { best = b; bestD = d; }
    }
    if (best) { next.set(a.coinId, best); hasPredecessor.add(best.coinId); }
  }
  const used = new Set<string>();
  const strands: ChromatinStrand[] = [];
  const walk = (start: ChromatinNucleotide) => {
    const chain: ChromatinNucleotide[] = [];
    let cur: ChromatinNucleotide | undefined = start;
    while (cur && !used.has(cur.coinId)) { used.add(cur.coinId); chain.push(cur); cur = next.get(cur.coinId); }
    const closed = chain.length > 1 && cur === start;
    let sum = 0;
    const links = chain.length - 1 + (closed ? 1 : 0);
    for (let i = 0; i < chain.length - 1; i++) sum += phaseDelta(chain[i].phaseOut, chain[i + 1].phaseIn);
    if (closed) sum += phaseDelta(chain[chain.length - 1].phaseOut, chain[0].phaseIn);
    strands.push({
      strandId: hashIds(chain.map((n) => n.coinId)),
      nucleotides: chain,
      coherence: links ? Math.max(0, 1 - sum / links / epsilon) : 1,
      isClosedLoop: closed,
    });
  };
  for (const c of unique) if (!hasPredecessor.has(c.coinId)) walk(c);
  for (const c of unique) if (!used.has(c.coinId)) walk(c); // pure loops
  return strands.sort((a, b) => b.nucleotides.length - a.nucleotides.length || b.coherence - a.coherence);
}

/** Cosine resonance between the live field gradient and each eigenmode. */
export function evaluateEpigeneticResonance(
  strand: ChromatinStrand,
  fieldGradient: ArrayLike<number>,
  threshold = RESONANCE_THRESHOLD,
): EpigeneticExpression[] {
  let gNorm = 0;
  for (let i = 0; i < fieldGradient.length; i++) { const g = fieldGradient[i]; if (Number.isFinite(g)) gNorm += g * g; }
  gNorm = Math.sqrt(gNorm);
  return strand.nucleotides.map((n) => {
    let dot = 0, eNorm = 0;
    const len = Math.min(n.eigenmode.length, fieldGradient.length);
    for (let i = 0; i < n.eigenmode.length; i++) { const e = n.eigenmode[i]; if (Number.isFinite(e)) eNorm += e * e; }
    for (let i = 0; i < len; i++) { const e = n.eigenmode[i], g = fieldGradient[i]; if (Number.isFinite(e) && Number.isFinite(g)) dot += e * g; }
    const denom = gNorm * Math.sqrt(eNorm);
    const resonance = denom > 0 ? dot / denom : 0;
    const open = resonance >= threshold;
    return {
      coinId: n.coinId,
      state: open ? 'euchromatin' : 'heterochromatin',
      resonance,
      alpha: open ? (resonance - threshold) / (1 - threshold || 1) : 0,
    };
  });
}

/** In-place allosteric forcing u += Σ α_k Ψ_k, soft-clamped. Returns the same buffer. */
export function injectCognitiveDna(
  wave: Float32Array,
  strand: ChromatinStrand,
  expressions: EpigeneticExpression[],
  clamp = INJECTION_CLAMP,
): Float32Array {
  const byId = new Map(strand.nucleotides.map((n) => [n.coinId, n]));
  for (const ex of expressions) {
    if (ex.state !== 'euchromatin' || !(ex.alpha > 0)) continue;
    const mode = byId.get(ex.coinId)?.eigenmode;
    if (!mode) continue;
    const len = Math.min(mode.length, wave.length);
    for (let i = 0; i < len; i++) if (Number.isFinite(mode[i])) wave[i] += ex.alpha * mode[i];
  }
  for (let i = 0; i < wave.length; i++) {
    const v = wave[i];
    wave[i] = Number.isFinite(v) ? clamp * Math.tanh(v / clamp) : 0;
  }
  return wave;
}
