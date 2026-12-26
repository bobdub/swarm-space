import { beforeEach, expect, it } from 'vitest';
import { networkScoped } from '@/lib/blockchain/network';
import { _setAccountDeviceIdForTest } from '@/lib/account/deviceId';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import {
  _resetHarvestedForTest,
  acceptBagRows,
  bagRowsFor,
  getHarvested,
  hydrateHarvestedInventory,
  recordHarvest,
  spendHarvested,
} from '../harvestedInventory';

const signIn = (id: string | null, guest = false) => {
  if (id) localStorage.setItem(networkScoped('me'), JSON.stringify({ id, ...(guest ? { _guest: true } : {}) }));
  else localStorage.removeItem(networkScoped('me'));
};
const reload = async () => { _resetHarvestedForTest(); await hydrateHarvestedInventory(); };
const mirrorOf = (id: string) => localStorage.getItem(`swarm-harvested-inventory:mirror:${id}`);

beforeEach(() => {
  localStorage.clear();
  _setAccountDeviceIdForTest('this-browser');
  _resetHarvestedForTest();
  _resetPlayModeForTest({ online: true });
});

it('hands this browser’s bag to the first member and starts the next one fresh', async () => {
  localStorage.setItem('swarm-harvested-inventory:mirror', JSON.stringify({ C: 92, H: 20, 'good:honey': 7 }));
  signIn('bob');
  await reload();
  expect([getHarvested('C'), getHarvested('H'), getHarvested('O'), getHarvested('good:honey')]).toEqual([92, 20, 0, 7]);
  await reload();
  expect(getHarvested('C')).toBe(92);
  signIn('ann');
  window.dispatchEvent(new Event('user-login'));
  await hydrateHarvestedInventory();
  expect(getHarvested('good:honey')).toBe(0);
  signIn('bob');
  window.dispatchEvent(new Event('user-login'));
  await hydrateHarvestedInventory();
  expect(getHarvested('good:honey')).toBe(7);
});

it('joins what another device counted and never spends more than is held', async () => {
  signIn('bob');
  await reload();
  expect(await acceptBagRows('bob', { laptop: { C: [80, 0], 'good:honey': [3, 0] } })).toBe(true);
  expect(getHarvested('C')).toBe(92);
  expect(await acceptBagRows('ann', { laptop: { C: [500, 0] } })).toBe(false);
  expect(spendHarvested([{ symbol: 'good:honey', count: 4 }])).toBe(false);
  expect(spendHarvested([{ symbol: 'good:honey', count: 3 }])).toBe(true);
  // The laptop spent two of the same three meanwhile: later honey makes that up first.
  await acceptBagRows('bob', { laptop: { 'good:honey': [3, 2] } });
  expect(getHarvested('good:honey')).toBe(0);
  recordHarvest('good:honey', 5);
  expect(getHarvested('good:honey')).toBe(3);
  expect(bagRowsFor('bob')?.rows['this-browser']['good:honey']).toEqual([5, 3]);
});

it('keeps what another tab of the same browser gathered', async () => {
  signIn('bob');
  await reload();
  recordHarvest('Si', 2);
  const stored = JSON.parse(mirrorOf('bob')!) as Record<string, Record<string, [number, number]>>;
  stored['this-browser'].Si = [10, 0];
  localStorage.setItem('swarm-harvested-inventory:mirror:bob', JSON.stringify(stored));
  recordHarvest('Si', 2);
  expect(getHarvested('Si')).toBe(12);
});

it('leaves a guest’s bag to the browser', async () => {
  signIn('g', true);
  await reload();
  recordHarvest('Si', 2);
  expect(mirrorOf('g')).toBeNull();
  expect(JSON.parse(localStorage.getItem('swarm-harvested-inventory:mirror')!)).toMatchObject({ Si: 2, H: 24 });
});

it('holds on to supplies that arrive while another account’s bag is still loading', async () => {
  signIn('ann');
  await reload();
  signIn('bob');
  window.dispatchEvent(new Event('user-login'));
  expect(await acceptBagRows('bob', { laptop: { 'good:honey': [3, 0] } })).toBe(true);
  expect(getHarvested('good:honey')).toBe(3);
});

it('follows an account change made in another tab', async () => {
  signIn('bob');
  await reload();
  recordHarvest('good:honey', 3);
  signIn('ann');
  window.dispatchEvent(new StorageEvent('storage', { key: networkScoped('me') }));
  await hydrateHarvestedInventory();
  recordHarvest('good:honey', 1);
  expect(getHarvested('good:honey')).toBe(1);
  expect(JSON.parse(mirrorOf('bob')!)['this-browser']['good:honey']).toEqual([3, 0]);
});
