/**
 * groundFill — whose Dirt was put into a block of reshaped land, kept on this
 * device. Dug out again it goes back to the very bags it came from, so that Dirt
 * gathered offline is never made into tradable Dirt by way of the ground, nor
 * earns labour a second time. Dirt this device did not put there is taken for
 * offline Dirt.
 */
import { recordHarvest, restoreDraws, type BagDraw } from '@/lib/remix/harvestedInventory';

const STORAGE_KEY = 'brain-land-fill-v1';
const DIRT_KEY = 'good:dirt';

type Fills = Record<string, BagDraw[]>;
const isDraw = (d: BagDraw | null) => !!d && typeof d.key === 'string' && Number.isFinite(d.count) && d.count > 0;

function read(): Fills {
  try {
    const all = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '{}') as Fills | null;
    return all && typeof all === 'object' ? all : {};
  } catch { return {}; }
}
function write(all: Fills): void {
  try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { /* storage blocked or full: it counts as offline Dirt */ }
}

/** Dirt drawn from these bags went into the block. */
export function putFill(block: string, draws: readonly BagDraw[]): void {
  const all = read();
  all[block] = [...(Array.isArray(all[block]) ? all[block].filter(isDraw) : []), ...draws];
  write(all);
}

/** `count` Dirt that had been put into the block comes out, the last in first. */
export function takeFill(block: string, count: number): void {
  const all = read();
  const pile = Array.isArray(all[block]) ? all[block].filter(isDraw) : [];
  const back: BagDraw[] = [];
  let left = count;
  while (left > 0 && pile.length > 0) {
    const last = pile[pile.length - 1];
    const n = Math.min(left, last.count);
    back.push({ key: last.key, count: n });
    left -= n;
    if (n === last.count) pile.pop();
    else pile[pile.length - 1] = { ...last, count: last.count - n };
  }
  if (pile.length > 0) all[block] = pile; else delete all[block];
  write(all);
  restoreDraws(back);
  if (left > 0) recordHarvest(DIRT_KEY, left, 'offline');
}
