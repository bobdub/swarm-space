/**
 * The rounds being played on one hosted page, one for each player.
 *
 * A round's state stays here, on the author's device. A player only ever gets
 * `show`. A win or a loss ends the round, so nothing sent afterwards can win
 * it again: the player has to start another.
 */
import { STATE_MAX_CHARS } from './hostedPage';
import type { Rules } from './rulesRunner';

/** True for a win at the usual reward, or the amount the rules give, which the vault's own limits still cap. */
export type Win = true | number;
export interface Outcome { show: unknown; over: boolean; win: Win | null }

interface Round { state: unknown; show: unknown; over: boolean }

/** Rounds kept at once. The one untouched for longest goes first. */
const MAX_ROUNDS = 500;

function readAnswer(text: string): { state: unknown; show: unknown; over: boolean; win: Win | null } {
  const raw = JSON.parse(text) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The rules must return { state, show }.');
  const { state = null, show = null, win, over } = raw;
  for (const [name, value] of [['state', state], ['show', show]] as const) {
    if (JSON.stringify(value).length > STATE_MAX_CHARS) throw new Error(`The ${name} is over the ${STATE_MAX_CHARS / 1024} KB limit.`);
  }
  if (win !== undefined && win !== null && typeof win !== 'boolean' && !(typeof win === 'number' && Number.isFinite(win) && win > 0)) {
    throw new Error('win must be true or an amount above zero.');
  }
  const won = win === true || typeof win === 'number' ? win : null;
  return { state, show, win: won, over: won !== null || over === true };
}

export class GameRounds {
  private readonly rounds = new Map<string, Round>();

  constructor(private readonly rules: Rules) {}

  /** Where this player's round stands, starting one when there is none. */
  async open(player: string): Promise<Outcome> {
    const round = this.rounds.get(player);
    return round ? { show: round.show, over: round.over, win: null } : this.restart(player);
  }

  async restart(player: string): Promise<Outcome> {
    // A win at the start would be a win for nothing, so it doesn't count.
    const { state, show, over } = readAnswer(await this.rules.call('start', {}));
    return this.keep(player, { state, show, over }, null);
  }

  /** Null when there is no round to play: it is over, or was never started. */
  async play(player: string, input: unknown): Promise<Outcome | null> {
    const round = this.rounds.get(player);
    if (!round || round.over) return null;
    const { win, ...next } = readAnswer(await this.rules.call('play', { state: round.state, input }));
    // The round may have been let go of meanwhile; then this answer counts for nothing.
    return this.rounds.get(player) === round ? this.keep(player, next, win) : null;
  }

  stop(): void {
    this.rounds.clear();
    this.rules.stop();
  }

  private keep(player: string, round: Round, win: Win | null): Outcome {
    this.rounds.delete(player);
    this.rounds.set(player, round);
    if (this.rounds.size > MAX_ROUNDS) this.rounds.delete(this.rounds.keys().next().value!);
    return { show: round.show, over: round.over, win };
  }
}
