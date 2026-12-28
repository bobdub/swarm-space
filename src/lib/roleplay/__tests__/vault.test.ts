import { describe, expect, it, vi } from 'vitest';
import { DM_STYLE, noSkills, readCharacter } from '../character';
import { readEntry } from '../log';
import { gamePostText } from '../savedGame';
import { chanceOf, rollSquare } from '../squares';
import { RoleplayTable, seatedDm, VAULT_REST_MS, type TablePort } from '../roleplayTable';
import { MICROS, payoutOf, readPool, weightOf, type VaultAsset } from '../vaultPool';

const gem = (over: Partial<VaultAsset> = {}): VaultAsset => ({ id: 'chain:SWARM', ticker: 'SWARM', total: 100 * MICROS, left: 100 * MICROS, step: 1, ...over });

describe('the Dragon Master style', () => {
  it('needs a name and no skills', () => {
    expect(readCharacter({ name: 'Vex', style: DM_STYLE })).toEqual({ name: 'Vex', style: DM_STYLE, skills: noSkills() });
    expect(readCharacter({ name: ' ', style: DM_STYLE })).toBeNull();
    expect(readCharacter({ name: 'Vex', style: 'knight' })).toBeNull();
  });
});

describe('the reward pool', () => {
  it('turns up less as it runs out, and never once empty', () => {
    expect(weightOf(gem())).toBe(100);
    expect(weightOf(gem({ left: 50 * MICROS }))).toBe(50);
    expect(weightOf(gem({ left: 1 }))).toBe(25);
    expect(weightOf(gem({ left: 0 }))).toBe(0);
    expect(chanceOf(gem(), [gem()])).toBeCloseTo(1 / 7);
    // Empty rewards leave the ordinary six-way roll as it was.
    const asked: number[] = [];
    rollSquare((n) => { asked.push(n); return 1; }, [gem({ left: 0 })]);
    expect(asked[0]).toBe(6);
  });

  it('pays by tiers of what was stored, in payable parts, never more than is left', () => {
    expect([1, 60, 61, 85, 86, 97, 98, 100].map((v) => payoutOf(gem(), v) / MICROS)).toEqual([1, 1, 3, 3, 10, 10, 25, 25]);
    expect(payoutOf(gem({ total: 10 * MICROS, left: 10 * MICROS, step: MICROS }), 1)).toBe(MICROS);
    expect(payoutOf(gem({ left: 5 }), 100)).toBe(5);
  });

  it('gives every roll a find, each as often as its weight', () => {
    const pool = [gem({ left: 50 * MICROS }), gem({ id: 'credits', ticker: 'Credits' })];
    const seen: Record<string, number> = {};
    for (let i = 1; i <= 750; i += 1) {
      const find = rollSquare((n) => (n === 750 ? i : 1), pool);
      const key = find.found === 'vault' ? find.asset : find.found;
      seen[key] = (seen[key] ?? 0) + 1;
    }
    expect(seen).toEqual({ 'chain:SWARM': 50, credits: 100, danger: 100, gold: 100, shards: 100, tobacco: 100, key: 100, empty: 100 });
  });

  it('is read field by field from other players', () => {
    expect(readPool([gem(), gem({ left: 101 * MICROS }), gem({ total: -1 }), null, 'x', { ...gem(), extra: 1 }])).toEqual([gem(), gem()]);
    expect(readPool('no')).toEqual([]);
  });
});

function table(port: Partial<TablePort> = {}) {
  let clock = 1_000_000;
  const rolls: number[] = [];
  const sent: Array<{ to: string | null; message: Record<string, unknown> }> = [];
  const t = new RoleplayTable('dm', readCharacter({ name: 'Vex', style: DM_STYLE })!, {
    broadcast: (m) => { sent.push({ to: null, message: JSON.parse(JSON.stringify(m)) }); },
    sendTo: (to, m) => { sent.push({ to, message: JSON.parse(JSON.stringify(m)) }); },
    now: () => clock, roll: () => rolls.shift() ?? 1, ...port,
  });
  const hero = (id: string, extra: object = {}) => t.receive(id, {
    t: 'me', player: { character: { name: id, style: 'knight', skills: { ...noSkills(), magic: 10 } }, spawn: [0, 0, 1], ...extra },
  });
  let n = 0;
  const step = (from: string) => t.receive(from, { t: 'log', entry: { id: `${from}:${n += 1}`, name: from, at: clock, kind: 'roll', sides: 20, value: 15, toward: 'right' } });
  return { t, hero, step, rolls, sent, wait: (ms: number) => { clock += ms; } };
}

