/**
 * monthArt — a picture for each of the thirteen months, for the crew's
 * calendar. Each is drawn from shapes on a 100 by 100 square, so the same
 * picture is sharp as a small tile and as the large one over the days.
 */
import { CONSTELLATIONS } from '@/lib/brain/constellations';
import type { MONTH_NAMES } from '@/lib/time/worldClock';

export type MonthName = (typeof MONTH_NAMES)[number];
type G = CanvasRenderingContext2D;

interface MonthArt {
  /** The sky behind, from the top down. */
  sky: readonly [top: string, bottom: string];
  /** Land or water across the foot of the picture, from `at` down. */
  ground?: readonly [colour: string, at: number];
  draw: (g: G) => void;
}

const TAU = Math.PI * 2;

function fill(g: G, colour: string, ...shapes: string[]) {
  g.fillStyle = colour;
  for (const d of shapes) g.fill(new Path2D(d));
}
function line(g: G, colour: string, width: number, ...shapes: string[]) {
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const d of shapes) g.stroke(new Path2D(d));
}
function oval(g: G, colour: string, x: number, y: number, rx: number, ry = rx, turn = 0) {
  g.fillStyle = colour;
  g.beginPath();
  g.ellipse(x, y, rx, ry, turn, 0, TAU);
  g.fill();
}
/** The same again on the other side of the picture's middle. */
function both(g: G, half: () => void) {
  half();
  g.save();
  g.translate(100, 0);
  g.scale(-1, 1);
  half();
  g.restore();
}
function star(g: G, colour: string, x: number, y: number, r: number) {
  const w = r * 0.22;
  fill(g, colour, `M${x} ${y - r}L${x + w} ${y - w}L${x + r} ${y}L${x + w} ${y + w}L${x} ${y + r}L${x - w} ${y + w}L${x - r} ${y}L${x - w} ${y - w}Z`);
}
/** Light around a point, `rgb` fading out from `strength`. */
function glow(g: G, rgb: string, strength: number, x: number, y: number, r: number) {
  const light = g.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, `rgba(${rgb},${strength})`);
  light.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = light;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

function cat(g: G) {
  both(g, () => {
    fill(g, '#6fce3f', 'M17 48L18 10Q19 7 22 9L46 27Z');
    fill(g, '#f7b3c2', 'M23 36L23.5 18L37 28Z');
  });
  oval(g, '#6fce3f', 50, 54, 35, 32);
  fill(g, '#2f8a2b', 'M46.5 23L53.5 23L51.5 38Q50 40 48.5 38Z', 'M36 25L42 23.5L43 34Q42 36 41 34Z', 'M64 25L58 23.5L57 34Q58 36 59 34Z');
  both(g, () => fill(g, '#2f8a2b', 'M15.5 50L28 53Q30 54 28 55L15 56Z', 'M17 63L28 61Q30 61.5 28.5 63L20 69Z'));
  oval(g, '#f1ffe0', 42.5, 69, 10.5, 9);
  oval(g, '#f1ffe0', 57.5, 69, 10.5, 9);
  both(g, () => {
    oval(g, '#ffe14d', 35, 51, 8, 7.5);
    oval(g, '#17130f', 35, 51, 2.6, 6.5);
    oval(g, '#ffffff', 37, 48.5, 1.5);
    line(g, '#f1ffe0', 1.3, 'M34 68L10 64', 'M34 72L11 75');
  });
  fill(g, '#d9566a', 'M45 60.5Q50 58.5 55 60.5L50 66.5Z');
  line(g, '#1d4a1a', 1.8, 'M50 66.5L50 69Q46 75 42 71', 'M50 69Q54 75 58 71');
}

