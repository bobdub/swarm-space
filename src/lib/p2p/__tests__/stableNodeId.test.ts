import { beforeEach, describe, expect, it } from 'vitest';
import { StandaloneBuilderMode } from '../builderMode.standalone-archived';
import { loadOrCreateNodeId } from '../nodeIdentity';
import { StandaloneSwarmMesh } from '../swarmMesh.standalone';

describe('a browser keeps one peer id', () => {
  beforeEach(() => localStorage.clear());

  it('keeps a new browser on the id it started with', () => {
    const first = loadOrCreateNodeId();
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(loadOrCreateNodeId()).toBe(first);
  });

  it.each([
    ['the mesh first', () => [new StandaloneSwarmMesh().getPeerId(), new StandaloneBuilderMode().getPeerId()]],
    ['Builder Mode first', () => [new StandaloneBuilderMode().getPeerId(), new StandaloneSwarmMesh().getPeerId()]],
  ])('gives both modes the same id, %s', (_order, start) => {
    const [a, b] = start();
    expect(a).toBe(b);
  });

  it('keeps the id a browser had from Test Mode, so its invite links still work', () => {
    localStorage.setItem('swarm-mesh-node-id', 'a1b2c3d4e5f60718');
    localStorage.setItem('test-mode-node-id', '1111222233334444');
    expect(new StandaloneSwarmMesh().getPeerId()).toBe('peer-1111222233334444');
    expect(new StandaloneBuilderMode().getPeerId()).toBe('peer-1111222233334444');
  });

  it('takes the mesh id where Test Mode never ran', () => {
    localStorage.setItem('swarm-mesh-node-id', 'a1b2c3d4e5f60718');
    expect(new StandaloneBuilderMode().getPeerId()).toBe('peer-a1b2c3d4e5f60718');
  });
});
