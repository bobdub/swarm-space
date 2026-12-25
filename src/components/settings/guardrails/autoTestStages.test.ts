import { expect, it, vi } from 'vitest';
import { isNpcSceneActive } from '@/lib/brain/npc/npcSceneGate';

vi.mock('@/lib/guardrails/chainRunner', () => ({ isPointFinished: () => false, runPoint: () => new Promise(() => {}) }));
vi.mock('@/lib/world/worldPlacementsStore', () => ({ hydrateWorldPlacements: async () => {}, listPlacements: () => [] }));

import { buildAutoTestStages } from './autoTestStages';

it('puts the villagers back to sleep the moment the test stops, even mid-startup', async () => {
  const stage = buildAutoTestStages({ show: async () => {}, clear: () => {} }).find((s) => s.id === 'brain-sync')!;
  void stage.run(new AbortController().signal);
  await vi.waitFor(() => expect(isNpcSceneActive()).toBe(true));
  stage.end?.();
  expect(isNpcSceneActive()).toBe(false);
});
