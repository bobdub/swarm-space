/**
 * PlacementControls — the buttons for the building or piece in hand: turn it,
 * raise or lower it, Cancel and Place. They stand in the action dock, not at
 * the ghost, which moves about and took them with it.
 */
import { ArrowDown, ArrowUp, Check, RotateCcw, RotateCw, X } from 'lucide-react';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { Y_STEP } from '@/lib/world/buildGrid';
import { clearPendingCast, nudgeCastHeight, requestCastCommit, rotateCast, type PendingCast } from '@/lib/world/assetCaster';
import { buildingShape, isStructure } from '@/lib/world/structureShape';

const ICON = 'h-4 w-4';

export function PlacementControls({ cast }: { cast: PendingCast | null }) {
  if (cast?.kind !== 'prefab') return null;
  const prefabId = (cast.payload as { prefabId?: string } | undefined)?.prefabId ?? '';
  // A house or bar squares up with the land, so a smaller turn would be
  // rounded away; everything else turns 15° at a time.
  const step = buildingShape(prefabId) ? Math.PI / 2 : Math.PI / 12;
  return (
    <>
      <GameAction order={1} testId="placement-turn-left" label="Turn left" title="Turn left"
        icon={<RotateCcw className={ICON} />} onPress={() => rotateCast(-step)} />
      <GameAction order={2} testId="placement-turn-right" label="Turn right" title="Turn right (R)"
        icon={<RotateCw className={ICON} />} onPress={() => rotateCast(step)} />
      {!isStructure(prefabId) && (
        <>
          <GameAction order={3} testId="placement-raise" label="Raise" title="Raise"
            icon={<ArrowUp className={ICON} />} onPress={() => nudgeCastHeight(Y_STEP)} />
          <GameAction order={4} testId="placement-lower" label="Lower" title="Lower"
            icon={<ArrowDown className={ICON} />} onPress={() => nudgeCastHeight(-Y_STEP)} />
        </>
      )}
      <GameAction order={5} testId="placement-cancel" label="Cancel" title="Cancel (Esc)"
        icon={<X className={ICON} />} onRelease={clearPendingCast} />
      <GameAction order={6} testId="placement-place" label="Place" text="Place"
        className="bg-primary text-primary-foreground" icon={<Check className={ICON} />} onRelease={requestCastCommit} />
    </>
  );
}
