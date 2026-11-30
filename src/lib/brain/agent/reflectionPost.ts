import type { LearnedExpression } from '../infinityPersonality';
import { topicsOf } from './synapseGraph';

export const REFLECTION_POST_COOLDOWN_MS = 2 * 60 * 60_000;
export const REFLECTION_MIN_CONNECTED_MS = 30 * 60_000;
const normalized = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

export function mayPostReflection(input: {
  connectedMs: number; shy: boolean; member: boolean; self: string | null;
  peers: string[]; now: number; lastPostAt: number;
}): boolean {
  return input.member && !input.shy && !!input.self && input.peers.length > 0
    && input.connectedMs >= REFLECTION_MIN_CONNECTED_MS
    && input.now - input.lastPostAt >= REFLECTION_POST_COOLDOWN_MS
    && input.peers.every(id => id >= (input.self ?? ''));
}

/** Only already consented local memory supplies a seed, never profile/private chat. */
export function reflectionSeed(expressions: LearnedExpression[]): string {
  const memory = expressions.filter(e => e.source === 'memory').slice(-48);
  if (new Set(memory.map(e => normalized(e.text))).size < 2) return '';
  return topicsOf(memory.map(e => e.text).join(' '), 6).join(' ');
}

/** A new reflection, not a copied learned sentence or an earlier post. */
export function isNewReflection(text: string, expressions: LearnedExpression[], previous: string[]): boolean {
  const norm = normalized(text);
  return !!norm && !expressions.some(e => normalized(e.text) === norm)
    && !previous.some(old => normalized(old) === norm);
}