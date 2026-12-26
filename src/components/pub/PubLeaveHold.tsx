/**
 * PubLeaveHold — hold to leave the card table or the dartboard you are
 * playing at. The same press-and-hold as sitting down.
 */

import { usePressAndHold } from '@/hooks/usePressAndHold';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { leaveActiveTable } from '@/lib/pub/activeTableStore';

const LEAVE_HOLD_MS = 700;

export function PubLeaveHold({ label = 'Leave' }: { label?: string }) {
  const hold = usePressAndHold(leaveActiveTable, { durationMs: LEAVE_HOLD_MS });
  return (
    <GameAction
      testId="pub-leave-hold"
      label={`Press and hold to ${label.toLowerCase()}`}
      text={label}
      title="Hold to leave (Q)"
      hold={hold.bind}
      progress={hold.progress}
      onKeyboard={leaveActiveTable}
    />
  );
}
