import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setShyMode } from '@/lib/p2p/shyMode';
import { recordPlayerHarvest } from '@/lib/world/playerHarvest';
import { CREW_SPOTS } from './shipLayout';
import { CrewMind } from './crewMind';
import { GAME_TOPICS, firstLine } from './crewMindLines';
import { watchGame } from './gameMoments';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const said = (m: CrewMind, who: Parameters<CrewMind['remark']>[0]) => m.remark(who)?.lines[0].text ?? null;

describe('what the crew learn from the game', () => {
  it('has something to say about everything, for everyone who stands aboard', () => {
    for (const { id } of CREW_SPOTS) for (const t of GAME_TOPICS) expect(firstLine(id, t).text).toBeTruthy();
  });

  it('says nothing until you have done something, then brings it up once each', () => {
    const m = new CrewMind('ana');
    expect(m.remark('bob')).toBeNull();
    m.notice('fish');
    expect(m.remark('bob')?.topic).toBe('fish');
    expect(m.remark('bob')).toBeNull();
    expect(m.remark('mike')?.topic).toBe('fish');
    for (let i = 0; i < 4; i++) m.notice('fish');
    expect(said(m, 'bob')).toContain('5');
    expect(m.remark('bob')).toBeNull();
  });

  it('learns what you usually do next, and only once it is usual', () => {
    const m = new CrewMind('ana');
    for (let i = 0; i < 2; i++) { m.notice('fish'); m.notice('fish'); m.notice('cook'); }
    expect(m.habitAfter('fish')).toBeNull();
    m.notice('fish'); m.notice('cook');
    expect(m.habitAfter('fish')).toBe('cook');
    for (const next of ['wood', 'dig', 'water', 'stone'] as const) { m.notice('fish'); m.notice(next); }
    expect(m.habitAfter('fish')).toBeNull();
  });

  it('learns, per crewmate, what you like hearing about', () => {
    const m = new CrewMind('ana');
    m.notice('fish'); m.notice('build'); m.notice('wood');
    m.react('otto', 'fish', true);
    m.react('otto', 'fish', true);
    m.react('bob', 'build', true);
    m.react('bob', 'build', true);
    m.react('mike', 'wood', false);
    expect(m.remark('otto')?.topic).toBe('fish');
    expect(m.remark('bob')?.topic).toBe('build');
    const mikes = [m.remark('mike'), m.remark('mike'), m.remark('mike')].map((r) => r?.topic);
    expect(mikes).not.toContain('wood');
    expect(mikes).toContain('fish');
  });

  it('remembers per account, forgets on reset, and never saves a guest', () => {
    const m = new CrewMind('ana');
    for (let i = 0; i < 3; i++) { m.notice('fish'); m.notice('cook'); }
    m.react('otto', 'cook', true);
    m.remark('otto');
    m.save();
    const back = new CrewMind('ana');
    expect(back.habitAfter('fish')).toBe('cook');
    expect(back.remark('otto')?.topic).toBe('fish');
    expect(new CrewMind('ben').remark('otto')).toBeNull();
    back.forget();
    expect(new CrewMind('ana').remark('otto')).toBeNull();
    const before = localStorage.length;
    const guest = new CrewMind(null);
    guest.notice('fish');
    vi.advanceTimersByTime(5000);
    guest.save();
    expect(localStorage.length).toBe(before);
  });

  it('teaches the crew nothing from a Shy Node, and never touches Infinity’s own save', () => {
    setShyMode(true);
    const m = new CrewMind('ana');
    m.notice('fish');
    expect(m.remark('bob')).toBeNull();
    setShyMode(false);
    m.notice('fish');
    m.react('bob', 'fish', true);
    vi.advanceTimersByTime(5000);
    expect(Object.keys(localStorage).filter((k) => /neural|infinity/.test(k))).toEqual([]);
  });

  it('hears what you gather, until it stops listening', () => {
    const heard: string[] = [];
    const stop = watchGame((t) => heard.push(t));
    recordPlayerHarvest('shark', 1, null);
    recordPlayerHarvest('clay', 1, null);
    stop();
    recordPlayerHarvest('wood', 1, null);
    expect(heard).toEqual(['fish', 'dig']);
  });
});
