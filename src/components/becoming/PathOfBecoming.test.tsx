import { IDBFactory } from 'fake-indexeddb';
import { cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { closeBecoming, becomingOf } from '@/lib/becoming/store';
import { PathOfBecoming } from './PathOfBecoming';

configure({ asyncUtilTimeout: 2500 });
vi.mock('@/lib/achievementsStore', () => ({ listUserAchievementProgress: async (id: string) => id === 'connected' ? [{achievementId: 'achv-mesh-runner', unlocked: true}] : id === 'creator' ? ['achv-first-transmission', 'achv-project-architect', 'achv-project-steward'].map(achievementId => ({ achievementId, unlocked: true })) : [] }));
beforeEach(() => { closeBecoming(); vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { cleanup(); closeBecoming(); vi.unstubAllGlobals(); });

const journey = (id: string) => <MemoryRouter><PathOfBecoming accountId={id} /></MemoryRouter>;
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open my path' }));
it('lets a member learn, retry without penalty, then earn an actual private milestone', async () => {
  render(journey("bob"));
  expect(screen.getByRole('heading', { name: 'The Path of Beecoming' })).toBeTruthy();
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'The First Keyhole Explore' }));
  fireEvent.click(screen.getByLabelText('Automatically proves that you are human'));
  fireEvent.click(screen.getByRole('button', { name: 'Check understanding' }));
  expect(await screen.findByText(/Not quite/)).toBeTruthy();
  expect((await becomingOf('bob')).records).toHaveLength(0);
  fireEvent.click(screen.getByLabelText('Connects your device to the mesh and exchanges records with peers'));
  fireEvent.click(screen.getByRole('button', {name: 'Check understanding'}));
  expect(await screen.findByRole('button', { name: 'The First Keyhole Earned' })).toBeTruthy();
  expect((await becomingOf('bob')).records).toEqual([{ id: 'first-steps' }]);
});
it('never requires previous badges, and keeps exploration prompts visible regardless of achievement count', async () => {
  const view = render(journey("bob"));
  open();
  fireEvent.click(screen.getByRole('button', {name: 'The Living Thread: Stewardship'}));
  fireEvent.click(await screen.findByRole('button', {name: 'The Returning Thread Explore'}));
  fireEvent.click(screen.getByRole('button', {name: 'I completed this SWARM activity'}));
  expect(await screen.findByRole('button', { name: 'The Returning Thread Earned' })).toBeTruthy();
  expect(screen.getByText(/You do not need a badge to participate/)).toBeTruthy();
  expect(screen.getByRole('button', {name: /Copy my SWARM/})).toBeTruthy();
  view.rerender(journey("other"));
  open();
  fireEvent.click(screen.getByRole('button', {name: 'The Living Thread: Stewardship'}));
  expect(await screen.findByRole('button', { name: 'The Returning Thread Explore' })).toBeTruthy();
});
it('requires the real Mesh Runner achievement rather than granting it on a button press', async () => {
  render(journey("bob"));
  open();
  fireEvent.click(await screen.findByRole('button', {name: 'Threadwalker Explore'}));
  expect((screen.getByRole('button', {name: 'Celebrate this milestone'}) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  render(journey("connected"));
  open();
  fireEvent.click(await screen.findByRole('button', {name: 'Threadwalker Explore'}));
  fireEvent.click(screen.getByRole('button', {name: 'Celebrate this milestone'}));
  expect(await screen.findByRole('button', {name: 'Threadwalker Earned'})).toBeTruthy();
});

it('offers repeatable SWARM exploration prompts without opening the gallery, recording a choice or making it a requirement', async () => {
  render(journey('bob'));
  fireEvent.click(screen.getByRole('button', {name: 'Show me a new feature'}));
  expect(screen.getByText(/Open The Curious Lantern/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Pick up my thread'}));
  expect(screen.getByText(/All your recorded milestones are still yours/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Find someone to learn with'}));
  expect(screen.getByText(/Use your Connection Library or Meetings/)).toBeTruthy();
  expect((await becomingOf('bob')).records).toEqual([]);
  expect(screen.getByRole('button', {name:'Open my path'})).toBeTruthy();
});

it.each([
  ['The Wild Voice: Create and collaborate', 'The First Hum', 'first-voice'],
  ['The Wild Voice: Create and collaborate', 'Worldseed', 'new-horizons'],
  ['The Living Thread: Stewardship', 'The Quiet Vow', 'promise-kept'],
])('requires recorded SWARM participation for %s / %s', async (path, title, id) => {
  render(journey('bob'));
  open();
  fireEvent.click(screen.getByRole('button', {name: path}));
  fireEvent.click(await screen.findByRole('button', {name: title + ' Explore'}));
  expect((screen.getByRole('button', {name: 'Celebrate this milestone'}) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  render(journey('creator'));
  open();
  fireEvent.click(screen.getByRole('button', {name: path}));
  fireEvent.click(await screen.findByRole('button', {name: title + ' Explore'}));
  fireEvent.click(screen.getByRole('button', {name: 'Celebrate this milestone'}));
  expect(await screen.findByRole('button', {name: title + ' Earned'})).toBeTruthy();
  expect((await becomingOf('creator')).records).toEqual([{id}]);
});
