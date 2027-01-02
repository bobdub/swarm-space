import { describe, expect, it } from 'vitest';
import { buildNpcBodyGraph } from '../../npcBody';
import { seedFromString } from '../../personalitySeed';
import type { Npc } from '../../npcTypes';
import { VILLAGE_CENTRE } from '../../villageSite';
import { bartenderOn, partyOn, pubSpot, type PubRole } from '../../villagePub';
import { villagerSeconds } from '../../villageSchedule';
import { listWorkSites } from '@/lib/world/baseResources';
import { getHens, henPoseAt } from '@/lib/brain/land/chickens';
import { normalToTangent } from '@/lib/world/landGrid';
import { toolInHand, villagerAct } from '../villagerAct';

function npc(over: Partial<Npc> = {}): Npc {
  const name = over.name ?? 'Aria';
  const seed = seedFromString(`npc:${name}`);
  return {
    id: `npc-${name}`, name, sex: 'female', seed, anchorPeerId: 'self', tx: VILLAGE_CENTRE.tx, tz: VILLAGE_CENTRE.tz,
    body: buildNpcBodyGraph(seed), skills: {}, ageYears: 8, bornAt: '', ...over,
  };
}
const DAY = 40;
const inPub = (name: string, role: PubRole, phase: number, hour: number) => {
  const { tx, tz, up } = pubSpot(role, phase);
  return villagerAct(npc({ name, atPub: true, tx, tz, up }), null, villagerSeconds(name, DAY * 24 + hour));
};

describe('villagerAct', () => {
  it('chops with an axe and picks without one, turned to the wood', () => {
    const wood = listWorkSites().find((s) => s.kind === 'wood')!;
    const at = { currentDrive: 'gather' as const, tx: wood.tx + 0.8, tz: wood.tz };
    expect(villagerAct(npc(at), 'chop')).toMatchObject({ act: 'chop', face: { tx: wood.tx, tz: wood.tz } });
    expect(villagerAct(npc(at), null).act).toBe('pick');
  });

  it('takes the tool its work needs, and never has the unicycle in its hand', () => {
    const owned = ['ride_unicycle', 'tool_axe_stone', 'tool_pick_stone', 'tool_shovel_stone', 'tool_fishing_rod', 'tool_boundary_marker'];
    const stone = listWorkSites().find((s) => s.kind === 'stone')!;
    expect(toolInHand(npc({ currentDrive: 'craft', tx: stone.tx, tz: stone.tz }), owned)).toBe('tool_pick_stone');
    expect(toolInHand(npc({ currentDrive: 'gather' }), owned)).toBe('tool_axe_stone');
    expect(toolInHand(npc({ currentDrive: 'fish' }), owned)).toBe('tool_fishing_rod');
    expect(toolInHand(npc({ currentDrive: 'explore' }), owned)).toBe('tool_boundary_marker');
    expect(toolInHand(npc({ currentDrive: 'gather' }), ['ride_unicycle'])).toBeNull();
  });

  it('casts only with a rod in hand', () => {
    const { tx, tz } = listWorkSites().find((s) => s.id.startsWith('shore-'))!;
    expect(villagerAct(npc({ currentDrive: 'fish', tx, tz }), 'fish').act).toBe('fish');
    expect(villagerAct(npc({ currentDrive: 'fish', tx, tz }), 'chop').act).toBe('scoop');
  });

  it('works at nothing in the middle of the village, where there is no water, tree or animal', () => {
    for (const currentDrive of ['fish', 'drink', 'gather', 'hunt'] as const) {
      expect(villagerAct(npc({ currentDrive }), 'fish').act, currentDrive).toBe('stand');
    }
  });

  it('crouches for a hen that is really there, turned to her', () => {
    const t = villagerSeconds('Aria', DAY * 24 + 12);
    const hen = getHens().find((h) => h.id === 'hen:v0-1')!;
    const at = normalToTangent(henPoseAt(hen, t).n);
    const hunter = npc({ currentDrive: 'hunt', tx: at.tx + 0.8, tz: at.tz });
    const seen = villagerAct(hunter, 'whittle', t);
    expect(seen.act).toBe('hunt');
    expect(Math.hypot(seen.face!.tx - hunter.tx, seen.face!.tz - hunter.tz)).toBeLessThan(0.9);
  });

  it('sleeps, and sits down to a meal only inside', () => {
    expect(villagerAct(npc({ currentDrive: 'rest', indoors: true }), null).act).toBe('sleep');
    expect(villagerAct(npc({ currentDrive: 'eat', indoors: true }), null).act).toBe('eat');
    expect(villagerAct(npc({ currentDrive: 'eat' }), null).act).toBe('stand');
  });

  it('sits at the counter, plays upstairs, and serves behind the bar', () => {
    const [guest] = partyOn(DAY);
    const seat = { kind: 'party', seat: 0 } as const;
    const counter = inPub(guest, seat, 0, 18.2);
    expect(counter.act).toBe('sit');
    expect(counter.seat).toBeCloseTo(0.23);
    expect(counter.face!.tz).toBeGreaterThan(pubSpot(seat, 0).tz);
    expect(inPub(guest, seat, 2, 20.5).act).toBe('play');

    const bar = inPub(bartenderOn(DAY), { kind: 'bartender' }, 0, 19);
    expect(bar.act).toBe('serve');
    expect(bar.face!.tz).toBeLessThan(pubSpot({ kind: 'bartender' }, 0).tz);
  });

  it('only stands while it is still on the way to its seat', () => {
    const [guest] = partyOn(DAY);
    const { tx, tz } = pubSpot({ kind: 'party', seat: 0 }, 0);
    expect(villagerAct(npc({ name: guest, atPub: true, tx: tx + 3, tz }), null, villagerSeconds(guest, DAY * 24 + 18.2)).act).toBe('stand');
  });
});
