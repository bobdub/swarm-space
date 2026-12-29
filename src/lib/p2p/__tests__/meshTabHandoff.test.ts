import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StandaloneSwarmMesh } from '../swarmMesh.standalone';

const FLAGS = 'swarm-mesh-flags';
type Inside = { flags: { enabled: boolean }; meshTab: { events: { onFree: () => void } } };

/** Every tab of a test hears the same window, so each is closed after it. */
const tabs: StandaloneSwarmMesh[] = [];
const newTab = () => { const mesh = new StandaloneSwarmMesh(); tabs.push(mesh); return mesh; };

/** A tab that was waiting for the one on the mesh, and now gets its turn. */
const waitingTab = () => {
  const mesh = newTab();
  const inside = mesh as unknown as Inside;
  inside.flags.enabled = true;
  const start = vi.spyOn(mesh, 'start').mockResolvedValue();
  return { getTurn: () => inside.meshTab.events.onFree(), start };
};
const saved = (enabled: boolean) => localStorage.setItem(FLAGS, JSON.stringify({ enabled, lastOnlineAt: null }));
/** Another tab wrote the saved choice. */
const heard = () => window.dispatchEvent(new StorageEvent('storage', { key: FLAGS, newValue: localStorage.getItem(FLAGS) }));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); for (const tab of tabs.splice(0)) tab.stop(); });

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
  heard();
  expect(tab.start).not.toHaveBeenCalled();
  saved(true);
  heard();
  expect(tab.start).toHaveBeenCalledTimes(1);
});

it('stays off when the network was switched off while this tab was still asking for its turn', async () => {
  const mesh = newTab();
  const inside = mesh as unknown as { meshTab: { claim: () => Promise<boolean> }; connectSignaling: () => Promise<void> };
  // The tab on the mesh is told to disconnect, which is what frees the lock.
  inside.meshTab.claim = async () => { saved(false); return true; };
  const connect = vi.spyOn(inside, 'connectSignaling').mockResolvedValue();
  await mesh.start();
  expect(connect).not.toHaveBeenCalled();
  expect(mesh.getFlags().enabled).toBe(false);
  expect(JSON.parse(localStorage.getItem(FLAGS)!).enabled).toBe(false);
});

it('leaves the mesh when the network is switched off in a tab that was waiting', () => {
  const mesh = newTab();
  const inside = mesh as unknown as Inside & { halt: () => void };
  inside.flags.enabled = true;
  const halt = vi.spyOn(inside, 'halt');
  const start = vi.spyOn(mesh, 'start').mockResolvedValue();
  saved(true);
  heard();
  expect(halt).not.toHaveBeenCalled();
  saved(false);
  heard();
  expect(halt).toHaveBeenCalledTimes(1);
  expect(mesh.getFlags().enabled).toBe(false);
  expect(start).not.toHaveBeenCalled();
});
