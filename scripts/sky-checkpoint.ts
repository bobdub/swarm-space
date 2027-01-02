/** Writes `src/lib/brain/skyCheckpoint.ts`: the sky at a stretch before now, worked out from the epoch. Run with `bun scripts/sky-checkpoint.ts [stretch]`. */
import { writeFileSync } from 'node:fs';
import { getEarthPoseTime, newSky } from '../src/lib/brain/earth';
import { STEP_S, STRETCH } from '../src/lib/brain/gravitySky';

const stretch = Number(process.argv[2] ?? Math.floor(getEarthPoseTime() / (STRETCH * STEP_S)));
const n = newSky(false).numbersAt(stretch);
writeFileSync(new URL('../src/lib/brain/skyCheckpoint.ts', import.meta.url), `/**
 * The state of the sky at the start of a stretch, so that no device works out
 * the years before it. Made by \`bun scripts/sky-checkpoint.ts\`;
 * \`gravitySky.test.ts\` checks that the epoch leads to exactly these numbers.
 */
export const SKY_CHECKPOINT: { stretch: number; n: readonly number[] } = {
  stretch: ${stretch},
  n: [
${Array.from({ length: Math.ceil(n.length / 3) }, (_, i) => `    ${n.slice(i * 3, i * 3 + 3).join(', ')},`).join('\n')}
  ],
};
`);