describe('winning from the vault', () => {
  const live = (port: Partial<TablePort> = {}) => {
    const award = vi.fn(() => true);
    const game = table({ canPay: () => true, award, ...port });
    game.t.claimDm(); game.hero('bo'); game.t.setVault([gem()]); game.t.start();
    game.t.receive('bo', { t: 'log', entry: { id: 'bo:open', name: 'bo', at: 1, kind: 'opening', value: 9 } });
    return { ...game, award };
  };

  it('owes the winner, lowers the pool for everyone and lands in the post', () => {
    const { t, step, rolls, award, sent } = live();
    rolls.push(1, 90);
    step('bo');
    expect(award).toHaveBeenCalledWith('bo', 'chain:SWARM', 10 * MICROS);
    expect(t.getView().game!.vault[0].left).toBe(90 * MICROS);
    expect(t.getView().log.at(-1)).toMatchObject({ kind: 'square', found: 'vault', amount: 10, ticker: 'SWARM', to: 'bo' });
    const wire = sent.map((s) => s.message).filter((m) => m.t === 'log').at(-1)!.entry;
    expect(readEntry(wire, 'dm', 2_000_000)).toMatchObject({ found: 'vault', amount: 10 });
    expect(t.end()).toContain('• bo: 10 SWARM');
    t.closeVault([{ amount: 90, ticker: 'SWARM' }]);
    expect(t.getView().log.at(-1)).toMatchObject({ kind: 'vault', won: [{ who: 'bo', amount: 10, ticker: 'SWARM' }], back: [{ amount: 90, ticker: 'SWARM' }] });
  });

  it('gives some of the vault to a player in one tap, told to everyone and counted once', () => {
    const { t, award, sent, hero } = live({ canPay: (id) => id !== 'far' });
    hero('visitor', { guest: true }); hero('far');
    expect(t.gift('bo', 'chain:SWARM', 2.5 * MICROS)).toBe(true);
    expect(award).toHaveBeenCalledExactlyOnceWith('bo', 'chain:SWARM', 2.5 * MICROS, true);
    expect(t.getView().game!.vault[0].left).toBe(97.5 * MICROS);
    const wire = sent.map((s) => s.message).filter((m) => m.t === 'log').at(-1)!.entry;
    expect(readEntry(wire, 'dm', 2_000_000)).toMatchObject({ kind: 'gift', to: 'bo', who: 'bo', amount: 2.5, ticker: 'SWARM' });
    expect(readEntry({ ...(wire as object), amount: -1 }, 'dm', 2_000_000)).toBeNull();
    // Nobody without a wallet, no more than is left, no part of a unit, and nothing that isn't there.
    expect([t.walletOf('bo'), t.walletOf('visitor'), t.walletOf('far')]).toEqual(['ready', 'guest', 'unknown']);
    for (const [to, asset, micros] of [['visitor', 'chain:SWARM', 1], ['far', 'chain:SWARM', 1], ['dm', 'chain:SWARM', 1], ['gone', 'chain:SWARM', 1],
      ['bo', 'chain:SWARM', 98 * MICROS], ['bo', 'chain:SWARM', 0], ['bo', 'chain:SWARM', 0.5], ['bo', 'credits', 1]] as const) expect(t.gift(to, asset, micros)).toBe(false);
    t.setVault([gem({ id: 'credits', ticker: 'Credits', step: MICROS })]);
    expect(t.gift('bo', 'credits', 1.5 * MICROS)).toBe(false);
    expect(award).toHaveBeenCalledTimes(1);
    expect(t.end()).toContain('• bo: 2.5 SWARM');
    // Only during a game.
    expect(t.gift('bo', 'credits', MICROS)).toBe(false);
  });

  it('gives nothing that cannot be noted down', () => {
    const { t } = live({ award: () => false });
    expect(t.gift('bo', 'chain:SWARM', MICROS)).toBe(false);
    expect(t.getView().game!.vault[0].left).toBe(100 * MICROS);
    expect(t.getView().log.some((e) => e.kind === 'gift')).toBe(false);
  });

  it('leaves the vault out for a while after a win, for guests, and for players who cannot be paid', () => {
    const { t, step, rolls, award, wait, hero } = live({ canPay: (id) => id !== 'far' });
    step('bo'); rolls.length = 0; step('bo');
    expect(award).toHaveBeenCalledTimes(1);
    wait(VAULT_REST_MS); step('bo');
    expect(award).toHaveBeenCalledTimes(2);
    hero('visitor', { guest: true, spawn: [0, 0, -1] }); hero('far', { spawn: [-1, 0, 0] });
    t.skipTurn(); step('visitor'); step('far');
    expect(t.getView().log.filter((e) => e.kind === 'square' && e.to !== 'bo')).toHaveLength(2);
    expect(award).toHaveBeenCalledTimes(2);
  });

  it('finds nothing when the win cannot be noted down', () => {
    const { t, step } = live({ award: () => false });
    step('bo');
    expect(t.getView().log.at(-1)).toMatchObject({ found: 'empty' });
    expect(t.getView().game!.vault[0].left).toBe(100 * MICROS);
  });

  it('is never set or paid by another player\'s word', () => {
    const { t, award } = live();
    const game = t.getView().game!;
    t.receive('bo', { t: 'game', game: { ...game, rev: game.rev + 5, vault: [gem({ total: 1, left: 1 })] } });
    t.receive('bo', { t: 'log', entry: { id: 'bo:x', name: 'bo', at: 1, kind: 'square', found: 'vault', amount: 50, asset: 'chain:SWARM', ticker: 'SWARM', to: 'bo', who: 'bo' } });
    expect(t.getView().game!.vault).toEqual([gem()]);
    expect(award).not.toHaveBeenCalled();
  });
});

