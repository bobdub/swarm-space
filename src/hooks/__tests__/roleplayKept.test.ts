import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({ hear: null as unknown, sent: [] as unknown[] }));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', () => ({
  onRoomGame: (hear: unknown) => { bridge.hear = hear; return () => undefined; }, onRoomPresenceRemoved: () => () => undefined,
  sendRoomGame: (...sent: unknown[]) => { bridge.sent.push(sent); },
}));

import { RECORD_KINDS } from '@/lib/account/recordKinds';
import { noSkills, type Character } from '@/lib/roleplay/character';
import { addItem } from '@/lib/roleplay/items';
import { newRoleplayRoom, ROLEPLAY_ROOM_ID } from '@/lib/roleplay/roleplayPath';
import type { SavedGame } from '@/lib/roleplay/savedGame';
import { useBag } from '../useBag';
import { useRoleplayTable } from '../useRoleplayTable';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

/** What the mirror does with a record from another device. */
const mirror = (kind: string, id: string, value: unknown) => act(async () => {
  const store = RECORD_KINDS.find((k) => k.name === kind)!;
  await store.write('bob', id, value);
  store.changed?.();
});
const read = (part: string, who = 'bob') => JSON.parse(localStorage.getItem(`roleplay:v1:${part}:${who}`) ?? 'null');

describe('saved games while the RolePlay page is open', () => {
  const hero: Character = { name: 'Bob', style: 'knight', skills: { ...noSkills(), strength: 10 } };
  const none: string[] = [];
  const open = () => renderHook(() => useRoleplayTable(ROLEPLAY_ROOM_ID, 'peer-bob', 'bob', hero, none)).result;
  const game = (id: string, at: number): SavedGame => ({ id, at, dm: 'Kim', over: false, places: {}, shares: {}, tale: [] });
  const ids = (saves: readonly SavedGame[]) => saves.map((s) => s.id).sort();
  type Page = ReturnType<typeof open>;
  const saveHere = (page: Page) => act(() => { page.current.table.claimDm(); page.current.table.start(); page.current.table.save(); });

  it('keeps one that arrived from another device, and shows it', async () => {
    const page = open();
    await mirror('games', 'far', game('far', 5));
    expect(ids(page.current.view.saves)).toEqual(['far']);
    saveHere(page);
    expect(read('saves')).toHaveLength(2);
  });

  it('keeps one written without a word, as in the moment before it is told', () => {
    const page = open();
    localStorage.setItem('roleplay:v1:saves:bob', JSON.stringify([game('far', 5)]));
    saveHere(page);
    expect(ids(read('saves'))).toContain('far');
    expect(page.current.view.saves).toHaveLength(2);
  });

  it('does not bring back one deleted on another device', async () => {
    localStorage.setItem('roleplay:v1:saves:bob', JSON.stringify([game('old', 5), game('kept', 4)]));
    const page = open();
    await mirror('games', 'old', null);
    expect(ids(page.current.view.saves)).toEqual(['kept']);
    saveHere(page);
    expect(ids(read('saves'))).not.toContain('old');
    expect(ids(read('saves'))).toContain('kept');
  });

  it('keeps the save a Dragon Master makes on the way out, when the page is gone in the same moment', () => {
    const view = renderHook(() => useRoleplayTable(ROLEPLAY_ROOM_ID, 'peer-bob', 'bob', hero, none));
    const { table } = view.result.current;
    act(() => { table.claimDm(); table.start(); });
    act(() => { expect(table.closeTable()).toBe(true); view.unmount(); });
    expect(read('saves')).toMatchObject([{ id: table.getView().game!.id }]);
  });

  it('writes nothing for what it only heard', async () => {
    const page = open();
    await mirror('games', 'far', game('far', 5));
    const write = vi.spyOn(Storage.prototype, 'setItem');
    await act(async () => { window.dispatchEvent(new CustomEvent('account-records-updated')); });
    expect(write.mock.calls.filter(([key]) => key.includes('saves'))).toEqual([]);
    write.mockRestore();
    expect(ids(page.current.view.saves)).toEqual(['far']);
  });
});

