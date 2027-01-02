/**
 * PrefabIcon — the picture on a build tile. Everything in the Tools tab is
 * drawn as what it is, a forged tool by the work it does with its head in
 * its own colour. Building pieces keep their material's colour swatch.
 */
import type { ReactNode } from 'react';
import { getToolAny, type ToolActionKind } from '@/lib/brain/toolCatalog';
import { rodColors } from '@/components/world/rodColors';
import { CORD, DARK_WOOD, GOLD, IRON, PENNANT, STONE, WOOD } from '@/components/world/toolLook';
import { UNICYCLE_ID } from '@/lib/brain/unicycle';
import { FIRE_PIT_ID, FISHING_ROD_ID, TRADING_STAND_ID, type Prefab } from '@/lib/brain/prefabHouseCatalog';

const EDGE = { stroke: '#1f2937', strokeOpacity: 0.45, strokeWidth: 0.6, strokeLinejoin: 'round' as const };

const shaft = (d: string, width = 2.2) => (
  <path d={d} stroke={WOOD} strokeWidth={width} strokeLinecap="round" fill="none" />
);

const knife = (head: string) => (
  <g transform="rotate(45 12 12)">
    <path d="M10 14V4.5Q10 1.5 13 0.5Q15 6 14 14Z" fill={head} {...EDGE} />
    <rect x="10.3" y="15" width="3.4" height="8" rx="1.5" fill={WOOD} {...EDGE} />
    <rect x="9.6" y="13.4" width="4.8" height="2.2" rx="0.8" fill={CORD} />
  </g>
);

const axe = (head: string) => (
  <g transform="rotate(25 12 12)">
    {shaft('M9.5 2.5V22')}
    <path d="M8 4.2L16 2.2Q20 7.2 16 12.4L8 9.4Z" fill={head} {...EDGE} />
    <path d="M8 5.2h3M8 6.9h3M8 8.6h3" stroke={CORD} strokeWidth="1" />
  </g>
);

const shovel = (head: string) => (
  <g transform="rotate(35 12 12)">
    {shaft('M12 1.5V14')}
    {shaft('M9.4 1.4H14.6')}
    <path d="M7.6 12.6H16.4V17Q16.4 21 12 23.4Q7.6 21 7.6 17Z" fill={head} {...EDGE} />
    <path d="M10.7 12h2.6M10.7 13.6h2.6" stroke={CORD} strokeWidth="1" />
  </g>
);

const pick = (head: string) => (
  <g transform="rotate(30 12 12)">
    {shaft('M12 4V23')}
    <path d="M1.5 9.5Q12 -1.5 22.5 9.5Q12 4.6 1.5 9.5Z" fill={head} {...EDGE} />
    <path d="M10.6 4.2h2.8M10.6 6h2.8" stroke={CORD} strokeWidth="1" />
  </g>
);

const sickle = (head: string) => (
  <g>
    <path d="M7.5 15.5Q1.5 6 10 2.2Q17 -0.2 22 6.5Q15 2.8 10.8 6.2Q7.4 9.4 10 14Z" fill={head} {...EDGE} />
    <path d="M9 15L13 22" stroke={WOOD} strokeWidth="3" strokeLinecap="round" />
  </g>
);

const rod = (pole: string) => (
  <>
    <path d="M2.5 22L18.5 2" stroke={pole} strokeWidth="1.5" strokeLinecap="round" />
    <path d="M2.5 22L6.5 17" stroke={DARK_WOOD} strokeWidth="2.8" strokeLinecap="round" />
    <circle cx="9" cy="15.8" r="1.8" fill={IRON} {...EDGE} />
    <path d="M18.5 2Q20.5 8 19.5 13" stroke="#e2e8f0" strokeWidth="0.7" fill="none" />
    <circle cx="19.5" cy="14.8" r="2" fill="#f8fafc" />
    <path d="M17.5 14.8a2 2 0 0 1 4 0Z" fill="#ef4444" />
    <path d="M19.5 16.8V20.4a1.5 1.5 0 0 1-3 0" stroke={STONE} strokeWidth="0.9" fill="none" strokeLinecap="round" />
  </>
);

const BY_ACTION: Partial<Record<ToolActionKind, (head: string) => ReactNode>> = {
  whittle: knife,
  chop: axe,
  dig: shovel,
  mine: pick,
  gather: sickle,
  fish: rod,
};

