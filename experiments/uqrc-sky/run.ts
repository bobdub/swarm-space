/** bun experiments/uqrc-sky/run.ts [years] */
import { createField3D, step3D, writePinTemplate, idx3 } from '../../src/lib/uqrc/field3D';
import { EARTH_EPOCH_MS, GAME_DAY_SECONDS, SOLAR_ORBIT_PERIOD, getEarthLocalSiteFrame, newSky, type Vec3 } from '../../src/lib/brain/earth';
import { EMBER_ISLE_CENTRE } from '../../src/lib/brain/emberIsle/emberIsleSite';
import { EARTH, MOON, STEP_S, STRETCH, SUN } from '../../src/lib/brain/gravitySky';
import { PLANET_IDS } from '../../src/lib/brain/planets';

const YEARS = Number(process.argv[2] ?? 60);
const DEG = 180 / Math.PI;
const say = (...x: unknown[]) => console.log(...x);
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

say('1. Does step3D make the pull the sky uses? One mass, left to settle; pull times distance squared should be flat (1.00)');
{
  const N = 32, m = N / 2, f = createField3D(N);
  writePinTemplate(f, 0, idx3(m, m, m, N), -1);
  for (let i = 0; i < 2500; i++) step3D(f);
  const phi = f.phi!;
  // The field wraps round, so its other side takes off a known part, r³·4π/3 of the box.
  const row = [2, 4, 6, 8].map((r) => {
    const g = phi[idx3(m + r + 1, m, m, N)] - phi[idx3(m + r, m, m, N)];
    return ((g * 4 * Math.PI * r * (r + 1)) / (1 - (4 * Math.PI / 3) * ((r + 0.5) / N) ** 3)).toFixed(3);
  });
  say('   at 2, 4, 6, 8 cells:', row.join('  '), ' (close in, the grid is too coarse to be round)');
}

say(`\n2. ${YEARS} years of the game's own sky, nothing placed after the first instant`);
const sky = newSky(false);
const { gm } = sky;
/** Half m·v² less every G·m·m/r, over G: what must never change. */
function energy(stretch: number): number {
  const s = sky.numbersAt(stretch), k = gm.length;
  const x = gm.map((_, i) => s.slice(i * 3, i * 3 + 3) as Vec3), v = gm.map((_, i) => s.slice((k + i) * 3, (k + i) * 3 + 3));
  return gm.reduce((sum, a, i) => sum + (a / 2) * (v[i][0] ** 2 + v[i][1] ** 2 + v[i][2] ** 2)
    - gm.slice(i + 1).reduce((t, b, j) => t + (a * b) / apart(x[i], x[i + 1 + j]), 0), 0);
}
const lines: [string, number, number, number, number][] = [
  ['Sun from the middle', SUN, -1, Infinity, 0], ['Earth from the Sun', EARTH, SUN, Infinity, 0], ['Moon from the Earth', MOON, EARTH, Infinity, 0],
  ...PLANET_IDS.map((id, i) => [`${id} from the Earth`, MOON + 1 + i, EARTH, Infinity, 0] as [string, number, number, number, number]),
];
const e0 = energy(0);
let worst = 0, high = -1, low = 1, was = 0;
const turns: { t: number; up: boolean }[] = [];
for (let t = 0; t < YEARS * SOLAR_ORBIT_PERIOD; t += GAME_DAY_SECONDS / 4) {
  const { at } = sky.at(t);
  for (const l of lines) {
    const d = apart(at[l[1]], l[2] < 0 ? [0, 0, 0] : at[l[2]]);
    l[3] = Math.min(l[3], d); l[4] = Math.max(l[4], d);
  }
  const now = (at[SUN][1] - at[EARTH][1]) / apart(at[SUN], at[EARTH]);
  high = Math.max(high, now); low = Math.min(low, now);
  if (t && (now < 0) !== (was < 0)) turns.push({ t: t - ((GAME_DAY_SECONDS / 4) * now) / (now - was), up: now < 0 });
  was = now;
}
for (let k = 0; k * STRETCH * STEP_S < YEARS * SOLAR_ORBIT_PERIOD; k++) worst = Math.max(worst, Math.abs(energy(k) / e0 - 1));
for (const [name, , , a, b] of lines) say(`   ${name.padEnd(24)} ${(a / 1000).toFixed(1)} to ${(b / 1000).toFixed(1)} km`);
say(`   energy never off by more than ${worst.toExponential(1)}; Sun's height ${(Math.asin(low) * DEG).toFixed(2)}° to ${(Math.asin(high) * DEG).toFixed(2)}°`);
const ups = turns.filter((x) => x.up);
say(`   year (sunrise to sunrise at the pole) ${((ups.at(-1)!.t - ups[0].t) / (ups.length - 1) / 86400).toFixed(3)} real days`);

say('\n3. At the south pole (Sun\'s middle on a level horizon, UTC)');
for (const x of turns.filter((q) => q.t > 358 * 86400).slice(0, 5)) say(`   ${x.up ? 'sunrise' : 'sunset '} ${new Date(EARTH_EPOCH_MS + x.t * 1000).toISOString().slice(0, 16)}`);

say('\n4. Part of the day with the Sun up, shortest and longest');
const part = (lat: number, dec: number) => Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(dec)))) / Math.PI;
for (const [name, n] of [['village', getEarthLocalSiteFrame('swarm-shared-village').normal], ["Ember's Brew", EMBER_ISLE_CENTRE]] as const) {
  const lat = Math.asin(n[1]), a = part(lat, Math.asin(low)), b = part(lat, Math.asin(high));
  say(`   ${name.padEnd(13)} ${Math.min(a, b).toFixed(2)} to ${Math.max(a, b).toFixed(2)}`);
}
