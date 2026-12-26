import { beeLap } from '@/lib/arcade/house/beeLap';
import { CARGO, HOLD } from '@/lib/arcade/house/cargo';
import { MAZE } from '@/lib/arcade/house/honeyMaze';
import { fitText } from './canvasTexture';

/** The art on the house's upright machines, drawn in code. All of it is ours. */

type Draw = (ctx: CanvasRenderingContext2D) => void;
export interface MachineArt {
  /** The sides and the lower front. */
  body: string;
  /** The edge all round the sides. */
  edge: string;
  sign: Draw;
  front: Draw;
  deck: Draw;
  /** Left to right on the deck, and how far down it. */
  buttons: ReadonlyArray<readonly [number, number, string]>;
  /** The game playing by itself. `demo` is called once, and what it returns ten times a second. */
  screen: { width: number; height: number; demo: () => (ctx: CanvasRenderingContext2D, step: number) => void };
}

// ── Honey Chase ──────────────────────────────────────────────────────────

const CELL = 16;
const TOP = 26;
const COLS = MAZE[0].length;
const ROWS = MAZE.length;
const WASPS = ['#ef4444', '#fb923c', '#38bdf8', '#c084fc'];

/** A bee, or a wasp in another colour, `size` pixels long and flying right unless `left`. */
function bug(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, left = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale((left ? -1 : 1) * size / 26, size / 26);
  ctx.fillStyle = 'rgba(186,230,253,0.95)';
  for (const [wx, turn] of [[-3, -0.4], [3, 0.4]]) { ctx.beginPath(); ctx.ellipse(wx, -10, 4.5, 7, turn, 0, 7); ctx.fill(); }
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(0, 0, 12, 9, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#1c1917';
  ctx.fillRect(-7, -7, 3, 14); ctx.fillRect(-1.5, -8.6, 3, 17.2);
  ctx.beginPath(); ctx.moveTo(-11, -2.5); ctx.lineTo(-17, 0); ctx.lineTo(-11, 2.5); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(7, -2, 3.2, 0, 7); ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.beginPath(); ctx.arc(8, -2, 1.6, 0, 7); ctx.fill();
  ctx.restore();
}

function comb(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx.lineTo(x + r * Math.sin(i * Math.PI / 3), y + r * Math.cos(i * Math.PI / 3));
  ctx.closePath();
}

const drawSign = (ctx: CanvasRenderingContext2D) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#f0f9ff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath(); ctx.moveTo(30 + i * 16, H - 26 - i * 13); ctx.lineTo(300 - i * 14, H - 60 - i * 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(W - 30 - i * 16, H - 26 - i * 13); ctx.lineTo(W - 300 + i * 14, H - 60 - i * 5); ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [shift, color] of [[10, '#7c2d12'], [5, '#0ea5e9'], [0, '#facc15']] as const) {
    ctx.fillStyle = color;
    fitText(ctx, 'HONEY CHASE', W / 2 + shift, H * 0.38 + shift, 150, W - 90);
  }
  bug(ctx, W / 2 + 80, H * 0.8, 105, '#facc15');
  bug(ctx, W / 2 - 80, H * 0.8, 105, '#38bdf8');
};

const drawFront = (ctx: CanvasRenderingContext2D) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1c1917';
  fitText(ctx, 'SWARM ARCADE', W / 2, 44, 54, W - 120);
  ctx.lineWidth = 6;
  for (let row = 0; row < 3; row++) for (let i = 0; i < 9; i++) {
    comb(ctx, 20 + i * 62 + (row % 2) * 31, H - 24 - row * 54, 34);
    ctx.fillStyle = (i + row) % 3 ? '#ca8a04' : '#92400e';
    ctx.fill();
    ctx.strokeStyle = '#1c1917';
    ctx.stroke();
  }
  bug(ctx, W * 0.36, H - 95, 150, '#38bdf8');
  bug(ctx, W * 0.68, H - 85, 170, '#facc15');
};