function dragon(g: G) {
  glow(g, '255,150,40', 0.75, 50, 88, 26);
  both(g, () => {
    fill(g, '#8f1420', 'M46 44Q30 14 3 12Q11 24 8 38Q17 36 20 48Q29 45 33 56Q40 53 46 60Z');
    fill(g, '#e0323a', 'M45 43Q29 18 8 15Q16 25 14 34Q23 33 26 44Q34 42 37 51Q42 49 46 55Z');
    line(g, '#8f1420', 1.5, 'M44 44Q32 30 14 34', 'M44 46Q35 38 26 44');
  });
  line(g, '#bd2029', 7, 'M50 66Q56 82 72 80Q84 77 80 67');
  fill(g, '#ffb13d', 'M80 58L87 69L73 69Z');
  both(g, () => {
    fill(g, '#bd2029', 'M42 60Q30 64 34 77L42 77Q41 70 47 68Z');
    line(g, '#ffe3a3', 1.8, 'M34.5 77L33 80', 'M38 77L37.5 80.5', 'M41.5 77L42 80');
  });
  oval(g, '#bd2029', 50, 55, 11.5, 17);
  oval(g, '#ffd27a', 50, 57, 6.5, 13.5);
  line(g, '#c98f35', 1.3, 'M45 51L55 51', 'M44 57L56 57', 'M45 63L55 63');
  both(g, () => fill(g, '#ffe3a3', 'M42 21Q32 16 33 5Q38 13 47 16Z'));
  fill(g, '#e0323a', 'M37 24Q38 14 50 14Q62 14 63 24Q62 31 57 34L55.5 42Q50 46 44.5 42L43 34Q38 31 37 24Z');
  both(g, () => {
    fill(g, '#ffe14d', 'M40 23L47.5 26.5Q42 30 40 23Z');
    line(g, '#17130f', 1.4, 'M43.7 24.8L43.7 27');
    oval(g, '#5e0b14', 47.5, 38.5, 1.1);
  });
}

function flask(g: G) {
  glow(g, '190,110,255', 0.6, 50, 62, 44);
  fill(g, 'rgba(225,240,255,0.22)', 'M41 14L41 40L19 80Q16 89 26 89L74 89Q84 89 81 80L59 40L59 14Z');
  const drink = g.createLinearGradient(0, 55, 0, 88);
  drink.addColorStop(0, '#ff7ad9');
  drink.addColorStop(1, '#7a3cf0');
  g.fillStyle = drink;
  g.fill(new Path2D('M33 57Q42 52 50 57Q58 62 67 57L79 80Q81 87 74 87L26 87Q19 87 21 80Z'));
  oval(g, 'rgba(255,255,255,0.75)', 41, 74, 4);
  oval(g, 'rgba(255,255,255,0.6)', 57, 69, 2.8);
  oval(g, 'rgba(255,255,255,0.7)', 62, 79, 3.2);
  oval(g, 'rgba(255,255,255,0.6)', 50, 64, 2);
  oval(g, '#ff9fe3', 50, 44, 2.6);
  oval(g, '#ff9fe3', 53, 32, 2);
  line(g, '#e8f4ff', 3, 'M41 14L41 40L19 80Q16 89 26 89L74 89Q84 89 81 80L59 40L59 14');
  line(g, '#e8f4ff', 5, 'M37 13L63 13');
  line(g, 'rgba(255,255,255,0.8)', 2.5, 'M36 58L27 75');
  star(g, '#ffe9a8', 22, 30, 7);
  star(g, '#ffe9a8', 79, 25, 5);
  star(g, '#ffe9a8', 77, 46, 4);
}

