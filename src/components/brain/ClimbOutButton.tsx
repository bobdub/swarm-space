import { useEffect, useState } from 'react';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { facingForward } from '@/lib/brain/facing';

/** Shown while the player is down a dug hole, on any world, or beside the wall of a wide one: puts them back on the ground behind where they look. */
export function ClimbOutButton({ selfId }: { selfId: string }) {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const poll = () => setDown(getBrainPhysics().wallsRound(selfId) !== null);
    poll();
    const id = window.setInterval(poll, 200);
    return () => window.clearInterval(id);
  }, [selfId]);
  if (!down) return null;
  const climb = () => {
    const physics = getBrainPhysics();
    const f = facingForward(physics.getIntent(selfId)) ?? [0, 0, 1];
    physics.climbOut(selfId, [-f[0], -f[1], -f[2]]);
    setDown(false);
  };
  return <GameAction label="Climb out" text="Climb out" testId="climb-out" onPress={climb} />;
}