/** The panel round the stick and the buttons, `does` being what the stick does. */
const deckOf = (does: string, frame: string, middle: string): Draw => (ctx) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#0c0a09';
  ctx.fillRect(0, 0, W, H);
  ctx.setLineDash([3, 9]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = frame;
  ctx.strokeRect(20, 22, 150, H - 44);
  ctx.strokeRect(W - 170, 22, 150, H - 44);
  ctx.setLineDash([]);
  ctx.strokeStyle = middle;
  ctx.strokeRect(W / 2 - 62, 22, 124, H - 44);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ef4444';
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(W / 2 + s * 54, H / 2); ctx.lineTo(W / 2 + s * 38, H / 2 - 13); ctx.lineTo(W / 2 + s * 38, H / 2 + 13); ctx.fill(); }
  ctx.fillStyle = '#ffffff';
  fitText(ctx, does, W / 2, H - 40, 22, 100);
  fitText(ctx, 'START', 95, H - 40, 22, 100);
};

/** The maze itself, which never changes. */
function drawMaze(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL;
  canvas.height = ROWS * CELL + TOP;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#120a03';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  MAZE.forEach((row, y) => [...row].forEach((c, x) => {
    if (c !== '#') return;
    comb(ctx, (x + 0.5) * CELL, (y + 0.5) * CELL + TOP, CELL * 0.56);
    ctx.fillStyle = '#b45309';
    ctx.fill();
    comb(ctx, (x + 0.5) * CELL, (y + 0.5) * CELL + TOP, CELL * 0.33);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
  }));
  return canvas;
}

/** The game playing by itself: a bee goes round the maze with the wasps after it. */
function drawDemo(ctx: CanvasRenderingContext2D, maze: HTMLCanvasElement, lap: ReturnType<typeof beeLap>, step: number) {
  ctx.drawImage(maze, 0, 0);
  const at = step % lap.length;
  const eaten = new Set(lap.slice(0, at + 1).map(([x, y]) => `${x},${y}`));
  MAZE.forEach((row, y) => [...row].forEach((c, x) => {
    if ((c !== '.' && c !== 'o') || eaten.has(`${x},${y}`)) return;
    ctx.fillStyle = c === 'o' ? '#f9a8d4' : '#fef3c7';
    ctx.beginPath(); ctx.arc((x + 0.5) * CELL, (y + 0.5) * CELL + TOP, c === 'o' ? 5 : 2, 0, 7); ctx.fill();
  }));
  const fly = (index: number, color: string) => {
    const [x, y] = lap[(index + lap.length) % lap.length];
    const [next] = lap[(index + 1 + lap.length) % lap.length];
    bug(ctx, (x + 0.5) * CELL, (y + 0.5) * CELL + TOP, 21, color, next < x);
  };
  WASPS.forEach((color, i) => fly(at - 5 - i * 3, color));
  fly(at, '#facc15');
  ctx.fillStyle = '#fde68a';
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(`SCORE ${eaten.size * 10}`, 6, TOP / 2);
  ctx.textAlign = 'right';
  if (step % 10 < 6) ctx.fillText('INSERT COIN', COLS * CELL - 6, TOP / 2);
}

export const BEE_ART: MachineArt = {
  body: '#eab308', edge: '#b91c1c', sign: drawSign, front: drawFront, deck: deckOf('FLY', '#facc15', '#38bdf8'),
  buttons: [[-0.35, 0.03, '#f8fafc'], [-0.23, 0.03, '#facc15'], [0.22, 0, '#ef4444'], [0.3, 0, '#f8fafc'], [0.38, 0, '#f8fafc']],
  screen: {
    width: COLS * CELL, height: ROWS * CELL + TOP,
    demo: () => {
      const maze = drawMaze();
      const lap = beeLap();
      return (ctx, step) => drawDemo(ctx, maze, lap, step);
    },
  },
};

// ── Cargo Drop ───────────────────────────────────────────────────────────

function crate(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = Math.max(1, size / 16);
  const inset = size * 0.18;
  ctx.strokeRect(x + inset, y + inset, size - inset * 2, size - inset * 2);
  ctx.beginPath(); ctx.moveTo(x + inset, y + size - inset); ctx.lineTo(x + size - inset, y + inset); ctx.stroke();
}

function waves(ctx: CanvasRenderingContext2D, top: number, color: string) {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 8) ctx.lineTo(x, top + Math.sin(x / 34) * 9);
  ctx.lineTo(W, H);
  ctx.fill();
}