function pirateShip(g: G) {
  line(g, '#3b2212', 2.8, 'M50 72L50 9', 'M27 70L27 22', 'M73 68L73 24', 'M84 66L97 53');
  fill(g, '#d8262f', 'M50 7L64 11L50 16Z');
  fill(g, '#20222b', 'M33 19Q50 24 67 19Q72 38 68 54Q50 49 32 54Q28 38 33 19Z');
  fill(g, '#343846', 'M17 28Q24 30 31 27Q27 42 29 58Q20 55 13 60Q18 44 17 28Z', 'M71 29Q78 32 87 28Q92 44 88 58Q80 53 71 57Q75 43 71 29Z');
  // Skull and crossed bones.
  line(g, '#f4ecd8', 2.4, 'M40 47L60 35', 'M40 35L60 47');
  oval(g, '#f4ecd8', 50, 35.5, 7.5, 7);
  fill(g, '#f4ecd8', 'M46 39L54 39L54 45L46 45Z');
  oval(g, '#20222b', 47, 36, 1.9);
  oval(g, '#20222b', 53, 36, 1.9);
  fill(g, '#7b4420', 'M6 60L22 60L25 67L76 67L79 62L92 62Q88 82 78 88L24 88Q11 80 6 60Z');
  fill(g, '#5a2f14', 'M12 75L88 74Q84 84 78 88L24 88Q17 84 12 75Z');
  line(g, '#ffc45c', 2, 'M7 62L21 62L24 69L77 69L80 64L91 64');
  for (const x of [31, 43, 55, 67]) oval(g, '#1b0f07', x, 76, 2.7);
  oval(g, '#ffd76a', 14, 67, 2.4);
  fill(g, '#1c6f96', 'M0 86Q8 80 16 86Q25 92 33 86Q42 80 50 86Q58 92 67 86Q75 80 84 86Q92 92 100 86L100 100L0 100Z');
  line(g, '#bfeaf5', 1.6, 'M0 86Q8 80 16 86Q25 92 33 86Q42 80 50 86Q58 92 67 86Q75 80 84 86Q92 92 100 86');
}

function reaper(g: G) {
  glow(g, '120,230,190', 0.4, 50, 45, 46);
  line(g, '#8a6238', 3.6, 'M83 95L75 13');
  fill(g, '#dfe7ee', 'M77 19Q50 -2 21 20Q48 10 75 27Z');
  fill(g, '#050507', 'M14 100Q17 66 31 58Q22 26 50 14Q78 26 69 58Q83 66 86 100Z');
  fill(g, '#2c2936', 'M17 100Q20 69 34 60Q25 29 50 17Q75 29 66 60Q80 69 83 100Z');
  fill(g, '#0c0b10', 'M50 25Q69 34 63 58Q58 70 50 71Q42 70 37 58Q31 34 50 25Z');
  oval(g, '#efe7d2', 50, 45, 12.5, 13);
  fill(g, '#efe7d2', 'M42.5 53L57.5 53L56.5 65Q50 67.5 43.5 65Z');
  both(g, () => {
    oval(g, '#0c0b10', 44.8, 46.5, 3.9, 4.3, 0.2);
    oval(g, '#6ff0c0', 44.8, 46.8, 1.4);
  });
  fill(g, '#0c0b10', 'M50 51L52 55.5L48 55.5Z');
  line(g, '#0c0b10', 1, 'M46.8 60L46.8 65', 'M50 60L50 66', 'M53.2 60L53.2 65');
  line(g, '#4a4558', 1.8, 'M36 72Q32 84 33 99', 'M64 72Q68 84 67 99', 'M50 77L50 99');
  oval(g, '#efe7d2', 80.5, 70, 4.5, 5.5);
  line(g, '#8d8672', 1, 'M77 68L84 67.5', 'M77 71L84.5 70.5');
}

