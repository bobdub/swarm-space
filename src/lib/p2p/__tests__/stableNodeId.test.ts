import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('a new browser keeps its peer id', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules(); });

  it('takes the id the mesh already uses, so links shared before a reload still work', async () => {
    localStorage.setItem('swarm-mesh-node-id', 'a1b2c3d4e5f60718');
    const { getTestMode } = await import('../testMode.standalone');
    expect(getTestMode().getPeerId()).toBe('peer-a1b2c3d4e5f60718');
    expect(localStorage.getItem('test-mode-node-id')).toBe('a1b2c3d4e5f60718');
  });

  it('never changes an id it already has', async () => {
    localStorage.setItem('swarm-mesh-node-id', 'a1b2c3d4e5f60718');
    localStorage.setItem('test-mode-node-id', '1111222233334444');
    const { getTestMode } = await import('../testMode.standalone');
    expect(getTestMode().getPeerId()).toBe('peer-1111222233334444');
  });
});