describe('the seat', () => {
  it('is shown to someone still choosing a character', () => {
    const { t, sent } = table();
    t.receive('newcomer', { t: 'peek' });
    expect(sent.map((s) => s.message)).toMatchObject([{ t: 'table', dm: null }]);
    t.claimDm();
    t.receive('newcomer', { t: 'peek' });
    expect(sent.at(-1)!.message).toMatchObject({ t: 'table', dm: 'Vex' });
    // Older apps know the seat by the whole record.
    const { to, message } = sent.at(-2)!;
    expect(to).toBe('newcomer');
    expect(seatedDm('dm', message)).toBe('Vex');
    expect(seatedDm('someone-else', message)).toBeNull();
    expect(seatedDm('dm', { t: 'log' })).toBeUndefined();
  });

  it('is taken at once on entering, and told to the room once that had time to answer', () => {
    const { t, sent, hero } = table();
    t.takeSeat(false);
    expect(t.isDm()).toBe(true);
    hero('bo');
    t.declare('Rope');
    t.receive('newcomer', { t: 'peek' });
    expect(sent.some(({ message: m }) => m.t === 'game' || m.t === 'table' || m.game)).toBe(false);
    t.takeSeat(true);
    expect(sent.at(-1)!.message).toMatchObject({ t: 'game', game: { dm: 'dm', term: 1, items: [{ name: 'Rope' }] } });
    // Starting a game does not wait for that.
    const quick = table();
    quick.t.takeSeat(false);
    quick.t.start();
    expect(quick.sent.map((s) => s.message)).toContainEqual(expect.objectContaining({ t: 'game', game: expect.objectContaining({ phase: 'live' }) }));
  });

  it('gives way to a game the room already has, however its clocks run', () => {
    const { t, hero, wait } = table();
    t.takeSeat(false);
    hero('vex2');
    const theirs = { ...t.getView().game!, id: 'vex2:1', dm: 'vex2', since: 9_000_000, phase: 'live' };
    t.receive('vex2', { t: 'game', game: theirs });
    expect([t.isDm(), t.dm()]).toEqual([false, 'vex2']);
    // Told by a player before its own Dragon Master is met: that one is given time to speak.
    const late = table();
    late.t.takeSeat(false);
    late.hero('bo');
    late.t.receive('bo', { t: 'game', game: { ...theirs, phase: 'waiting' } });
    late.t.takeSeat(false);
    expect(late.t.isDm()).toBe(false);
    wait(6000);
    late.t.takeSeat(true);
    expect(late.t.isDm()).toBe(true);
  });

  it('comes with their game when a Dragon Master returns, from any player who has it', () => {
    const { t, hero } = table();
    t.takeSeat(false);
    hero('bo');
    const old = { ...t.getView().game!, id: 'dm:1', term: 4, rev: 9, phase: 'live' };
    t.receive('bo', { t: 'game', game: old });
    expect(t.getView().game).toMatchObject({ id: 'dm:1', term: 4, phase: 'live' });
    // Once a game is running, no player can swap it for another.
    t.receive('bo', { t: 'game', game: { ...old, term: 9, id: 'fake' } });
    expect(t.getView().game!.id).toBe('dm:1');
  });
});
