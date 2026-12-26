/**
 * Sites and authors this device wants nothing to do with. `siteStore` neither
 * keeps nor accepts what is listed here, so nothing of it is shown, held or
 * passed on. The list belongs to the device, not to an account, and never
 * leaves it.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { siteAddress } from './siteRecord';

export interface SiteBlock {
  kind: 'site' | 'author';
  /** The site's full address, or the author's id. */
  id: string;
  /** The title or name it went by, for the list of blocks. */
  label: string;
  at: number;
}

const KEY = networkScoped('swarm-site-blocks');

let read: { text: string | null; blocks: SiteBlock[]; ids: Set<string> } = { text: null, blocks: [], ids: new Set() };

const isBlock = (value: unknown): value is SiteBlock => {
  const b = value as Partial<SiteBlock> | null;
  return !!b && typeof b === 'object' && (b.kind === 'site' || b.kind === 'author')
    && typeof b.id === 'string' && typeof b.label === 'string' && typeof b.at === 'number';
};

/** Read from storage each time, so a block made in another tab counts here at once. */
function current() {
  const text = localStorage.getItem(KEY);
  if (text !== read.text) {
    let blocks: SiteBlock[] = [];
    try {
      const saved: unknown = JSON.parse(text ?? '[]');
      if (Array.isArray(saved)) blocks = saved.filter(isBlock);
    } catch { /* unreadable: nothing is blocked */ }
    read = { text, blocks, ids: new Set(blocks.map(({ id }) => id)) };
  }
  return read;
}

const save = (blocks: SiteBlock[]) => localStorage.setItem(KEY, JSON.stringify(blocks));

/** Newest first. */
export const listBlocks = (): SiteBlock[] => [...current().blocks].sort((a, b) => b.at - a.at);

/** What stands in the way of this site: its author's block counts before its own. */
export function blockOn(site: { name: string; authorId: string }): SiteBlock['kind'] | null {
  const { ids } = current();
  if (ids.has(site.authorId)) return 'author';
  return ids.has(siteAddress(site)) ? 'site' : null;
}

export function addBlock(block: SiteBlock): void {
  save([...current().blocks.filter(({ id }) => id !== block.id), block]);
}

export function removeBlock(id: string): void {
  save(current().blocks.filter((block) => block.id !== id));
}
