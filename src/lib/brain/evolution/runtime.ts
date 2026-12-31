/**
 * The manifold-stress governor and the per-device runtime of cell life.
 *
 * Two pressures are kept apart on purpose:
 *   - biological pressure (crowding, capacity) is part of the canonical
 *     rules in lifecycle.ts and is the same on every device;
 *   - runtime pressure (a call, a hidden tab, a struggling browser, a
 *     backed-up network) differs between devices, so it may only decide
 *     whether THIS device computes and draws life now. It never reaches a
 *     genome, a checkpoint or an epoch.
 *
 * Work is granted as operation budgets (lineage steps, colony ticks,
 * instances), never by wall-clock time, and stepping down is immediate
 * while stepping back up waits for several calm readings, so life does
 * not flicker.
 */
import { MAX_DRAWN, MAX_LIFE_SITES } from './constants';
import type { NurseryEnv } from './environment';
import { NurseryLife, type KeptOf, type LifeClock, type LifeTrace } from './lifecycle';
import type { Checkpoint } from './lineage';

/** 0 full · 1 reduced · 2 minimal · 3 suspended */
export type LifeLevel = 0 | 1 | 2 | 3;

export interface StressInputs {
  callActive: boolean;
  hidden: boolean;
  browser: 'healthy' | 'warn' | 'degrade' | 'critical';
  render: 'calm' | 'stressed' | 'strained';
  /** Bytes queued to all peers. */
  backlogBytes: number;
}

export const CALM_INPUTS: StressInputs = { callActive: false, hidden: false, browser: 'healthy', render: 'calm', backlogBytes: 0 };

export const BACKLOG_REDUCED_BYTES = 256 * 1024;
export const BACKLOG_MINIMAL_BYTES = 1024 * 1024;
/** Calm readings in a row before life steps back up one level. */
export const RELAX_READINGS = 6;

/**
 * The level these readings ask for, with no memory. Only a hidden tab stops
 * life. A call reduces it and no more: `callActive` is true whenever another
 * player is connected, talking or not, so stopping for it would empty the
 * world for everyone who is not alone in it.
 */
export function stressTarget(i: StressInputs): LifeLevel {
  if (i.hidden) return 3;
  if (i.browser === 'critical' || i.browser === 'degrade' || i.render === 'strained' || i.backlogBytes >= BACKLOG_MINIMAL_BYTES) return 2;
  if (i.callActive || i.browser === 'warn' || i.render === 'stressed' || i.backlogBytes >= BACKLOG_REDUCED_BYTES) return 1;
  return 0;
}

export class StressGovernor {
  level: LifeLevel = 0;
  private calm = 0;

  /** Feed one reading; returns the level to use now. */
  update(inputs: StressInputs): LifeLevel {
    const target = stressTarget(inputs);
    if (target >= this.level) {
      // Worse (or the same): act at once.
      this.level = target;
      this.calm = 0;
    } else if (++this.calm >= RELAX_READINGS) {
      // Better for long enough: one step up, then earn the next.
      this.level = (this.level - 1) as LifeLevel;
      this.calm = 0;
    }
    return this.level;
  }
}

export interface LifeBudgets {
  /** Nurseries realised at once. */
  nurseries: number;
  /** Cells drawn at once. */
  instances: number;
  /** Lineage steps and colony ticks per slice. */
  epochs: number;
  ticks: number;
  /** Draw every this many frames. */
  everyFrames: number;
}

export const LIFE_BUDGETS: Record<LifeLevel, LifeBudgets> = {
  0: { nurseries: 2, instances: MAX_DRAWN, epochs: 400, ticks: 8, everyFrames: 1 },
  1: { nurseries: 1, instances: 48, epochs: 200, ticks: 4, everyFrames: 2 },
  2: { nurseries: 1, instances: 20, epochs: 80, ticks: 2, everyFrames: 4 },
  3: { nurseries: 0, instances: 0, epochs: 0, ticks: 0, everyFrames: 1 },
};

export interface NurseryRef {
  id: string;
  env: NurseryEnv;
}

export interface Realized<T extends NurseryRef> {
  nursery: T;
  life: NurseryLife;
  /** True when the colony is at the current shared tick. */
  ready: boolean;
}

/**
 * Holds the evaluators for the nurseries near this device. Bounded: at
 * most the budgeted number of colonies, and one checkpoint per nursery so
 * coming back to one does not start from the beginning of life.
 */
export class LifeRuntime {
  private lives = new Map<string, NurseryLife>();
  private checkpoints = new Map<string, Checkpoint>();

  /** `keptAt` tells what players left alive at a place in an epoch (`lib/world/evolvedDeaths.ts`). */
  constructor(private readonly keptAt?: (site: NurseryRef, ...of: Parameters<KeptOf>) => ReturnType<KeptOf>) {}

  /** Deaths in `epoch` became known here only now: anything worked out since then is worked out again. */
  relive(siteId: string, epoch: number): void {
    if ((this.lives.get(siteId)?.checkpoint.epoch ?? -1) > epoch) this.lives.delete(siteId);
    if ((this.checkpoints.get(siteId)?.epoch ?? -1) > epoch) this.checkpoints.delete(siteId);
  }

  /** Colonies held now. */
  get size(): number { return this.lives.size; }
  get cachedCheckpoints(): number { return this.checkpoints.size; }

  /** One slice of work toward `clock` for the wanted nurseries (nearest first). `watch` only sees births and deaths. */
  step<T extends NurseryRef>(
    clock: LifeClock, wanted: readonly T[], level: LifeLevel, watch?: (siteId: string, e: Parameters<LifeTrace>[0]) => void,
  ): Realized<T>[] {
    const budget = LIFE_BUDGETS[level];
    const out: Realized<T>[] = [];
    if (!clock.alive || budget.nurseries === 0) return out;
    // A place still waiting for its first life must not use up the budget of one that has some.
    const keep = wanted.filter((n) => (n.env.founder?.epoch ?? 0) <= clock.epoch).slice(0, budget.nurseries);
    for (const [id, life] of this.lives) {
      if (keep.some((n) => n.id === id)) continue;
      this.remember(id, life.checkpoint);
      this.lives.delete(id);
    }
    const left = { epochs: budget.epochs, ticks: budget.ticks };
    for (const nursery of keep) {
      let life = this.lives.get(nursery.id);
      if (!life) {
        life = new NurseryLife(nursery.env, this.checkpoints.get(nursery.id), (cp, ticks) => this.keptAt?.(nursery, cp, ticks));
        this.lives.set(nursery.id, life);
      }
      const before = { e: life.ops.epochSteps, t: life.ops.ticks };
      const ready = life.advanceTo(clock.epoch, clock.tick, left, watch && ((e) => watch(nursery.id, e)));
      left.epochs -= life.ops.epochSteps - before.e;
      left.ticks -= life.ops.ticks - before.t;
      out.push({ nursery, life, ready });
    }
    return out;
  }

  private remember(id: string, cp: Checkpoint): void {
    this.checkpoints.delete(id);
    this.checkpoints.set(id, cp);
    while (this.checkpoints.size > MAX_LIFE_SITES) {
      const oldest = this.checkpoints.keys().next().value as string;
      this.checkpoints.delete(oldest);
    }
  }

  /** Let go of every colony (scene unmounted); checkpoints stay. */
  release(): void {
    for (const [id, life] of this.lives) this.remember(id, life.checkpoint);
    this.lives.clear();
  }
}
