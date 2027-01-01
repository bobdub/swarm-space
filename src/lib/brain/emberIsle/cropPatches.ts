/**
 * cropPatches — the fields of Ember's Brew in small squares. As one mesh a
 * kind, every plant was drawn whenever a corner of its field was in the
 * camera's frame, 3.6 million triangles from the door of the bar. In patches
 * only those in view are drawn, each as plainly as its distance allows.
 */

/** Side of a patch (m). */
export const CROP_PATCH_M = 16;
/** From here on a plant is drawn with fewer triangles, and from there with fewest (m, to the patch's nearest edge). */
export const CROP_NEAR_M = 20, CROP_FAR_M = 70;
/** A patch must come this much nearer before it is drawn finer again (m), or it would flicker at the line. */
export const CROP_BACK_M = 3;

/** The numbers of the plants in each patch: every plant in exactly one. */
export function cropPatches(crops: readonly { x: number; z: number }[]): number[][] {
  const patches = new Map<string, number[]>();
  crops.forEach(({ x, z }, i) => {
    const key = `${Math.floor(x / CROP_PATCH_M)}:${Math.floor(z / CROP_PATCH_M)}`;
    const had = patches.get(key);
    if (had) had.push(i); else patches.set(key, [i]);
  });
  return [...patches.values()];
}

/** How plainly a patch `away` metres off is drawn, 0 the finest, when it was drawn at `was`. */
export function cropDetail(away: number, was: number): number {
  const far = (line: number, level: number) => away > line - (was >= level ? CROP_BACK_M : 0);
  return far(CROP_FAR_M, 2) ? 2 : far(CROP_NEAR_M, 1) ? 1 : 0;
}
