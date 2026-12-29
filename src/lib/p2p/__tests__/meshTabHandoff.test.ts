import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StandaloneSwarmMesh } from '../swarmMesh.standalone';

const FLAGS = 'swarm-mesh-flags';
type Inside = { flags: { enabled: boolean }; meshTab: { events: { onFree: () => void } } };

/** A tab that was waiting for the one on the mesh, and now gets its turn. */
const waitingTab = () => {
  const mesh = new StandaloneSwarmMesh();
  const inside = mesh as unknown as Inside;
  inside.flags.enabled = true;
  const start = vi.spyOn(mesh, 'start').mockResolvedValue();
  return { getTurn: () => inside.meshTab.events.onFree(), start };
};
const saved = (enabled: boolean) => localStorage.setItem(FLAGS, JSON.stringify({ enabled, lastOnlineAt: null }));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

it('takes over when the tab on the mesh was closed', () => {
  const tab = waitingTab();
  saved(true);
  tab.getTurn();
  expect(tab.start).toHaveBeenCalledTimes(1);
});

it('stays off when that tab switched the network off, until some tab switches it on', () => {
  const tab = waitingTab();
  saved(false);
  tab.getTurn();
  window.dispatchEvent(new StorageEvent('storage', { key: FLAGS }));
  expect(tab.start).not.toHaveBeenCalled();
  saved(true);
  window.dispatchEvent(new StorageEvent('storage', { key: FLAGS }));
  expect(tab.start).toHaveBeenCalledTimes(1);
});