function volcano(g: G) {
  glow(g, '255,110,30', 0.85, 50, 32, 36);
  oval(g, '#5d5560', 38, 15, 11, 8);
  oval(g, '#6f6672', 51, 11, 13, 9);
  oval(g, '#5d5560', 65, 16, 11, 7);
  line(g, '#ffb02e', 2.6, 'M49 34Q46 23 35 26', 'M51 34Q55 21 66 27', 'M50 34L50 21');
  for (const [x, y, r] of [[31, 30, 2.4], [70, 32, 2.6], [42, 19, 1.8], [59, 18, 2]] as const) oval(g, '#ffd35a', x, y, r);
  fill(g, '#4a3036', 'M2 90Q26 74 38 37L62 37Q74 74 98 90Z');
  fill(g, '#5f3f44', 'M2 90Q26 74 38 37L46 37Q42 70 26 90Z');
  fill(g, '#ff5a1f', 'M37.5 38Q50 32 62.5 38L66 50Q68 57 72 63Q75 70 70 70Q65 68 62 58Q60 51 58 56Q57 63 59 74Q61 86 56 93L45 93Q50 82 47 70Q45 58 43 58Q41 60 38 70Q34 80 29 79Q26 76 30 68Q35 58 35 48Z');
  fill(g, '#ffc53d', 'M42 38.5Q50 35 58 38.5Q56 44 54 51Q52 62 54 74Q56 84 52 93L49 93Q53 82 50 70Q48 56 46 51Q44 43 42 38.5Z');
  fill(g, '#2a1b20', 'M0 90Q16 82 31 88Q50 94 68 87Q85 82 100 90L100 100L0 100Z');
}

function fairy(g: G) {
  glow(g, '255,220,250', 0.55, 50, 48, 44);
  both(g, () => {
    fill(g, 'rgba(150,235,255,0.85)', 'M48 46Q36 14 12 14Q4 30 18 42Q30 51 48 49Z');
    fill(g, 'rgba(205,165,255,0.85)', 'M48 50Q24 50 18 64Q18 78 30 76Q43 70 49 53Z');
    line(g, 'rgba(255,255,255,0.75)', 1.2, 'M46 46Q34 28 18 21', 'M46 48Q30 44 17 32', 'M46 52Q34 58 25 69');
  });
  line(g, '#ffd9bd', 3.2, 'M47 74L45 91', 'M53 74L56 90');
  fill(g, '#ff6fae', 'M44 43L56 43L55 54L66 74L58 72L54 78L50 73L46 78L42 72L34 74L45 54Z');
  line(g, '#ffd9bd', 3, 'M45 45Q37 52 36 60', 'M55 45Q64 44 70 36');
  line(g, '#fff3c4', 1.5, 'M69 39L77 25');
  star(g, '#fff07a', 78, 22, 8);
  oval(g, '#ffd9bd', 50, 33, 8.5, 9);
  fill(g, '#8c4a1e', 'M41 34Q39 21 50 21Q61 21 59 34Q57 27 50 27Q44 27 41 34Z');
  oval(g, '#8c4a1e', 50, 19, 4.5, 4);
  oval(g, '#3a2320', 46.8, 34, 1.1, 1.5);
  oval(g, '#3a2320', 53.2, 34, 1.1, 1.5);
  line(g, '#c2506a', 1, 'M47.5 38Q50 40 52.5 38');
  star(g, '#ffffff', 86, 38, 4);
  star(g, '#ffffff', 14, 84, 4);
  star(g, '#fff07a', 80, 82, 5);
}

