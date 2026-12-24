import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { facingForward } from '@/lib/brain/facing';

/** Shown while the player is down a dug hole: puts them back on the ground behind where they look. */
export function ClimbOutButton({ selfId, mobile }: { selfId: string; mobile: boolean }) {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const poll = () => setDown(getBrainPhysics().pitOf(selfId) !== null);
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
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={climb}
      data-testid="climb-out"
      className="absolute right-4 z-[71] flex min-h-9 items-center rounded-full border border-accent/50 bg-background/80 px-3 py-1 text-xs font-semibold text-foreground"
      style={{
        // Where the boat's prompt sits, clear of the joystick and compass.
        bottom: mobile ? 'calc(env(safe-area-inset-bottom, 0px) + 15rem)' : 'calc(env(safe-area-inset-bottom, 0px) + 5.5rem)',
      }}
    >
      Climb out
    </Button>
  );
}
