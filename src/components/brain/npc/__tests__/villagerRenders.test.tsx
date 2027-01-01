/**
 * The heartbeat moves every villager eight times a second. React must not
 * render the village each time: only the villager whose look changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const drawn: string[] = [];
vi.mock('@react-three/fiber', () => ({ useFrame: () => {}, useThree: () => ({ camera: {} }) }));
vi.mock('@/lib/brain/npc/bootNpcWorld', () => ({ bootNpcWorld: async () => {} }));
vi.mock('@/lib/guardrails/sceneGate', () => ({ waitForSceneTurn: async () => 'aborted' }));
vi.mock('../VillageHomesLayer', () => ({ VillageHomesLayer: () => { drawn.push('homes'); return null; } }));
vi.mock('@/components/brain/builder/BuilderBlockView', () => ({
  BuilderBlockView: ({ bodyId }: { bodyId: string }) => { drawn.push(bodyId); return null; },
}));

import { NpcSwarmLayer } from '../NpcSwarmLayer';
import { _resetRegistryForTest, getNpc, listNpcs, register, unregister, update } from '@/lib/brain/npc/npcRegistry';
import type { Npc } from '@/lib/brain/npc/npcTypes';

const villager = (name: string, n: number): Npc => ({
  id: `npc-${name}`, name, sex: 'female', anchorPeerId: 'village', tx: n, tz: 0,
  seed: { curiosity: n / 4, relationalWarmth: n / 4, novelty: n / 4, persistence: n / 4, caution: n / 4, playfulness: n / 4 } as unknown as Npc['seed'],
  body: [{ kind: 'core', rightOffset: 0, forwardOffset: 0, upOffset: 0.46, yaw: 0, mass: 10 }] as unknown as Npc['body'],
  skills: {}, ageYears: 30, bornAt: '2026-01-01T00:00:00Z',
});
const change = (name: string, patch: Partial<Npc>) => update({ ...getNpc(`npc-${name}`)!, ...patch });

beforeEach(() => {
  ['Ada', 'Bo', 'Cy'].forEach((name, i) => expect(register(villager(name, i)).ok).toBe(true));
  render(<NpcSwarmLayer anchorPeerId="village" />);
  drawn.length = 0;
});
afterEach(() => { cleanup(); _resetRegistryForTest(); });

describe('the village people', () => {
  it('walk without React rendering anything', () => {
    act(() => { for (let i = 0; i < 8; i++) for (const npc of listNpcs()) update({ ...npc, tx: npc.tx + 0.3 }); });
    expect(drawn).toEqual([]);
  });

  it('are drawn anew one by one, when what one shows changes', () => {
    act(() => change('Bo', { sharkNight: 'landed' }));
    expect(new Set(drawn)).toEqual(new Set(['npc:core:npc-Bo:core']));
  });

  it('come and go', () => {
    act(() => { register(villager('Di', 4)); });
    expect(drawn).toContain('npc:core:npc-Di:core');
    drawn.length = 0;
    act(() => { unregister('npc-Di'); change('Ada', { tx: 9 }); });
    expect(drawn).not.toContain('npc:core:npc-Di:core');
  });
});