/** Infinity as they look in the world (`InfinityBody.tsx`): a violet body in a net of light, seen face on. */
function infinityBody(g: G, x: number, y: number, r: number) {
  glow(g, '120,255,250', 0.9, x, y, r * 1.8);
  oval(g, '#5a22c8', x, y, r);
  const at = (step: number, far: number) => `${x + Math.sin((step * TAU) / 6) * far} ${y - Math.cos((step * TAU) / 6) * far}`;
  const net = [`M${[0, 1, 2, 3, 4, 5].map((i) => at(i, r)).join('L')}Z`, `M${[0, 2, 4].map((i) => at(i, r * 0.6)).join('L')}Z`];
  for (const i of [0, 2, 4]) for (const to of [i - 1, i, i + 1]) net.push(`M${at(i, r * 0.6)}L${at(to, r)}`);
  line(g, '#7ff7f2', 1.2, ...net);
}
/** The Milky Way from one corner of the sky to the other, with Infinity at its heart. */
function heavens(g: G) {
  g.save();
  g.translate(50, 50);
  g.rotate(-0.72);
  // Along the band: how far out, how thick, and what light.
  for (const [x, far, thick, rgb, strength] of [
    [0, 92, 0.36, '70,95,215', 0.8], [0, 76, 0.24, '165,95,225', 0.75], [-36, 30, 0.34, '90,190,255', 0.5],
    [38, 30, 0.34, '240,110,190', 0.5], [0, 58, 0.17, '255,205,225', 0.75], [0, 30, 0.6, '255,225,165', 0.95],
  ] as const) {
    g.save();
    g.translate(x, 0);
    g.scale(1, thick);
    glow(g, rgb, strength, 0, 0, far);
    g.restore();
  }
  // The dark lane of dust down its middle, which forks.
  fill(g, 'rgba(22,10,42,0.62)',
    'M-80 1Q-62 -4 -48 0Q-36 4 -24 0Q-12 -4 -2 0Q10 4 22 0Q36 -5 50 0Q62 4 80 0Q62 9 48 5Q36 1 24 5Q12 9 0 4Q-12 1 -24 5Q-36 9 -48 4Q-62 1 -80 1Z',
    'M8 2Q24 -8 40 -8Q54 -8 66 -12Q54 -4 40 -5Q26 -4 14 4Z', 'M-14 2Q-28 11 -42 10Q-54 9 -64 13Q-54 6 -42 7Q-30 7 -20 1Z');
  // Its stars, scattered by the golden angle so that they are the same every time, thickest in the band.
  for (let i = 1; i <= 190; i++) {
    const across = ((i * 0.618034) % 1) * 2 - 1;
    const band = i % 5 !== 0;
    const x = (((i * 0.7548777) % 1) * 2 - 1) * 72;
    const y = band ? across * Math.abs(across) * 19 : across * 70;
    oval(g, i % 7 === 0 ? '#ffe3b0' : i % 4 === 0 ? '#bcd6ff' : '#ffffff', x, y, 0.3 + ((i * 0.56984) % 1) * 0.55);
  }
  g.restore();
  for (const [x, y, r] of [[18, 20, 4], [84, 78, 4.5], [30, 90, 3], [70, 10, 3], [90, 46, 2.6], [9, 52, 2.6]] as const) star(g, '#ffffff', x, y, r);
  const loop = 'M50 50C55 42.5 60 39 65.5 39C72 39 76 44 76 50C76 56 72 61 65.5 61C60 61 55 57.5 50 50C45 42.5 40 39 34.5 39C28 39 24 44 24 50C24 56 28 61 34.5 61C40 61 45 57.5 50 50Z';
  line(g, 'rgba(255,255,255,0.95)', 6.5, loop);
  const light = g.createLinearGradient(24, 0, 76, 0);
  light.addColorStop(0, '#18b9d6');
  light.addColorStop(0.5, '#7a35ee');
  light.addColorStop(1, '#18b9d6');
  g.lineWidth = 4;
  g.strokeStyle = light;
  g.stroke(new Path2D(loop));
  infinityBody(g, 50, 50, 8.5);
}

/** The dragon the world's own night sky has, from the chart that the bar's board and the star hunt use too. */
const DRAGON = CONSTELLATIONS.find((c) => c.id === 'dragon')!;

