/**
 * craftedTools — hand tools that are made once from gathered materials.
 *
 * The first time a player takes one from the Tools section its cost is
 * spent; after that it is theirs, on every device of their account
 * (`account/accountMirror.ts`), and goes into the hand for free, the way the
 * other hand tools do.
 */
import { FISHING_ROD_ID, type Prefab } from '@/lib/brain/prefabHouseCatalog';
import { UNICYCLE_ID } from '@/lib/brain/unicycle';
import { checkAffordable, describeMissing, prefabCostFor, spendMaterials, type MaterialCost } from '@/lib/world/materials';

const KEY = 'crafted-tools:';
/** Tools that cost their materials the first time. */
const CRAFTED: ReadonlySet<string> = new Set([FISHING_ROD_ID, UNICYCLE_ID]);

function made(actorId: string): string[] {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(KEY + actorId) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Does this player still have to make the tool before holding it? */
export function needsCrafting(prefabId: string, actorId: string): boolean {
  return CRAFTED.has(prefabId) && !made(actorId).includes(prefabId);
}

/** What taking this item costs the player now. */
export function costToTake(prefab: Prefab, actorId: string | undefined): MaterialCost {
  return CRAFTED.has(prefab.id) && !needsCrafting(prefab.id, actorId ?? 'local') ? {} : prefabCostFor(prefab);
}

/** Make the tool if it isn't made yet. Returns what is missing, or null when it is in hand. */
export function craftTool(prefab: Prefab, actorId: string): string | null {
  if (!needsCrafting(prefab.id, actorId)) return null;
  const cost = prefabCostFor(prefab);
  const afford = checkAffordable(cost);
  if (!afford.ok) return describeMissing(afford.missing);
  if (!spendMaterials(cost)) return 'Materials were used elsewhere.';
  addMadeTools(actorId, [prefab.id]);
  return null;
}

/** Tools this player has made. */
export function listMadeTools(actorId: string): string[] {
  return made(actorId);
}

/** Count these as made, whether here or on another of the player's devices. */
export function addMadeTools(actorId: string, prefabIds: readonly string[]): void {
  const have = new Set(made(actorId));
  const added = prefabIds.filter((id) => CRAFTED.has(id) && !have.has(id));
  if (added.length === 0) return;
  try {
    globalThis.localStorage?.setItem(KEY + actorId, JSON.stringify([...have, ...added]));
  } catch { /* storage blocked: it lasts until it is put away */ }
}