const BY_ID: Record<string, ReactNode> = {
  tool_knife_stone: knife(STONE),
  tool_axe_stone: axe(STONE),
  tool_shovel_stone: shovel(STONE),
  tool_pick_stone: pick(STONE),
  tool_pick_prospector: (
    <>
      {pick(IRON)}
      <path d="M15.5 18.5L18.5 16L22 17.8L22.4 21.4L18.6 23L15.4 21.6Z" fill={GOLD} {...EDGE} />
    </>
  ),
  tool_boundary_marker: (
    <>
      <path d="M8 3L19.5 6.8L8 10.8Z" fill={PENNANT} {...EDGE} />
      <path d="M5.8 2.5h2.4V19L7 23L5.8 19Z" fill={WOOD} {...EDGE} />
    </>
  ),
  tool_bucket_wood: (
    <>
      <path d="M4.2 8.5C4.2 -0.6 19.8 -0.6 19.8 8.5" stroke={IRON} strokeWidth="1.3" fill="none" />
      <path d="M3.6 8.5L6 21.2Q12 23.8 18 21.2L20.4 8.5Z" fill={WOOD} {...EDGE} />
      <path d="M8.2 10.5L9.3 22M12 11V22.6M15.8 10.5L14.7 22" stroke={DARK_WOOD} strokeWidth="0.7" />
      <path d="M4.3 12.6Q12 15.4 19.7 12.6M5.4 18.4Q12 21 18.6 18.4" stroke={IRON} strokeWidth="1.6" fill="none" />
      <ellipse cx="12" cy="8.5" rx="8.4" ry="2.5" fill={DARK_WOOD} stroke="#c58d55" strokeWidth="1" />
    </>
  ),
  [FISHING_ROD_ID]: rod(WOOD),
  [UNICYCLE_ID]: (
    <>
      <circle cx="12" cy="16" r="6.6" stroke="#2b2624" strokeWidth="2" fill="none" />
      <circle cx="12" cy="16" r="5.3" stroke={WOOD} strokeWidth="1" fill="none" />
      <path d="M12 10.7v10.6M6.7 16h10.6M8.3 12.3l7.4 7.4M15.7 12.3l-7.4 7.4" stroke={WOOD} strokeWidth="0.6" />
      <path d="M12 16V3.5" stroke={IRON} strokeWidth="1.7" />
      <path d="M12 16L15.6 18.2" stroke={IRON} strokeWidth="1.4" />
      <path d="M14.2 18.6h3.2" stroke={DARK_WOOD} strokeWidth="1.5" strokeLinecap="round" />
      <path d="M7 1.8Q12 3.4 17 1.2Q17.6 4.4 12 4.6Q7.4 4.6 7 1.8Z" fill={PENNANT} {...EDGE} />
    </>
  ),
  [FIRE_PIT_ID]: (
    <>
      <path d="M12 1.5Q18.5 8 17 13.5Q16 17.5 12 17.5Q8 17.5 7 13.5Q6.4 10.5 9 8Q9.4 10 10.6 10.4Q9.8 5.5 12 1.5Z" fill="#f97316" />
      <path d="M12.4 9Q15 12.4 14.4 14.8Q13.8 17 12 17Q10 17 9.7 14.8Q9.6 13 11.2 12Q12.4 11 12.4 9Z" fill="#fde047" />
      <g fill={STONE} {...EDGE}>
        <ellipse cx="4.6" cy="18.4" rx="3" ry="2.3" />
        <ellipse cx="19.4" cy="18.4" rx="3" ry="2.3" />
        <ellipse cx="9" cy="20.3" rx="3" ry="2.4" />
        <ellipse cx="15" cy="20.3" rx="3" ry="2.4" />
      </g>
    </>
  ),
  [TRADING_STAND_ID]: (
    <>
      <path d="M4.2 9V22M19.8 9V22" stroke={DARK_WOOD} strokeWidth="1.7" />
      <rect x="3" y="14.6" width="18" height="7.4" rx="0.6" fill={WOOD} {...EDGE} />
      <path d="M9 16.4V22M15 16.4V22" stroke={DARK_WOOD} strokeWidth="0.7" />
      <rect x="2.2" y="13.6" width="19.6" height="2" rx="0.6" fill={DARK_WOOD} />
      <path d="M4 2.5H20L23 9H1Z" fill="#f8efdc" />
      <path d="M4 2.5H7.2L5.4 9H1ZM10.4 2.5H13.6L14.2 9H9.8ZM16.8 2.5H20L23 9H18.6Z" fill="#dc4b3e" />
      <path d="M1 9h4.4a2.2 2.2 0 0 1-4.4 0ZM9.8 9h4.4a2.2 2.2 0 0 1-4.4 0ZM18.6 9H23a2.2 2.2 0 0 1-4.4 0Z" fill="#dc4b3e" />
      <path d="M5.4 9h4.4a2.2 2.2 0 0 1-4.4 0ZM14.2 9h4.4a2.2 2.2 0 0 1-4.4 0Z" fill="#f8efdc" />
    </>
  ),
  consumable_salt_rock: (
    <g {...EDGE}>
      <path d="M3 15L7 6L13 2.5L19.5 7L21.5 15.5L16 21.5H7Z" fill="#f3dcd8" />
      <path d="M7 6L13 2.5L19.5 7L13 10.5Z" fill="#fff7f5" />
      <path d="M13 10.5L19.5 7L21.5 15.5L16 21.5Z" fill="#dcb3ad" />
    </g>
  ),
};

/** The drawing for an item, or null when it has none. */
function drawingFor(prefabId: string): ReactNode {
  if (BY_ID[prefabId]) return BY_ID[prefabId];
  const tool = getToolAny(prefabId);
  // A rod is mostly pole, so it shows what that is made of.
  if (tool?.rod) return rod(rodColors(prefabId).pole);
  return (tool && BY_ACTION[tool.actionKind]?.(tool.color)) ?? null;
}

/** `className` sets the size; it holds for a drawing and a swatch alike. */
export function PrefabIcon({ prefab, className }: { prefab: Prefab; className: string }) {
  const drawing = drawingFor(prefab.id);
  if (drawing) {
    return (
      <svg viewBox="-1 -1 26 26" className={className} aria-hidden="true" data-testid={`tool-icon-${prefab.id}`}>
        {drawing}
      </svg>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${className} rounded-md border border-white/15`}
      style={{ background: prefab.color, boxShadow: `0 0 14px -4px ${prefab.color}` }}
    />
  );
}
