/**
 * LifeMetricsDriver — feeds the life triad (`lib/brain/life/`) from the
 * live Brain: seconds of presence, metres swum in deep water, the cold
 * of Nivara, falls on Verdane, and dragon strikes. Mounted once inside the Canvas. It renders nothing and sends
 * nothing; a hidden tab draws no frames, so no presence is counted.
 */
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { BODY_CENTER_HEIGHT, EARTH_RADIUS, getEarthPose, getEarthPoseTime, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { isSwimmingAt } from '@/lib/brain/groundHeight';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { COLD_HEALTH_PER_S, DRAGON_STRIKE_DAMAGE, fallDamage } from '@/lib/brain/life/lifeMetrics';
import { tryDragonStrike } from '@/lib/brain/life/lifeHazards';
import { setPrey, tryDragonKinStrike } from '@/lib/world/evolvedHarvest';
import { damageLife, getLife, tickLife } from '@/lib/brain/life/lifeStore';
import { useGovernedFrame } from '../useGovernedFrame';

/** Seconds between life steps. */
const STEP_S = 0.25;
/** A jump larger than this between steps is a teleport, not swimming (m). */
const TELEPORT_M = 25;
/** Health at which the cold gives its last warning. */
const COLD_LOW = 250;

export function LifeMetricsDriver({ selfId }: { selfId: string }): null {
  const acc = useRef(0);
  const lastN = useRef<Vec3 | null>(null);
  const warnedStamina = useRef(false);
  /** Warnings given on this walk in the cold: 1 on stepping out, 2 when Health is low. */
  const warnedCold = useRef(0);

  useEffect(() => () => setPrey(null), []);

  useGovernedFrame('critical', 'life-metrics', (_state, delta) => {
    acc.current += delta;
    if (acc.current < STEP_S) return;
    const dt = acc.current;
    acc.current = 0;
    const physics = getBrainPhysics();
    const body = physics.getBody(selfId);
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
    // Outside on Nivara; aboard The Raven, her own floor holds you.
    const cold = body.footing?.id === 'nivara';
    const landing = physics.takeLanding(selfId);
    tickLife({ dt, swimming, swimMetres, cold });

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

    if (!cold) warnedCold.current = 0;
    else if (life.health < COLD_LOW && warnedCold.current < 2) {
      warnedCold.current = 2;
      toast.error('You are freezing to death', { id: 'life-cold', description: 'Get back aboard The Raven now.' });
    } else if (!warnedCold.current) {
      warnedCold.current = 1;
      const minutes = Math.max(1, Math.floor(life.health / COLD_HEALTH_PER_S / 60));
      toast.warning('It is freezing out here', {
        id: 'life-cold',
        duration: 10_000,
        description: `The cold takes your Health until you are back aboard The Raven. You can last about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
      });
    }

    const hurt = landing?.on === 'verdane' ? fallDamage(landing.speed) : 0;
    if (hurt) {
      if (damageLife(hurt, 'fall').died) return;
      toast.error('You fell hard', { id: 'life-fall', description: `−${hurt} Health. The gentler slopes can be walked down.` });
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