describe('the bag while the RolePlay page is open', () => {
  const rope = { items: [{ name: 'Rope', quantity: 1 }], taken: {} };
  const open = (who = 'bob', gold = 0) => renderHook(
    ({ userId, found }) => useBag(userId, 'g1', 'peer-bob', found),
    { initialProps: { userId: who, found: gold ? { gold } : {} } },
  );

  it('writes nothing by being opened', () => {
    open();
    expect(read('bags')).toBeNull();
  });

  it('shows and keeps what another device put in', async () => {
    const { result } = open();
    await mirror('bags', 'g1', rope);
    await mirror('bags', 'g2', rope);
    expect(result.current.items).toEqual(rope.items);
    act(() => result.current.change((items) => addItem(items, 'Lamp')));
    expect(read('bags')).toMatchObject({ g1: { items: [{ name: 'Rope' }, { name: 'Lamp' }] }, g2: rope });
  });

  it('puts its own finds back into a bag that came without them', async () => {
    const { result } = open('bob', 20);
    expect(result.current.items).toEqual([{ name: 'Gold', quantity: 20 }]);
    await mirror('bags', 'g1', { items: [{ name: 'Gold', quantity: 5 }], taken: { 'peer-far': { gold: 5 } } });
    expect(result.current.items).toEqual([{ name: 'Gold', quantity: 25 }]);
    expect(read('bags').g1.items).toEqual([{ name: 'Gold', quantity: 25 }]);
  });

  it('never writes the bags of one account to another', () => {
    localStorage.setItem('roleplay:v1:bags:bob', JSON.stringify({ g1: rope }));
    const { result, rerender } = open();
    rerender({ userId: 'ann', found: {} });
    expect(result.current.items).toEqual([]);
    act(() => result.current.change((items) => addItem(items, 'Lamp')));
    expect(read('bags', 'ann').g1.items).toEqual([{ name: 'Lamp', quantity: 1 }]);
    expect(read('bags')).toEqual({ g1: rope });
  });

  it('still works where the browser keeps nothing', () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const { result } = open();
    act(() => result.current.change((items) => addItem(items, 'Lamp')));
    act(() => result.current.change((items) => addItem(items, 'Rope')));
    expect(result.current.items.map((i) => i.name)).toEqual(['Lamp', 'Rope']);
    full.mockRestore();
  });

  it('notes a bag from before devices were told apart as this one\'s', () => {
    localStorage.setItem('roleplay:v1:bags:bob', JSON.stringify({ g1: { items: [{ name: 'Gold', quantity: 3 }], taken: { gold: 3 } } }));
    const { result } = open('bob', 3);
    expect(result.current.items).toEqual([{ name: 'Gold', quantity: 3 }]);
    expect(read('bags').g1.taken).toEqual({ 'peer-bob': { gold: 3 } });
  });
});

describe('a game with a room of its own', () => {
  const hero: Character = { name: 'Bob', style: 'knight', skills: { ...noSkills(), strength: 10 } };
  const none: string[] = [];
  const open = (roomId: string) => renderHook(() => useRoleplayTable(roomId, 'peer-bob', 'bob', hero, none));

  it('answers someone choosing a game from its own room, and hears nothing else of the first', () => {
    const roomId = newRoleplayRoom();
    const { result } = open(roomId);
    bridge.sent = [];
    const hear = bridge.hear as (roomId: string, from: string, data: unknown) => void;
    act(() => {
      hear(ROLEPLAY_ROOM_ID, 'peer-new', { t: 'peek' });
      hear(ROLEPLAY_ROOM_ID, 'peer-ann', { t: 'me', player: { character: { ...hero, name: 'Ann' }, spawn: [0, 0, 1] }, game: null });
    });
    expect(bridge.sent).toEqual([[roomId, { t: 'table', dm: null, host: 'Bob', phase: null, players: 1 }, 'peer-new']]);
    expect(result.current.view.players.size).toBe(1);
  });

  it('keeps its log to itself', () => {
    const [one, two] = [newRoleplayRoom(), newRoleplayRoom()];
    const first = open(one);
    act(() => { first.result.current.table.claimDm(); first.result.current.table.start(); });
    const lines = first.result.current.table.ownLog();
    expect(lines.length).toBeGreaterThan(0);
    first.unmount();
    expect(open(two).result.current.table.ownLog()).toEqual([]);
    expect(open(one).result.current.table.ownLog()).toEqual(lines);
  });
});
