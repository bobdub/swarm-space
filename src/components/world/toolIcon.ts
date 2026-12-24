/**
 * toolIcon — maps a held tool to the icon shown on its Use button, so the
 * HUD shows an axe for the axe, a pick for the pick, and so on. Anything
 * without a known action (or a non-tool prefab) falls back to the hammer.
 */
import { Axe, Fish, Flag, Hammer, Pickaxe, Shovel, Slice, Wheat, createLucideIcon, type LucideIcon } from 'lucide-react';
import { isBucket } from '@/components/world/BucketModel';
import { getToolAny, type ToolActionKind } from '@/lib/brain/toolCatalog';

/** Lucide only has a paint bucket, so the wooden one is drawn in its style. */
export const BucketIcon = createLucideIcon('Bucket', [
  ['path', { d: 'M3 11C3 -1 21 -1 21 11', key: 'handle' }],
  ['ellipse', { cx: '12', cy: '11', rx: '9', ry: '2.5', key: 'rim' }],
  ['path', { d: 'M3 11l2.4 9.4C8 22.6 16 22.6 18.6 20.4L21 11', key: 'body' }],
]);

const ACTION_ICONS: Record<ToolActionKind, LucideIcon> = {
  whittle: Slice,
  chop: Axe,
  dig: Shovel,
  mine: Pickaxe,
  gather: Wheat,
  claim: Flag,
  fish: Fish,
};

export function toolIconFor(prefabId: string): LucideIcon {
  if (isBucket(prefabId)) return BucketIcon;
  const kind = getToolAny(prefabId)?.actionKind;
  return (kind && ACTION_ICONS[kind]) || Hammer;
}