const cargoSign: Draw = (ctx) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#fff7ed';
  ctx.fillRect(0, 0, W, H);
  waves(ctx, H * 0.82, '#0e7490');
  CARGO.forEach(({ color }, i) => crate(ctx, 60 + i * 102, H * 0.62 + (i % 3) * 8, 66, color));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [shift, color] of [[9, '#0c4a6e'], [0, '#ea580c']] as const) {
    ctx.fillStyle = color;
    fitText(ctx, 'CARGO DROP', W / 2 + shift, H * 0.33 + shift, 150, W - 90);
  }
};

const cargoFront: Draw = (ctx) => {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff7ed';
  fitText(ctx, 'SWARM ARCADE', W / 2, 44, 54, W - 120);
  // A ship low in the water under her load.
  for (const [row, count] of [[0, 5], [1, 3], [2, 1]]) {
    for (let i = 0; i < count; i++) crate(ctx, W / 2 - count * 24 + i * 48, H - 158 - row * 48, 48, CARGO[(row * 4 + i) % CARGO.length].color);
  }
  ctx.fillStyle = '#431407';
  ctx.beginPath(); ctx.moveTo(70, H - 112); ctx.lineTo(W - 50, H - 112); ctx.lineTo(W - 110, H - 30); ctx.lineTo(120, H - 30); ctx.fill();
  waves(ctx, H - 52, '#0c4a6e');
};

/** One round for the screen: pieces of the game that fill the hold's lowest decks exactly, in the order they come down. */
export const CARGO_ROUND: ReadonlyArray<{ piece: number; x: number; y: number; turns: number }> = [
  { piece: 0, x: 0, y: 17, turns: 0 }, { piece: 8, x: 4, y: 16, turns: 0 }, { piece: 7, x: 6, y: 17, turns: 0 }, { piece: 1, x: 0, y: 15, turns: 0 },
  { piece: 7, x: 6, y: 16, turns: 0 }, { piece: 1, x: 2, y: 15, turns: 0 }, { piece: 8, x: 4, y: 15, turns: 2 }, { piece: 7, x: 6, y: 15, turns: 0 },
];

/** A piece's crates, turned a number of times to the right. */
export function cargoCells(piece: number, turns: number): Array<[number, number]> {
  let shape = CARGO[piece].rows.map((row) => [...row]);
  for (let i = 0; i < turns; i++) shape = shape[0].map((_, x) => shape.map((row) => row[x]).reverse());
  return shape.flatMap((row, y) => row.flatMap((c, x): Array<[number, number]> => (c === '#' ? [[x, y]] : [])));
}

const BOX = 18;
const cargoDemo = () => {
  const falls = CARGO_ROUND.map(({ y }) => y + 3);
  const round = falls.reduce((sum, n) => sum + n, 0) + 12;
  return (ctx: CanvasRenderingContext2D, step: number) => {
    const { width: W, height: H } = ctx.canvas;
    let left = step % round;
    ctx.fillStyle = '#0b1420';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#7c4a21';
    ctx.fillRect(0, TOP, 5, H); ctx.fillRect(W - 5, TOP, 5, H); ctx.fillRect(0, H - 5, W, 5);
    CARGO_ROUND.forEach(({ piece, x, y, turns }, i) => {
      if (left < 0) return;
      const at = Math.min(y, left - 2);
      left -= falls[i];
      // Everything ships at the end of the round: the decks blink.
      const color = left >= 0 && i === CARGO_ROUND.length - 1 && left % 4 < 2 ? '#fff7ed' : CARGO[piece].color;
      for (const [cx, cy] of cargoCells(piece, turns)) if (at + cy >= 0) crate(ctx, 5 + (x + cx) * BOX, TOP + (at + cy) * BOX, BOX, color);
    });
    ctx.fillStyle = '#0b1420';
    ctx.fillRect(0, 0, W, TOP);
    ctx.fillStyle = '#fbbf24';
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    if (step % 10 < 6) ctx.fillText('INSERT COIN', W / 2, TOP / 2);
  };
};

export const CARGO_ART: MachineArt = {
  body: '#0f766e', edge: '#ea580c', sign: cargoSign, front: cargoFront, deck: deckOf('MOVE', '#fb923c', '#5eead4'),
  buttons: [[-0.35, 0.03, '#f8fafc'], [-0.23, 0.03, '#fb923c'], [0.24, 0, '#22c55e'], [0.34, 0, '#ef4444']],
  screen: { width: HOLD.cols * BOX + 10, height: HOLD.rows * BOX + TOP + 5, demo: cargoDemo },
};
