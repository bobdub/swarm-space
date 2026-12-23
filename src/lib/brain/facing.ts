import type { Intent } from './uqrcPhysics';

/**
 * The way the player faces. The intent carries the unturned surface basis
 * plus the camera yaw (physics turns the basis by the yaw once), so the
 * basis forward alone points the same way whichever way the player looks.
 */
export function facingForward(intent: Intent | undefined): [number, number, number] | null {
  const basis = intent?.basis;
  if (!basis?.forward) return null;
  const yaw = intent && Number.isFinite(intent.yaw) ? intent.yaw : 0;
  if (!basis.right || yaw === 0) return [basis.forward[0], basis.forward[1], basis.forward[2]];
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  return [
    cy * basis.forward[0] - sy * basis.right[0],
    cy * basis.forward[1] - sy * basis.right[1],
    cy * basis.forward[2] - sy * basis.right[2],
  ];
}