function night(g: G) {
  glow(g, '120,90,220', 0.55, 36, 40, 42);
  glow(g, '60,130,220', 0.45, 68, 62, 36);
  // From the chart's degrees, north up, to the picture.
  const stars = DRAGON.stars.map(({ x, y, mag }) => ({ x: 50.9 + x * 3.4, y: 66 - y * 3.4, r: 2.6 + mag * 4 }));
  const lines = DRAGON.lines.map(([from, to]) => `M${stars[from].x} ${stars[from].y}L${stars[to].x} ${stars[to].y}`);
  // The dragon himself, faintly, behind his stars.
  line(g, 'rgba(120,170,255,0.2)', 7, lines.join(''));
  line(g, 'rgba(190,210,255,0.8)', 1.2, ...lines);
  for (const { x, y, r } of stars) star(g, '#ffffff', x, y, r);
  // A falling star.
  const tail = g.createLinearGradient(96, 5, 74, 22);
  tail.addColorStop(0, 'rgba(255,240,180,0)');
  tail.addColorStop(1, '#fff0b4');
  g.fillStyle = tail;
  g.fill(new Path2D('M97 4L73 19.5L75.5 23Z'));
  star(g, '#fff6cf', 74, 21.5, 7);
  for (const [x, y, r] of [[10, 14, 1.3], [24, 22, 1], [32, 9, 1.6], [58, 12, 1.2], [90, 32, 1.4], [12, 40, 1.1], [14, 90, 1.5], [30, 92, 1], [56, 91, 1.5], [88, 88, 1.1], [80, 74, 1.2], [26, 58, 0.9]] as const) oval(g, '#dfe7ff', x, y, r);
}

function sun(g: G) {
  glow(g, '255,235,120', 0.9, 50, 50, 50);
  g.save();
  g.translate(50, 50);
  for (let i = 0; i < 16; i++) {
    g.rotate(TAU / 16);
    fill(g, i % 2 ? '#ff9a1f' : '#ffd23c', i % 2 ? 'M-5 -24L5 -24L0 -37Z' : 'M-6 -24L6 -24Q4 -36 0 -46Q-4 -36 -6 -24Z');
  }
  g.restore();
  oval(g, '#ffb21f', 50, 50, 26);
  oval(g, '#ffdc50', 50, 50, 22.5);
  both(g, () => {
    line(g, '#b8590c', 2, 'M37 46Q41.5 41 46 46');
    oval(g, '#ffa54a', 37, 55, 3.6, 2.6);
  });
  line(g, '#b8590c', 2.2, 'M42 57Q50 65 58 57');
}

function moon(g: G) {
  glow(g, '200,220,255', 0.7, 46, 50, 50);
  fill(g, '#eef1f8', 'M62 12Q26 8 16 40Q8 72 38 87Q64 96 82 72Q56 80 46 56Q38 30 62 12Z');
  fill(g, '#c5cddf', 'M46 56Q38 30 62 12Q30 24 36 56Q44 84 82 72Q56 80 46 56Z');
  for (const [x, y, r] of [[25, 45, 4.5], [30, 66, 6], [47, 82, 4], [33, 29, 3], [21, 58, 2.2]] as const) {
    oval(g, '#a9b4cc', x, y, r);
    oval(g, '#d6dceb', x + r * 0.2, y + r * 0.2, r * 0.75);
  }
  star(g, '#fff6cf', 70, 38, 8);
  star(g, '#ffffff', 86, 22, 5);
  star(g, '#ffffff', 84, 54, 4);
}

function brain(g: G) {
  glow(g, '120,240,255', 0.6, 50, 48, 48);
  fill(g, '#c65b86', 'M54 70L68 70Q69 82 63 92L55 92Q58 80 54 70Z');
  oval(g, '#d9709a', 72, 70, 13, 9, -0.2);
  line(g, '#a53f6c', 1.5, 'M62 69Q72 65 83 66', 'M62 73Q73 70 83 71', 'M65 77Q73 75 80 75');
  const shape = 'M14 54Q7 43 16 34Q18 22 31 20Q39 10 51 14Q63 9 71 18Q84 20 86 33Q95 42 89 53Q88 65 75 65Q68 70 60 67Q52 73 44 69Q38 77 28 72Q18 72 19 62Q13 60 14 54Z';
  fill(g, '#ff9dbd', shape);
  line(g, '#a53f6c', 2.5, shape);
  line(g, '#c65b86', 2.6,
    'M51 14Q44 21 49 28Q55 35 48 42', 'M19 62Q31 63 37 55Q46 50 55 56Q64 61 74 54',
    'M16 34Q25 33 28 40Q31 47 24 51', 'M31 20Q30 28 37 30Q42 33 39 40', 'M71 18Q62 22 65 30Q69 37 61 42Q56 46 59 50',
    'M86 33Q77 32 75 39Q74 46 81 48', 'M44 69Q42 64 46 61', 'M75 65Q74 61 77 59');
  line(g, 'rgba(255,255,255,0.7)', 2, 'M23 30Q26 25 31 25', 'M42 18Q45 17 47 18');
  star(g, '#a8f6ff', 13, 16, 6);
  star(g, '#a8f6ff', 90, 14, 5);
  star(g, '#a8f6ff', 12, 86, 5);
}

