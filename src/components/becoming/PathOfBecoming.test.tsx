import { IDBFactory } from 'fake-indexeddb';
import { cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { closeBecoming, becomingOf } from '@/lib/becoming/store';
import { PathOfBecoming } from './PathOfBecoming';

configure({ asyncUtilTimeout: 2500 });
vi.mock('@/lib/achievementsStore', () => ({ listUserAchievementProgress: async (id: string) => id === 'connected' ? [{achievementId: 'achv-mesh-runner', unlocked: true}] : [] }));
beforeEach(() => { closeBecoming(); vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { cleanup(); closeBecoming(); vi.unstubAllGlobals(); });

const journey = (id: string) => <MemoryRouter><PathOfBecoming accountId={id} /></MemoryRouter>;
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open my path' }));
it('lets a member learn, retry without penalty, then earn an actual private milestone', async () => {
  render(journey("bob"));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'First Steps Explore' }));
  fireEvent.click(screen.getByLabelText('Automatically proves that you are human'));
  fireEvent.click(screen.getByRole('button', { name: 'Check understanding' }));
  expect(await screen.findByText(/Not quite/)).toBeTruthy();
  expect((await becomingOf('bob')).records).toHaveLength(0);
  fireEvent.click(screen.getByLabelText('Connects your device to the mesh and exchanges records with peers'));
  fireEvent.click(screen.getByRole('button', {name: 'Check understanding'}));
  expect(await screen.findByRole('button', { name: 'First Steps Earned' })).toBeTruthy();
  expect((await becomingOf('bob')).records).toEqual([{ id: 'first-steps' }]);
});
it('never requires previous badges, and keeps support visible regardless of achievement count', async () => {
  const view = render(journey("bob"));
  open();
  fireEvent.click(screen.getByRole('button', {name: 'Willpower'}));
  fireEvent.click(await screen.findByRole('button', {name: 'Returning Traveller Explore'}));
  fireEvent.click(screen.getByRole('button', {name: 'I have taken this step'}));
  expect(await screen.findByRole('button', { name: 'Returning Traveller Earned' })).toBeTruthy();
  expect(screen.getByText(/You do not need to earn support/)).toBeTruthy();
  expect(screen.queryByRole('button', {name: /Copy my learning/})).toBeNull();
  view.rerender(journey("other"));
  open();
  fireEvent.click(screen.getByRole('button', {name: 'Willpower'}));
  expect(await screen.findByRole('button', { name: 'Returning Traveller Explore' })).toBeTruthy();
});
it('requires the real Mesh Runner achievement rather than granting it on a button press', async () => {
  render(journey("bob"));
  open();
  fireEvent.click(await screen.findByRole('button', {name: 'Mesh Explorer Explore'}));
  expect((screen.getByRole('button', {name: 'Celebrate this milestone'}) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  render(journey("connected"));
  open();
  fireEvent.click(await screen.findByRole('button', {name: 'Mesh Explorer Explore'}));
  fireEvent.click(screen.getByRole('button', {name: 'Celebrate this milestone'}));
  expect(await screen.findByRole('button', {name: 'Mesh Explorer Earned'})).toBeTruthy();
});

it('offers repeatable support without opening the gallery, recording a choice or making it a requirement', async () => {
  render(journey('bob'));
  fireEvent.click(screen.getByRole('button', {name: 'I need to rest'}));
  expect(screen.getByText(/Rest is part of the path/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'I want to start again'}));
  expect(screen.getByText(/You have not fallen behind/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'I need company'}));
  expect(screen.getByText(/They can say whether they are available/)).toBeTruthy();
  expect((await becomingOf('bob')).records).toEqual([]);
  expect(screen.getByRole('button', {name:'Open my path'})).toBeTruthy();
});
