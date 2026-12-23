/**
 * The Raven · where the ship is docked in Swarm Space.
 *
 * Community test: the dock stands in the public village (the lobby Brain) for
 * everyone. It is not in project hubs or live-chat rooms. `feature.ts` holds
 * the off switch: `VITE_RAVEN=off` at build time, or `?raven=off` in one
 * browser (`?raven=on` undoes it).
 *
 * Also holds whether this player is aboard, so the Brain's movement keys can
 * stand still while the cabin is open. Local only; never sent to peers.
 */
import type { BrainVariant } from '@/lib/brain/variants';
import { ravenEnabled } from './feature';

export function isRavenEnabled(variant: Pick<BrainVariant, 'kind'>): boolean {
  return variant.kind === 'lobby' && ravenEnabled();
}

let aboard = false;

export function isRavenAboard(): boolean {
  return aboard;
}

export function setRavenAboard(next: boolean): void {
  aboard = next;
}
