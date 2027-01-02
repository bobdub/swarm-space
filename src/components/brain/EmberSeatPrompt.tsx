/** EmberSeatPrompt — sit down on a chair, stool or bed in the houses of Ember's Brew, or on the stool by the volcano's vent. Walking off gets you up too. */
import { useEffect, useState } from 'react';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { seatNear, seatWorldPos, type EmberSeat } from '@/lib/brain/emberIsle/emberSeats';
import { selfFeet } from '@/lib/brain/emberIsle/selfFeet';
import { isByEmberIsle } from '@/lib/brain/emberIsle/emberIsleSite';
import { craterStoolNear, isByCraterStool } from '@/lib/brain/craterStool';
import { isSeated, leaveSeat, takePlainSeat } from '@/lib/pub/seating';

export function EmberSeatPrompt({ selfId }: { selfId: string }) {
  const [seat, setSeat] = useState<EmberSeat | null>(null);
  const [mine, setMine] = useState(false);
  useEffect(() => {
    const poll = () => {
      const me = selfFeet(selfId), isle = !!me && isByEmberIsle(me.normal), here = isle || (!!me && isByCraterStool(me.normal));
      const seated = here && isSeated();
      setMine(seated);
      setSeat(!me || !here || seated ? null : (isle ? seatNear : craterStoolNear)(me.normal, me.elevation));
    };
    poll();
    const timer = window.setInterval(poll, 250);
    return () => window.clearInterval(timer);
  }, [selfId]);
  if (mine) return <GameAction testId="ember-stand-up" order={0} label="Stand up" text="Stand up" onRelease={() => { leaveSeat(); setMine(false); }} />;
  if (!seat) return null;
  const where = seat.kind === 'bed' ? 'on the bed' : `on the ${seat.kind}`;
  return <GameAction testId="ember-sit" order={0} label={`Sit down ${where}`} text="Sit down" onRelease={() => { if (takePlainSeat(selfId, () => seatWorldPos(seat))) setMine(true); }} />;
}
