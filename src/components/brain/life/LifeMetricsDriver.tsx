/**
 * LifeMetricsDriver — feeds the life triad (`lib/brain/life/`) from the
 * live Brain: seconds of presence, metres swum in deep water, and dragon
 * strikes. Mounted once inside the Canvas. It renders nothing and sends
 * nothing; a hidden tab draws no frames, so no presence is counted.
 */
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { BODY_CENTER_HEIGHT, EARTH_RADIUS, getEarthPose, getEarthPoseTime, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { isSwimmingAt } from '@/lib/brain/groundHeight';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { DRAGON_STRIKE_DAMAGE } from '@/lib/brain/life/lifeMetrics';
import { tryDragonStrike } from '@/lib/brain/life/lifeHazards';
import { setPrey, tryDragonKinStrike } from '@/lib/world/evolvedHarvest';
import { damageLife, getLife, tickLife } from '@/lib/brain/life/lifeStore';
import { useGovernedFrame } from '../useGovernedFrame';

/** Seconds between life steps. */
const STEP_S = 0.25;
/** A jump larger than this between steps is a teleport, not swimming (m). */
const TELEPORT_M = 25;

export function LifeMetricsDriver({ selfId }: { selfId: string }): null {
  const acc = useRef(0);
  const lastN = useRef<Vec3 | null>(null);
  const warnedStamina = useRef(false);

  useEffect(() => () => setPrey(null), []);

  useGovernedFrame('critical', 'life-metrics', (_state, delta) => {
    acc.current += delta;
    if (acc.current < STEP_S) return;
    const dt = acc.current;
    acc.current = 0;
    const body = getBrainPhysics().getBody(selfId);
    if (!body) return;
    const pose = getEarthPose();
    const n = worldPosToLocalNormal(body.pos, pose);
    const r = Math.hypot(body.pos[0] - pose.center[0], body.pos[1] - pose.center[1], body.pos[2] - pose.center[2]);
    const feet = r - EARTH_RADIUS - BODY_CENTER_HEIGHT;
    const swimming = isSwimmingAt(n, feet);
    let swimMetres = 0;
    const prev = lastN.current;
    if (prev) {
      const cos = Math.min(1, Math.max(-1, prev[0] * n[0] + prev[1] * n[1] + prev[2] * n[2]));
      const moved = Math.acos(cos) * EARTH_RADIUS;
      if (swimming && moved < TELEPORT_M) swimMetres = moved;
    }
    lastN.current = n;
    tickLife({ dt, swimming, swimMetres });

    const life = getLife();
    // Dragon-kin among the evolved life hunt the living.
    setPrey(life.ghost ? null : { n, swimming, height: feet });
    if (life.ghost) return;
    if (swimming && life.stamina <= 0 && !warnedStamina.current) {
      warnedStamina.current = true;
      toast.error('You are exhausted', {
        id: 'life-stamina',
        description: 'You are swallowing water. Climb aboard a boat, reach a jetty or swim into the shallows.',
      });
    } else if (life.stamina > 50) {
      warnedStamina.current = false;
    }

    if (tryDragonKinStrike(getEarthPoseTime()) && !damageLife(DRAGON_STRIKE_DAMAGE, 'dragon').died) {
      toast.error('It struck you!', { id: 'life-dragon', description: `−${DRAGON_STRIKE_DAMAGE} Health. Run: it hunts you.` });
    }

    const strike = tryDragonStrike([n[0] * r, n[1] * r, n[2] * r], getEarthPoseTime());
    if (strike) {
      const res = damageLife(DRAGON_STRIKE_DAMAGE, 'dragon');
      if (!res.died) {
        toast.error(strike.kind === 'buffet' ? 'A dragon\'s wing struck you!' : 'Dragon fire!', {
          id: 'life-dragon',
          description: `−${DRAGON_STRIKE_DAMAGE} Health. Get clear of the roost.`,
        });
      }
    }
  });
  return null;
}

export default LifeMetricsDriver;
