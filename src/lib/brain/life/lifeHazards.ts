/**
 * lifeHazards — what in the world can hurt a player.
 *
 * Polar dragons: each dragon's flight is a pure function of the shared
 * clock (`dragons.ts`), so a player can be checked against it on their own
 * device without anything being sent. A dragon strikes
 *   - with a wing buffet when the player is within DRAGON_BUFFET_M of its
 *     body (a climber on the roost, a jump off the ice), or
 *   - with its breath when the player stands on the ground track under it,
 *     within DRAGON_BREATH_RADIUS_M of the point straight below.
 * Either costs DRAGON_STRIKE_DAMAGE Health, then that dragon leaves the
 * player alone for DRAGON_STRIKE_COOLDOWN_S (this device only, like a
 * shark backing off). One asleep on the nest strikes nobody.
 *
 * Sharks are in `sea/sharks.ts`; their bite costs SHARK_BITE_DAMAGE.
 */
import * as THREE from 'three';
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { dragonFlightAt, dragonHabitat, dragonLivesAt, DRAGON_WINGSPAN_M } from '@/lib/brain/dragons';

/** Reach of a wing buffet from the dragon's body (m), at full size. */
export const DRAGON_BUFFET_M = DRAGON_WINGSPAN_M / 2 + 4;
/** Ground radius under a dragon its breath reaches (m). */
export const DRAGON_BREATH_RADIUS_M = 18;
/** Seconds a dragon that struck leaves the player alone. */
export const DRAGON_STRIKE_COOLDOWN_S = 20;

export type DragonStrikeKind = 'buffet' | 'breath';

export interface DragonStrike {
  slot: number;
  kind: DragonStrikeKind;
}

const restUntil = new Map<number, number>();
let frame: { habitat: Vec3; q: THREE.Quaternion } | null = null;

function habitatFrame(): { habitat: Vec3; q: THREE.Quaternion } {
  if (!frame) {
    const habitat = dragonHabitat();
    // The same rotation DragonLayer draws the roost with.
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...habitat));
    frame = { habitat, q };
  }
  return frame;
}

const tmp = new THREE.Vector3();

/** A dragon's body in Earth-local metres at shared time `t`, or null. */
export function dragonLocalPosition(slot: number, t: number): Vec3 | null {
  const life = dragonLivesAt(t)[slot];
  if (!life?.alive) return null;
  const f = dragonFlightAt(life, t);
  const { habitat, q } = habitatFrame();
  tmp.set(f.x, f.y, f.z).applyQuaternion(q);
  return [habitat[0] * EARTH_RADIUS + tmp.x, habitat[1] * EARTH_RADIUS + tmp.y, habitat[2] * EARTH_RADIUS + tmp.z];
}

/**
 * Does a dragon strike a player at Earth-local position `p` (metres from
 * Earth's centre) at shared time `t`? Records the strike's cooldown.
 */
export function tryDragonStrike(p: Vec3, t: number): DragonStrike | null {
  const { habitat } = habitatFrame();
  const r = Math.hypot(p[0], p[1], p[2]);
  if (!(r > 0)) return null;
  // Cheap reject: far from the pole the dragons circle.
  const dot = (p[0] * habitat[0] + p[1] * habitat[1] + p[2] * habitat[2]) / r;
  if (dot < Math.cos(400 / EARTH_RADIUS)) return null;
  const lives = dragonLivesAt(t);
  for (let slot = 0; slot < lives.length; slot++) {
    if (!lives[slot]?.alive || (restUntil.get(slot) ?? -Infinity) > t) continue;
    const { scale, resting } = dragonFlightAt(lives[slot], t);
    if (resting) continue;
    const d = dragonLocalPosition(slot, t);
    if (!d) continue;
    const dx = p[0] - d[0], dy = p[1] - d[1], dz = p[2] - d[2];
    let kind: DragonStrikeKind | null = null;
    if (Math.hypot(dx, dy, dz) <= DRAGON_BUFFET_M * scale) kind = 'buffet';
    else {
      // Breath: the player's surface point against the dragon's ground point.
      const dr = Math.hypot(d[0], d[1], d[2]);
      const cos = (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / (r * dr);
      const groundM = Math.acos(Math.min(1, Math.max(-1, cos))) * EARTH_RADIUS;
      if (groundM <= DRAGON_BREATH_RADIUS_M * scale && dr > r) kind = 'breath';
    }
    if (kind) {
      restUntil.set(slot, t + DRAGON_STRIKE_COOLDOWN_S);
      return { slot, kind };
    }
  }
  return null;
}

export function _resetLifeHazardsForTest(): void {
  restUntil.clear();
  frame = null;
}
