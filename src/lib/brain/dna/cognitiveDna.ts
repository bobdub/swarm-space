/** Device-local adapter: held reflection coins reinforce the existing Dual voice.
 * Coordinates and boundary angles are semantic projections, not measured physics.
 * No coin writes, ingestion, network requests, timers or separate persistence.
 */
import { type CoreMemoryStore } from '../coreMemories';
import { extractExpressions, type LearnedExpression } from '../infinityPersonality';
import { SEMANTIC_DIM, type SemanticLattice } from '../../uqrc/semanticBasins';
import {
  buildChromatinStrands, evaluateEpigeneticResonance, injectCognitiveDna, wrapPhase,
  type ChromatinStrand, type ChromatinNucleotide,
} from './chromatinManifold.standalone';

const DNA_BIAS = 0.15;
const phase = (mode: Float32Array) => wrapPhase(Math.atan2(mode[1] ?? 0, mode[0] ?? 0));

export interface CognitiveRecall {
  expressions: LearnedExpression[];
  touchstones: Set<string>;
  /** Bounded reinforcement, used only after candidate eligibility checks. */
  support(text: string): number;
}

export class CognitiveDna {
  private key = '';
  private strands: ChromatinStrand[] = [];
  private readonly gradient = new Float32Array(SEMANTIC_DIM);
  private readonly wave = new Float32Array(SEMANTIC_DIM);

  /** Bounded by CoreMemoryStore's 64 held reflections; rebuild only on change. */
  index(store: CoreMemoryStore, semantic: SemanticLattice): readonly ChromatinStrand[] {
    const held = store.list().filter(m => m.coinId && Number.isFinite(m.continuity));
    const key = JSON.stringify([semantic.revision, held.map(m => [m.coinId, m.seal, m.paragraphs, m.continuity])]);
    if (key === this.key) return this.strands;
    this.key = key;
    const nucleotides: ChromatinNucleotide[] = [];
    const mode = new Float32Array(SEMANTIC_DIM);
    for (const m of held) {
      if (!m.coinId) continue;
      const first = m.paragraphs[0];
      const last = m.paragraphs.at(-1);
      if (!first || !last) continue;
      const phaseIn = phase(semantic.projectInto(first, mode));
      const phaseOut = phase(semantic.projectInto(last, mode));
      const eigenmode = Array.from(semantic.projectInto(m.paragraphs.join(' '), mode));
      if (!eigenmode.some(v => v !== 0)) continue;
      nucleotides.push({
        coinId: m.coinId,
        // Historical index carries the reflection seal, not a Merkle proof.
        merkleRoot: m.seal,
        phaseIn, phaseOut, curvature: 1 - Math.min(1, Math.max(0, m.continuity)),
        eigenmode, arcSummary: m.paragraphs.join('\n\n'),
      });
    }
    this.strands = buildChromatinStrands(nucleotides);
    return this.strands;
  }

  recall(store: CoreMemoryStore, semantic: SemanticLattice, prompt: string): CognitiveRecall {
    const strands = this.index(store, semantic);
    semantic.projectInto(prompt, this.gradient);
    this.wave.fill(0);
    const touchstones = new Set<string>();
    const expressions: LearnedExpression[] = [];
    for (const strand of strands) {
      const activity = evaluateEpigeneticResonance(strand, this.gradient);
      if (!activity.some(e => e.state === 'euchromatin' && e.alpha > 0)) continue;
      injectCognitiveDna(this.wave, strand, activity);
      const active = new Set(activity.filter(e => e.state === 'euchromatin').map(e => e.coinId));
      for (const n of strand.nucleotides) {
        if (!active.has(n.coinId)) continue;
        for (const text of extractExpressions(n.arcSummary ?? '')) {
          if (touchstones.has(text)) continue;
          touchstones.add(text);
          // Read-only recall, never fed back into LanguageLearner as evidence.
          expressions.push({ text, source: 'memory', weight: 1 });
        }
      }
    }
    // Capture this generation's wave so later prompts cannot change its scoring.
    const reinforcement = this.wave.slice();
    const candidate = new Float32Array(SEMANTIC_DIM);
    const norm = Math.hypot(...reinforcement);
    return {
      expressions, touchstones,
      support: (text) => {
        if (!norm) return 0;
        semantic.projectInto(text, candidate);
        const candidateNorm = Math.hypot(...candidate);
        if (!candidateNorm) return 0;
        let dot = 0;
        for (let d = 0; d < SEMANTIC_DIM; d++) dot += candidate[d] * reinforcement[d];
        return DNA_BIAS * Math.min(1, Math.max(0, dot / (norm * candidateNorm)));
      },
    };
  }
}