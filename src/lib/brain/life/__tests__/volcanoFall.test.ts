import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BODY_SHELL_RADIUS, FOOT_CUSHION, beginEarthFrame, earthLocalToWorld, endEarthFrame, getEarthPose, setEarthPoseTime } from '../../earth';
import { getCraterCarve } from '../../craterCarve';
import { PHYSICS_HZ, UqrcPhysics } from '../../uqrcPhysics';
import { _resetLifeForTest, bindLifeUser, getLife, isGhost, onLifeDeath } from '../lifeStore';
import { fallIntoVolcano } from '../volcanoFall';

beforeEach(() => { localStorage.clear(); _resetLifeForTest(); });
afterEach(() => { endEarthFrame(); setEarthPoseTime(null); });

describe('falling into the volcano', () => {
  it('kills a healthy player once, then only carries the ghost back', () => {
    bindLifeUser('alice');
    const deaths: string[] = [];
    let carried = 0;
    onLifeDeath((c) => deaths.push(c));
    fallIntoVolcano(() => { carried++; });
    expect(deaths).toEqual(['volcano']);
    expect(carried).toBe(0);
    expect(getLife()).toMatchObject({ ghost: true, health: 0, deaths: 1 });

    fallIntoVolcano(() => { carried++; });
    expect(deaths).toEqual(['volcano']);
    expect(carried).toBe(1);
    expect(getLife().deaths).toBe(1);
  });

  it('a real fall down the vent leaves a ghost', () => {
    bindLifeUser('alice');
    const p = new UqrcPhysics();
    p.setCoreRescue(() => fallIntoVolcano(() => {}));
    setEarthPoseTime(0);
    endEarthFrame();
    const n = getCraterCarve().center;
    const r = BODY_SHELL_RADIUS + getCraterCarve().floorElev + 1 + FOOT_CUSHION;
    p.addBody({
      id: 'alice', kind: 'self', pos: earthLocalToWorld([n[0] * r, n[1] * r, n[2] * r], getEarthPose()),
      vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' },
    });
    const tick = (p as unknown as { tick(): void }).tick.bind(p);
    for (let i = 1; i <= PHYSICS_HZ * 20 && !isGhost(); i++) {
      setEarthPoseTime(i / PHYSICS_HZ);
      endEarthFrame(); beginEarthFrame();
      tick();
    }
    expect(isGhost()).toBe(true);
  });
});
