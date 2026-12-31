/** bun run experiments/uqrc-sky/run.ts [years] */
import { createField3D, step3D, writePinTemplate, idx3 } from '../../src/lib/uqrc/field3D';
import { EARTH_EPOCH_MS, GAME_HOUR_SECONDS, SOLAR_ORBIT_PERIOD, getEarthLocalSiteFrame } from '../../src/lib/brain/earth';
import { EMBER_ISLE_CENTRE } from '../../src/lib/brain/emberIsle/emberIsleSite';
import { EARTH, EARTH_AWAY, MOON, MOON_AWAY, NAMES, SUN, apart, energy, firstSky, step, sunSine } from './sky';

const YEARS = Number(process.argv[2] ?? 200);
/** Seconds a step; half of it should change nothing you can see. */
const DT = GAME_HOUR_SECONDS / Number(process.argv[3] ?? 1);
const DEG = 180 / Math.PI;
const say = (...x: unknown[]) => console.log(...x);

say('1. Does step3D make a real pull? One mass, left to settle; pull times distance squared should be flat (1.00)');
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

say(`\n2. ${YEARS} years from today's sky, nothing placed after the first instant`);
say(`   Sun ${(EARTH_AWAY / 1000).toFixed(0)} km away, Moon ${(MOON_AWAY / 1000).toFixed(0)} km`);
const s = firstSky();
const e0 = energy(s);
const range = NAMES.map(() => [Infinity, 0]);
const see = (i: number, d: number) => { range[i][0] = Math.min(range[i][0], d); range[i][1] = Math.max(range[i][1], d); };
const DAY = 86400;
let months = 0, side = 0, firstNew = 0, lastNew = 0;
let worst = 0, high = -1, low = 1, was = sunSine(s), hash = 2166136261;
const turns: { t: number; up: boolean }[] = [];
const from = performance.now();
const steps = Math.round((YEARS * SOLAR_ORBIT_PERIOD) / DT);
for (let n = 1; n <= steps; n++) {
  step(s, DT);
  const now = sunSine(s);
  high = Math.max(high, now); low = Math.min(low, now);
  if ((now < 0) !== (was < 0)) turns.push({ t: s.t - (DT * now) / (now - was), up: now < 0 });
  was = now;
  // New Moon: the Moon passes from one side of the Sun's line to the other, on the Sun's side of us.
  const [mx, mz, sx, sz] = [s.x[6] - s.x[3], s.x[8] - s.x[5], s.x[0] - s.x[3], s.x[2] - s.x[5]];
  const across = mx * sz - mz * sx;
  if (across * side < 0 && mx * sx + mz * sz > 0) { if (firstNew) months++; else firstNew = s.t; lastNew = s.t; }
  side = across;
  if (n % 24 === 0) {
    see(EARTH, apart(s, EARTH, SUN)); see(MOON, apart(s, MOON, EARTH));
    for (let i = 3; i < NAMES.length; i++) see(i, apart(s, i, SUN));
    worst = Math.max(worst, Math.abs(energy(s) / e0 - 1));
  }
}
const took = performance.now() - from;
for (let i = 1; i < NAMES.length; i++) say(`   ${NAMES[i].padEnd(8)} ${(range[i][0] / 1000).toFixed(0)} to ${(range[i][1] / 1000).toFixed(0)} km`);
say(`   energy never off by more than ${worst.toExponential(1)}; Sun's height ${(Math.asin(low) * DEG).toFixed(2)}° to ${(Math.asin(high) * DEG).toFixed(2)}°`);
say(`   axis has turned ${(Math.acos(s.axis[1]) * DEG).toFixed(3)}°; one year took ${(took / YEARS).toFixed(1)} ms to work out`);
for (const b of new Uint8Array(new Float64Array([...s.x, ...s.v, ...s.axis]).buffer)) hash = Math.imul(hash ^ b, 16777619) >>> 0;
say(`   fingerprint of the final sky: ${hash.toString(16)}`);
const ups = turns.filter((x) => x.up);
say(`   ${ups.length} roost sunrises; year (sunrise to sunrise) ${((ups.at(-1)!.t - ups[0].t) / (ups.length - 1) / 86400).toFixed(3)} real days`);

say(`   new Moon to new Moon ${((lastNew - firstNew) / months / DAY * 7).toFixed(2)} game days`);

say('\n3. At the south pole roost (Sun\'s middle on a level horizon, UTC)');
for (const x of turns.filter((q) => q.t > 358 * 86400).slice(0, 5)) say(`   ${x.up ? 'sunrise' : 'sunset '} ${new Date(EARTH_EPOCH_MS + x.t * 1000).toISOString().slice(0, 16)}`);

say('\n4. Part of the day with the Sun up, shortest and longest');
const part = (lat: number, dec: number) => Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(dec)))) / Math.PI;
for (const [name, n] of [['village', getEarthLocalSiteFrame('swarm-shared-village').normal], ["Ember's Brew", EMBER_ISLE_CENTRE]] as const) {
  const lat = Math.asin(n[1]), a = part(lat, Math.asin(low)), b = part(lat, Math.asin(high));
  say(`   ${name.padEnd(13)} ${Math.min(a, b).toFixed(2)} to ${Math.max(a, b).toFixed(2)}`);
}

say('\n5. The same masses at the live world\'s distances');
{
  const p = firstSky(true), d0 = apart(p, MOON, EARTH);
  let t = 0;
  while (t < DAY && apart(p, MOON, EARTH) < d0 * 1.5) { step(p, 0.01); t += 0.01; }
  say(t < DAY ? `   the Moon is torn from the Earth in ${t.toFixed(0)} seconds` : `   the Moon is still with us after a day`);
}
