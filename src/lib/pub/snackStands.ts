/**
 * snackStands — where popcorn, sodas and candy are sold upstairs: one stand in
 * the viewing lounge, one in the arcade. `SnackStands` draws them, `pubLounge.ts`
 * makes them solid, and the menu is `SNACKS_MENU` in `barTab.ts`.
 *
 * Metres in the bar's site frame: r = right (east), f = forward (north).
 */
import { ARCADE, boxOf, type ArcadeSpot } from '@/lib/pub/pubArcade';
import type { SolidBox } from '@/lib/world/structureShape';

export const STAND = { width: 2.6, depth: 0.8, height: 1.05 } as const;
const back = STAND.depth / 2 + 0.1;

export type SnackRoom = 'lounge' | 'arcade';
export const SNACK_STANDS: ReadonlyArray<{ room: SnackRoom; spot: ArcadeSpot }> = [
  // Behind the sofas' left, against the back wall, facing the stairs.
  { room: 'lounge', spot: { r: 3.6, f: ARCADE.north - back, yaw: Math.PI } },
  // Against the lounge's wall, between the doorway and the desk.
  { room: 'arcade', spot: { r: ARCADE.east - back, f: -1.9, yaw: Math.PI / 2 } },
];

/** What a walker can't pass, heights over the floor upstairs. */
export const SNACK_SOLIDS: readonly SolidBox[] = SNACK_STANDS.map(({ spot }) => boxOf(spot, STAND));

export const SNACK_TAG = 'snack-stand';
/** A stand is a bar counter with another menu, so everything that knows `pub:bar:` treats it as one. */
const PREFIX = 'pub:bar:snacks@';
export const snackTableId = (room: SnackRoom): string => `${PREFIX}${room}`;
export const isSnackTable = (tableId: string | null | undefined): boolean => !!tableId?.startsWith(PREFIX);
