/**
 * What the Raven's crew learn from the game.
 *
 * The crew have a learning network of their own: the same `NeuralStateEngine`
 * Infinity thinks with, as a separate instance, so nothing here enters
 * Infinity's memory or the digest shared with peers. It learns three things:
 *
 * - **What you do.** Each thing done in the world (`gameMoments.ts`) feeds the
 *   pattern learner, which finds what you usually do next.
 * - **What you like hearing about.** Each crewmate has a neuron per subject.
 *   Asking for more strengthens it, walking off mid-line weakens it, and it
 *   fades when unused. The strongest subject is the one they bring up.
 * - **What they have already told you**, so they speak again only when there
 *   is something new to say.
 *
 * The network chooses the subject; the words are written (`crewMindLines.ts`).
 * What you write to them in the ship log stays in its own encrypted record
 * (`crewChatLog.ts`); only which subject you brought up is told here. A Shy
 * Node teaches the crew nothing.
 */
import { NeuralStateEngine, type NeuralStateDigest } from '@/lib/p2p/neuralStateEngine';
import type { PatternEventType } from '@/lib/p2p/patternLearner';
import { getShyMode } from '@/lib/p2p/shyMode';
import type { Line } from '../crew';
import { againLine, firstLine, habitLine, GAME_TOPICS, type GameTopic } from './crewMindLines';
import type { AboardCrewId } from './shipLayout';

const KEY = 'raven-crew-mind:';
const SAVE_MS = 2000;
/** A habit needs this many sightings, and to follow at least this share of the time. */
const HABIT_MIN = 3;
const HABIT_SHARE = 0.5;
/** A subject comes up at the first time, then again at these counts. */
const MILESTONES = [1, 5, 15, 40, 100, 250, 600];

interface Saved {
  v: 1;
  counts: Partial<Record<GameTopic, number>>;
  told: Record<string, number>;
  last: GameTopic | null;
  neurons: NeuralStateDigest['neurons'];
  patterns: NeuralStateDigest['patterns'];
}

export interface Remark {
  topic: GameTopic;
  lines: Line[];
}

const milestone = (n: number) => MILESTONES.filter((m) => m <= n).length;
const neuron = (who: AboardCrewId, topic: GameTopic) => `raven:${who}:${topic}`;
const isTopic = (t: unknown): t is GameTopic => (GAME_TOPICS as readonly unknown[]).includes(t);

export class CrewMind {
  private engine = new NeuralStateEngine();
  private counts: Saved['counts'] = {};
  private told: Saved['told'] = {};
  private last: GameTopic | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** `owner` null is a guest: learned for this visit only, never saved. */
  constructor(private readonly owner: string | null) {
    this.restore();
  }

  private get patterns() {
    return this.engine.getDualLearning().patternLearner;
  }

  /** You did something in the world. */
  notice(topic: GameTopic, now = Date.now()): void {
    if (getShyMode()) return;
    this.counts[topic] = (this.counts[topic] ?? 0) + 1;
    // Ten trees in a row are one spell of chopping: habits are about what comes
    // next. Dying is not a habit.
    if (topic !== this.last && topic !== 'ghost' && topic !== 'reborn') {
      this.patterns.ingestEvent({ type: `game_${topic}`, reward: 0.6, trustScore: 80, timestamp: now });
      this.last = topic;
    }
    this.saveSoon();
  }

  /** What you usually do after `topic`, once it has been seen often enough. */
  habitAfter(topic: GameTopic): GameTopic | null {
    let total = 0;
    let best: GameTopic | null = null;
    let seen = 0;
    for (const next of GAME_TOPICS) {
      const steps: PatternEventType[] = [`game_${topic}`, `game_${next}`];
      const n = this.patterns.getPattern(steps.join('→'))?.occurrences ?? 0;
      total += n;
      if (n > seen) {
        seen = n;
        best = next;
      }
    }
    return seen >= HABIT_MIN && seen / total >= HABIT_SHARE ? best : null;
  }

  /** You have walked off from this subject and never asked for more. */
  private bored(who: AboardCrewId, topic: GameTopic): boolean {
    return this.engine.getNeuronState(neuron(who, topic))?.synapses.get('gossip')?.weight === 0;
  }

  /** What this crewmate has noticed and not yet said, or null when nothing is new. */
  remark(who: AboardCrewId): Remark | null {
    const fresh = GAME_TOPICS
      .filter((t) => milestone(this.counts[t] ?? 0) > (this.told[`${who}:${t}`] ?? 0) && !this.bored(who, t))
      .map((t) => ({ t, score: this.engine.getPeerScore(neuron(who, t)) + (t === this.last ? 1 : 0) }))
      .sort((a, b) => b.score - a.score);
    if (fresh.length) {
      const topic = fresh[0].t;
      const n = this.counts[topic] ?? 0;
      const before = this.told[`${who}:${topic}`] ?? 0;
      this.told[`${who}:${topic}`] = milestone(n);
      this.saveSoon();
      return { topic, lines: [before ? againLine(who, topic, n) : firstLine(who, topic)] };
    }
    if (this.last && !this.bored(who, this.last)) {
      const next = this.habitAfter(this.last);
      const key = `${who}:${this.last}>${next}`;
      if (next && !this.told[key]) {
        this.told[key] = 1;
        this.saveSoon();
        return { topic: this.last, lines: [habitLine(who, this.last, next)] };
      }
    }
    return null;
  }

  /** You asked for more after a remark (`liked`), or walked off in the middle of it. */
  react(who: AboardCrewId, topic: GameTopic, liked: boolean, now = Date.now()): void {
    if (getShyMode()) return;
    this.engine.onInteraction(neuron(who, topic), { kind: 'gossip', success: liked, now });
    this.saveSoon();
  }

  /** Part of "reset my voyage": the crew start knowing nothing about you. */
  forget(): void {
    this.engine = new NeuralStateEngine();
    this.counts = {};
    this.told = {};
    this.last = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try { if (this.owner) localStorage.removeItem(KEY + this.owner); } catch { /* storage blocked */ }
  }

  private saveSoon(): void {
    if (!this.owner || this.timer) return;
    this.timer = setTimeout(() => this.save(), SAVE_MS);
  }

  /** Write now if anything is waiting. */
  save(): void {
    if (!this.owner || !this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    const saved: Saved = {
      v: 1,
      counts: this.counts,
      told: this.told,
      last: this.last,
      neurons: this.engine.getAllNeurons().map((n) => ({ ...n, synapses: Object.fromEntries(n.synapses) })),
      patterns: this.patterns.exportPatterns(),
    };
    try { localStorage.setItem(KEY + this.owner, JSON.stringify(saved)); } catch { /* full or blocked: keep the visit's memory */ }
  }

  private restore(): void {
    if (!this.owner) return;
    try {
      const saved = JSON.parse(localStorage.getItem(KEY + this.owner) ?? 'null') as Saved | null;
      if (saved?.v !== 1) return;
      for (const t of GAME_TOPICS) if (Number.isFinite(saved.counts?.[t])) this.counts[t] = saved.counts[t];
      this.told = { ...saved.told };
      this.last = isTopic(saved.last) ? saved.last : null;
      this.patterns.mergePatterns(saved.patterns);
      for (const _ of this.engine.importDigestSteps({ neurons: saved.neurons, bellCurves: [], phiValue: 0, currentPhase: 'bootstrapping', totalInteractions: 0, vocab: {}, patterns: {}, timestamp: 0 })) { /* run to the end */ }
    } catch { /* unreadable: start fresh */ }
  }
}
