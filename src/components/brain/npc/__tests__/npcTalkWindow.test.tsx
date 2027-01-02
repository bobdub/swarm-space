/** The window for talking to a villager: it moves by its top, resizes from its corners, and reopens where it was left. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Npc } from '@/lib/brain/npc/npcTypes';
import { npcIdForName } from '@/lib/brain/npc/npcIdentity';
import { seedFromString } from '@/lib/brain/npc/personalitySeed';
import { _resetRegistryForTest, register } from '@/lib/brain/npc/npcRegistry';
import { _resetVillagerNamesForTest, bornHere, mergeVillagerName } from '@/lib/brain/npc/villagerNames';

const closed = vi.hoisted(() => ({ talk: vi.fn() }));
vi.mock('@/lib/brain/npc/talk/conversation', () => ({ closeTalk: closed.talk, tell: () => true, MAX_SAID: 200 }));
vi.mock('@/lib/brain/npc/talk/activity', () => ({ npcActivity: () => ({ key: 'gather', doing: 'cutting wood', topics: [] }) }));
vi.mock('@/lib/brain/npc/talk/lifeWords', () => ({ lifeWords: () => '' }));
vi.mock('@/lib/brain/npc/talk/acquaintance', () => ({ acquaintanceWith: () => ({ npc: 0.2, player: 0.1 }) }));
vi.mock('@/lib/blockchain/chain', () => ({ getSwarmChain: () => ({ whenReady: () => new Promise(() => {}) }) }));

import { setTalk } from '@/lib/brain/npc/talk/talkStore';
import { NpcTalkPanel, TALK_RECT_KEY } from '../NpcTalkPanel';

const aria: Npc = {
  id: npcIdForName('Aria'), name: 'Aria', sex: 'female', seed: seedFromString('npc:Aria'), anchorPeerId: 'a',
  tx: 0, tz: 0, body: [], skills: {}, ageYears: 8, bornAt: '2026-01-01T00:00:00Z', currentDrive: 'gather',
};
const place = () => {
  const { left, top, width, height } = screen.getByTestId('npc-talk').style;
  return { x: parseFloat(left), y: parseFloat(top), w: parseFloat(width), h: parseFloat(height) };
};
/** Press on `el`, move the pointer by (dx, dy) and let go. */
function drag(el: Element, dx: number, dy: number) {
  fireEvent.pointerDown(el, { button: 0, clientX: 500, clientY: 100 });
  act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 500 + dx, clientY: 100 + dy })); });
  act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
}
function open() {
  act(() => setTalk({ npcId: aria.id, near: true, lines: [{ id: '1', from: 'npc', text: 'Hello, I am Aria.' }], mood: 'listening' }));
  return render(<NpcTalkPanel playerId="me" />);
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(window, { innerWidth: 1280, innerHeight: 800 });
  _resetRegistryForTest();
  register(aria);
});
afterEach(() => { act(() => setTalk({ npcId: null, lines: [] })); vi.clearAllMocks(); });

it('opens top centre, as it did before it could be moved', () => {
  open();
  expect(place()).toEqual({ x: 464, y: 64, w: 352, h: 320 });
});

it('moves by its top and stays on the screen', () => {
  open();
  drag(screen.getByTestId('npc-talk-handle'), 200, 150);
  expect(place()).toEqual({ x: 664, y: 214, w: 352, h: 320 });
  drag(screen.getByTestId('npc-talk-handle'), 5000, 5000);
  expect(place()).toEqual({ x: 1280 - 352 - 8, y: 800 - 320 - 8, w: 352, h: 320 });
});

it('resizes from a corner, down to a size that still holds the talk', () => {
  open();
  drag(screen.getByTestId('npc-talk-resize-se'), 148, 80);
  expect(place()).toEqual({ x: 464, y: 64, w: 500, h: 400 });
  drag(screen.getByTestId('npc-talk-resize-nw'), 2000, 2000);
  expect(place()).toMatchObject({ w: 240, h: 220 });
});

it('reopens where it was left, for the next villager too', () => {
  const first = open();
  drag(screen.getByTestId('npc-talk-handle'), -300, 200);
  drag(screen.getByTestId('npc-talk-resize-se'), 60, 40);
  const left = place();
  expect(JSON.parse(localStorage.getItem(TALK_RECT_KEY)!)).toEqual(left);
  first.unmount();
  open();
  expect(place()).toEqual(left);
});

it('still closes from its X without starting a move', () => {
  open();
  const x = screen.getByRole('button', { name: 'Stop talking' });
  fireEvent.pointerDown(x, { button: 0, clientX: 500, clientY: 100 });
  act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 700, clientY: 300 })); });
  act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
  expect(place()).toEqual({ x: 464, y: 64, w: 352, h: 320 });
  fireEvent.click(x);
  expect(closed.talk).toHaveBeenCalled();
});

it('calls a villager born here by its friendlier name, also when that is settled during the talk', () => {
  const now = Date.now();
  const { name, seed } = bornHere(now)[0];
  const id = npcIdForName(name);
  register({ ...aria, id, name, seed });
  act(() => setTalk({ npcId: id, near: true, lines: [], mood: 'listening' }));
  render(<NpcTalkPanel playerId="me" />);
  expect(screen.getByRole('dialog', { name: `Talking to ${name}` })).toBeTruthy();
  act(() => { mergeVillagerName({ villager: name, name: 'Ember', namedAt: now }, now); });
  expect(screen.getByRole('dialog', { name: 'Talking to Ember' })).toBeTruthy();
  expect(screen.getByPlaceholderText('Say something to Ember')).toBeTruthy();
  act(() => _resetVillagerNamesForTest());
});

it('credits a line from the book under it, and nothing else', () => {
  open();
  expect(screen.queryByRole('link')).toBeNull();
  act(() => setTalk({ lines: [{ id: '2', from: 'npc', text: 'Water is fine,', chapter: 'Old Ales Potion' }] }));
  const link = screen.getByRole('link', { name: "Ember's Brew, “Old Ales Potion”, by MindsGaming" });
  expect(link.getAttribute('href')).toBe('https://gitlab.com/MindsGaming/embers-brew');
});