function sunset(g: G) {
  glow(g, '255,225,120', 0.95, 50, 60, 48);
  fill(g, '#ffe066', 'M22 62A28 28 0 0 1 78 62Z');
  fill(g, '#ff9b3d', 'M22.5 57L77.5 57L78 62L22 62Z', 'M25 49L75 49L76 52L24 52Z');
  fill(g, 'rgba(255,190,200,0.75)', 'M4 30Q14 25 24 29Q34 25 42 31Q24 34 4 30Z', 'M60 22Q72 17 80 21Q90 18 97 23Q80 27 60 22Z');
  line(g, '#4a1c48', 1.8, 'M30 20Q34 16 37 20Q40 16 44 20', 'M46 11Q49 8 51 11Q53 8 56 11');
  fill(g, '#4b2a6b', 'M0 62L100 62L100 100L0 100Z');
  for (const [y, half] of [[67, 25], [73, 19], [79, 22], [85, 13], [91, 16]] as const) line(g, '#ffb84d', 2.4, `M${50 - half} ${y}L${50 + half} ${y}`);
}

export const MONTH_ART: Readonly<Record<MonthName, MonthArt>> = {
  Felis: { sky: ['#f6c667', '#d9803a'], draw: cat },
  Drakon: { sky: ['#2b3f63', '#10182c'], draw: dragon },
  Phialis: { sky: ['#2b1a5c', '#150b30'], draw: flask },
  Corsair: { sky: ['#6fb7cf', '#f2d9a4'], ground: ['#1c6f96', 86], draw: pirateShip },
  Mortis: { sky: ['#1c2b30', '#0a1013'], draw: reaper },
  Olympis: { sky: ['#2a1330', '#a83a22'], ground: ['#2a1b20', 90], draw: volcano },
  Faelune: { sky: ['#2d7a5e', '#123a3a'], draw: fairy },
  Aetheris: { sky: ['#0a0a2c', '#23114a'], draw: heavens },
  Noctara: { sky: ['#070a24', '#1b1f57'], draw: night },
  Solvaris: { sky: ['#e8641b', '#ffb13d'], draw: sun },
  Lunaris: { sky: ['#101b3d', '#33457c'], draw: moon },
  Eternis: { sky: ['#0f3d52', '#08202e'], draw: brain },
  Vesperis: { sky: ['#4b2a6b', '#ff7a45'], ground: ['#4b2a6b', 62], draw: sunset },
};

/** Draw a month's picture to fill a box as wide or wider than it is high. `at` is how far along the box the picture stands, 0 to 1. */
export function drawMonth(g: G, name: MonthName, x: number, y: number, w: number, h: number, at = 0.5) {
  const art = MONTH_ART[name];
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  const sky = g.createLinearGradient(0, y, 0, y + h * (art.ground ? art.ground[1] / 100 : 1));
  sky.addColorStop(0, art.sky[0]);
  sky.addColorStop(1, art.sky[1]);
  g.fillStyle = sky;
  g.fillRect(x, y, w, h);
  if (art.ground) {
    g.fillStyle = art.ground[0];
    g.fillRect(x, y + (h * art.ground[1]) / 100, w, h);
  }
  g.translate(x + (w - h) * at, y);
  g.scale(h / 100, h / 100);
  art.draw(g);
  g.restore();
}
