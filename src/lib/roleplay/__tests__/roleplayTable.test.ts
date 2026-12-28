import { earnedOf, openBag } from '../bag';
import { beforeEach, describe, expect, it } from 'vitest';
import { noSkills, type Character, type StyleId } from '../character';
import { distance, landingPlace, PIECE_GAP, readPlace, type Place } from '../globe';
import { joinTales, keepSave, talePages, type SavedGame } from '../savedGame';
import { foundAt, openSquares, readOpened, squareOf, stepPlace, withOpened } from '../squares';
import { DM_GONE_MS, PLAYER_GONE_MS, RoleplayTable, type GameState } from '../roleplayTable';

const hero = (name: string, style: StyleId = 'knight'): Character => ({ name, style, skills: { ...noSkills(), strength: 10 } });

/** A room where every message arrives at once, as JSON like on the wire. */
let clock = 0;
let room: Map<string, RoleplayTable>;
/** What the squares roll next, first and second rolls in turn. */
let rolls: number[];
let sent: Array<{ from: string; to: string | null; message: { t: string } }>;
beforeEach(() => { clock = 1_000_000; room = new Map(); sent = []; rolls = []; });

function join(id: string, name = id, random: () => number = Math.random, savedLog?: unknown, savedGames?: unknown): RoleplayTable {
  const wire = (m: unknown) => JSON.parse(JSON.stringify(m));
  const table = new RoleplayTable(id, hero(name), {
    broadcast: (m) => { sent.push({ from: id, to: null, message: wire(m) }); for (const [to, t] of [...room]) if (to !== id) t.receive(id, wire(m)); },
    sendTo: (to, m) => { sent.push({ from: id, to, message: wire(m) }); room.get(to)?.receive(id, wire(m)); },
    now: () => clock,
    random,
    roll: () => rolls.shift() ?? 6,
  }, savedLog, savedGames);
  room.set(id, table);
  table.announce(true);
  return table;
}

const FAR: Place = [0, 0, -1];

it("tells a stream's viewer what each player holds, without seating them", () => {
  const a = join('peer-a', 'Asha');
  a.claimDm();
  a.start();
  a.narrate('A door creaks.');
  sent = [];
  a.receive('peer-viewer', { t: 'watch' });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: 'peer-viewer', message: { t: 'me', player: { character: { name: 'Asha' } }, game: { phase: 'live' } } });
  expect(JSON.stringify(sent[0].message)).toContain('A door creaks.');
  expect(a.getView().players.size).toBe(1);
});

describe('players', () => {
  it('meet, and a latecomer gets the game and the log', () => {
    const a = join('peer-a', 'Asha');
    a.claimDm();
    a.start();
    a.narrate('A door creaks.');
    a.roll(3, 'up');
    const b = join('peer-b', 'Bo');
    expect([...b.getView().players.keys()].sort()).toEqual(['peer-a', 'peer-b']);
    expect(b.getView().players.get('peer-a')?.character.name).toBe('Asha');
    expect(b.getView().game).toEqual(a.getView().game);
    expect(b.getView().log.map((e) => e.kind)).toEqual(['start', 'story', 'roll']);
    // The introductions end by themselves.
    expect(sent.length).toBeLessThan(12);
  });

  it('do not land on top of each other', () => {
    const a = join('peer-a', 'A', () => 0.5);
    let turn = 0;
    // First tries the same spot, then looks around.
    const b = join('peer-b', 'B', () => (turn++ < 48 ? 0.5 : Math.random()));
    expect(distance(a.placeOf('peer-a')!, b.placeOf('peer-b')!)).toBeGreaterThanOrEqual(PIECE_GAP);
    expect(a.placeOf('peer-b')).toEqual(b.placeOf('peer-b'));
  });

  it('stand in the same place on every device', () => {
    for (let i = 0; i < 2000; i++) {
      const place = landingPlace([]);
      expect(readPlace(place)).toEqual(place);
    }
    expect(readPlace([0, 3, 4])).toEqual([0, 0.6, 0.8]);
  });

  it('are dropped on leaving, or after a long silence', () => {
    const a = join('peer-a');
    join('peer-b');
    join('peer-c');
    a.remove('peer-b');
    expect(a.getView().players.has('peer-b')).toBe(false);
    room.delete('peer-b');
    room.delete('peer-c');
    clock += PLAYER_GONE_MS + 1;
    a.beat();
    expect([...a.getView().players.keys()]).toEqual(['peer-a']);
  });
});

describe('Dragon-Master', () => {
  it('moves pieces for everyone, and nobody else can', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    expect(a.claimDm()).toBe(true);
    expect(b.claimDm()).toBe(false);
    a.move('peer-b', FAR);
    expect(b.placeOf('peer-b')).toEqual(FAR);
    const before = a.getView().game;
    b.move('peer-a', FAR);
    b.start();
    b.narrate('I say so');
    b.receive('peer-c', { t: 'game', game: { ...before, rev: 99, phase: 'ended' } });
    expect(a.getView().game).toEqual(before);
    expect(b.getView().game).toEqual(before);
    expect(a.getView().log).toEqual([]);
  });

  it('sends a drag a few times a second and always its end', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    a.claimDm();
    sent.length = 0;
    for (let i = 0; i < 100; i += 1) { clock += 10; a.move('peer-b', [0, 1, 0], false); }
    expect(sent.length).toBeLessThan(9);
    a.move('peer-b', FAR);
    expect(b.placeOf('peer-b')).toEqual(FAR);
  });

  it('hands the seat over', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    const c = join('peer-c');
    a.claimDm();
    a.start();
    a.handDmTo('peer-b');
    expect([a, b, c].map((t) => t.dm())).toEqual(['peer-b', 'peer-b', 'peer-b']);
    expect(b.getView().game?.phase).toBe('live');
    a.end();
    expect(c.getView().game?.phase).toBe('live');
    b.end();
    expect(c.getView().game?.phase).toBe('ended');
  });

  it('leaves a free seat behind, keeping the board', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    a.claimDm();
    a.move('peer-b', FAR);
    room.delete('peer-a');
    b.remove('peer-a');
    expect(b.dm()).toBeNull();
    expect(b.claimDm()).toBe(true);
    expect(b.placeOf('peer-b')).toEqual(FAR);
    // The first one returns after a reload and learns who sits there now.
    const back = join('peer-a');
    expect(back.dm()).toBe('peer-b');
    expect(back.claimDm()).toBe(false);
  });

  it('gets the seat back after a reload if nobody took it', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    a.claimDm();
    a.start();
    const back = join('peer-a');
    expect(back.isDm()).toBe(true);
    back.end();
    expect(b.getView().game?.phase).toBe('ended');
  });

  it('settles two claims made at once: the earlier one, on every device', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    const claim = (dm: string, since: number): GameState => ({ id: '', term: 1, rev: 0, dm, since, phase: 'waiting', endedAt: 0, places: {}, shares: {}, dangers: {}, asks: {} });
    a.receive('peer-c', { t: 'me', player: { character: hero('C'), spawn: FAR } });
    b.receive('peer-c', { t: 'me', player: { character: hero('C'), spawn: FAR } });
    a.receive('peer-b', { t: 'game', game: claim('peer-b', 20) });
    a.receive('peer-c', { t: 'game', game: claim('peer-c', 10) });
    b.receive('peer-c', { t: 'game', game: claim('peer-c', 10) });
    b.receive('peer-b2', { t: 'game', game: claim('peer-b2', 20) });
    expect(a.dm()).toBe('peer-c');
    expect(b.dm()).toBe('peer-c');
  });
});

describe('room log', () => {
  it('takes rolls only as their roller, within the die', () => {
    const a = join('peer-a');
    const b = join('peer-b', 'Bo');
    b.roll(4, 'left');
    const [roll] = a.getView().log;
    expect(roll).toMatchObject({ kind: 'roll', name: 'Bo', sides: 20, value: 4, toward: 'left' });
    a.receive('peer-b', { t: 'log', entry: roll });
    a.receive('peer-c', { t: 'log', entry: { ...roll, value: 6 } });
    a.receive('peer-b', { t: 'log', entry: { ...roll, id: 'peer-b:x', value: 21 } });
    a.receive('peer-b', { t: 'log', entry: { ...roll, id: 'peer-b:y', sides: 7 } });
    expect(a.getView().log).toHaveLength(1);
  });

  it('keeps own rolls across a reload', () => {
    const a = join('peer-a');
    a.roll(3, 'up');
    const again = join('peer-a', 'A', Math.random, JSON.parse(JSON.stringify(a.ownLog())));
    expect(again.ownLog()).toEqual(a.ownLog());
  });

  it('shrugs off nonsense', () => {
    const a = join('peer-a');
    for (const junk of [null, 5, 'x', {}, { t: 'me' }, { t: 'me', player: { character: {} } }, { t: 'game', game: { places: 3 } }, { t: 'log', entry: [] }]) {
      expect(() => a.receive('peer-x', junk)).not.toThrow();
    }
    expect(a.getView().players.size).toBe(1);
  });
});

const HERE: Place = [0, 0, 1];
/** First rolls. */
const DANGER = 1;
const GOLD = 2;
const KEY = 5;
const reload = (value: unknown) => JSON.parse(JSON.stringify(value));

describe('squares', () => {
  it('roll once per new square of a running game, for everyone to see', () => {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.move('peer-b', HERE);
    expect(b.getView().log).toEqual([]);
    a.start();
    rolls = [GOLD, 23];
    // A long drag over many squares rolls only where it ends.
    a.move('peer-b', [0, 1, 0], false);
    a.move('peer-b', [1, 0, 0], false);
    a.move('peer-b', FAR);
    expect(b.getView().log.at(-1)).toMatchObject({ kind: 'square', to: 'peer-b', who: 'Bo', found: 'gold', amount: 23 });
    expect(b.getView().game?.shares['peer-b']).toEqual({ name: 'Bo', found: { gold: 23 }, dangers: 0 });
    // Nudged inside its square, or dragged away and back: nothing.
    a.move('peer-b', [-0.05, 0.05, -0.99]);
    a.move('peer-b', HERE, false);
    a.move('peer-b', [-0.05, 0.05, -0.99]);
    expect(b.getView().log.filter((e) => e.kind === 'square')).toHaveLength(1);
    rolls = [GOLD, 7];
    a.move('peer-b', HERE);
    expect(b.getView().game?.shares['peer-b'].found).toEqual({ gold: 30 });
  });

  it('are unlocked once a game, and show everyone what was there', () => {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    const c = join('peer-c', 'Cy');
    a.claimDm();
    a.start();
    a.move('peer-b', HERE);
    a.move('peer-c', HERE);
    const fresh = c.getView().log.length;
    rolls = [GOLD, 23, DANGER, 73];
    a.move('peer-b', FAR);
    a.move('peer-b', HERE);
    expect(foundAt(b.getView().game!.opened, squareOf(FAR))).toBe('gold');
    // Whoever comes to it later finds nothing, however often, and spends no roll.
    a.move('peer-c', FAR);
    a.move('peer-b', FAR);
    expect(rolls).toEqual([DANGER, 73]);
    expect(c.getView().game?.shares['peer-c']?.found ?? {}).toEqual({});
    expect(c.getView().game?.shares['peer-b'].found).toEqual({ gold: 23 });
    expect(c.getView().log.slice(fresh).filter((e) => e.kind === 'revisit')).toMatchObject([{ who: 'Bo', found: 'empty' }, { who: 'Cy', found: 'gold' }, { who: 'Bo', found: 'gold' }]);
    // Coming back to a danger does no harm either.
    a.move('peer-b', [1, 0, 0]);
    a.move('peer-c', [1, 0, 0]);
    expect(Object.keys(c.getView().game!.dangers)).toEqual(['peer-b']);
    expect(c.getView().game!.shares['peer-b'].health).toBe(9);
    expect(c.getView().game!.shares['peer-c']?.health).toBeUndefined();
    // They stay unlocked in a save, and a new game locks them all.
    const { opened } = a.getView().game!;
    a.save();
    expect(c.getView().saves[0].opened).toBe(opened);
    a.end();
    expect(b.getView().game!.opened).toBe(opened);
    a.start();
    expect(b.getView().game!.opened).toBe('');
  });

  it('are still unlocked when a saved game goes on', () => {
    const a = join('peer-a', 'Asha');
    join('peer-b', 'Bo');
    a.claimDm(); a.start(); a.move('peer-b', HERE); a.move('peer-b', FAR); a.save();
    const { opened, id } = a.getView().game!;
    expect(opened).not.toBe('');
    room = new Map();
    const later = join('peer-l', 'Lee', Math.random, undefined, JSON.parse(JSON.stringify(a.getView().saves)));
    later.claimDm();
    expect(later.resume(id)).toBe(true);
    expect(later.getView().game!.opened).toBe(opened);
  });

  it('are read from other players only as a whole board', () => {
    const opened = withOpened('', { row: 8, column: 17 }, 'key');
    expect(readOpened(opened)).toBe(opened);
    expect(openSquares(opened)).toEqual([{ row: 8, column: 17, found: 'key' }]);
    for (const wrong of ['k', `${opened}.`, opened.replace('k', 'z'), 5, null]) expect(readOpened(wrong)).toBe('');
  });

  it('hold a danger until its piece moves on, and the DM tells its scene once', () => {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.start();
    a.move('peer-b', HERE);
    rolls = [DANGER, 73];
    a.move('peer-b', FAR);
    expect(b.getView().game?.dangers['peer-b']).toEqual({ level: 73, square: squareOf(FAR), told: false });
    b.tellScene('peer-b', 'Not mine to tell');
    a.tellScene('peer-b', 'A troll wakes.');
    a.tellScene('peer-b', 'Again?');
    expect(b.getView().log.filter((e) => e.kind === 'scene')).toMatchObject([{ text: 'A troll wakes.', level: 73, who: 'Bo' }]);
    expect(b.getView().game?.dangers['peer-b'].told).toBe(true);
    a.move('peer-b', HERE);
    expect(b.getView().game?.dangers).toEqual({});
  });
});

describe('rolling to move', () => {
  function playing() {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.start();
    b.open(12);
    a.move('peer-b', HERE);
    return { a, b, at: () => squareOf(a.placeOf('peer-b')!), start: squareOf(HERE) };
  }

  it('over 10 steps one square the chosen way and finds what is there', () => {
    const { b, at, start } = playing();
    rolls = [GOLD, 12];
    b.roll(11, 'up');
    expect(at()).toEqual({ row: start.row + 1, column: start.column });
    expect(b.getView().game?.shares['peer-b'].found).toEqual({ gold: 12 });
    b.roll(15, 'left');
    expect(at()).toEqual({ row: start.row + 1, column: 17 });
    b.roll(15, 'right');
    b.roll(15, 'down');
    expect(at()).toEqual(start);
  });

  it('goes a square further for every five over 10, as far as the globe goes', () => {
    const { b, at, start } = playing();
    b.roll(16, 'left');
    expect(at()).toEqual({ row: start.row, column: 16 });
    b.roll(20, 'up', { skill: 'strength' });
    expect(at()).toEqual({ row: start.row + 4, column: 16 });
    b.roll(20, 'up', { skill: 'strength' });
    expect(at()).toEqual({ row: 8, column: 16 });
    expect(b.getView().log.filter((e) => e.kind === 'square')).toHaveLength(3);
  });

  it('under 10 stays where it is', () => {
    const { b, at, start } = playing();
    const finds = () => b.getView().log.filter((e) => e.kind === 'square').length;
    const before = finds();
    b.roll(9, 'up');
    b.roll(1, 'left');
    expect(at()).toEqual(start);
    expect(finds()).toBe(before);
  });

  it('exactly 10 waits for the Dragon-Master, who moves the piece or keeps it', () => {
    const { a, b, at, start } = playing();
    b.roll(10, 'up');
    expect(at()).toEqual(start);
    expect(b.getView().game?.asks['peer-b']).toMatchObject({ toward: 'up' });
    b.rule('peer-b', true);
    expect(at()).toEqual(start);
    a.rule('peer-b', false);
    expect(at()).toEqual(start);
    expect(b.getView().game?.asks).toEqual({});
    b.roll(10, 'up');
    rolls = [KEY, 3];
    a.rule('peer-b', true);
    expect(at()).toEqual({ row: start.row + 1, column: start.column });
    expect(b.getView().game?.shares['peer-b'].found).toEqual({ key: 3 });
    expect(b.getView().log.filter((e) => e.kind === 'ruling')).toMatchObject([{ moved: false }, { moved: true }]);
  });

  it('cannot step over the top or bottom of the globe', () => {
    expect(stepPlace([0, 1, 0], 'up')).toBeNull();
    expect(stepPlace([0, -1, 0], 'down')).toBeNull();
    expect(squareOf(stepPlace([0, 1, 0], 'down')!).row).toBe(7);
  });
});

describe('taking turns', () => {
  function table3() {
    const [a, b, c, d] = ['Asha', 'Bo', 'Cy', 'Di'].map((name, i) => join(`peer-${'abcd'[i]}`, name));
    a.claimDm();
    a.start();
    return { a, b, c, d, turns: () => c.getView().game!.turns! };
  }

  it('starts once everyone but the DM has rolled, highest first', () => {
    const { a, b, c, d, turns } = table3();
    expect(a.mayOpen()).toBe(false);
    b.open(7);
    b.open(20);
    c.open(15);
    b.roll(20, 'left');
    expect(turns().order).toEqual([]);
    d.open(15);
    expect(turns()).toMatchObject({ order: ['peer-c', 'peer-d', 'peer-b'], at: 'peer-c' });
    expect(b.getView().log.find((e) => e.kind === 'order')).toMatchObject({ order: [{ who: 'Cy', value: 15 }, { who: 'Di', value: 15 }, { who: 'Bo', value: 7 }] });
  });

  it('passes after each roll, waits for a 10, and moves nobody out of turn', () => {
    const { a, b, c, d, turns } = table3();
    b.open(7); c.open(15); d.open(12);
    const before = a.placeOf('peer-b');
    b.roll(20, 'left');
    a.receive('peer-b', { t: 'log', entry: { id: 'peer-b:x', name: 'Bo', at: clock, kind: 'roll', sides: 20, value: 20, toward: 'left' } });
    expect(a.placeOf('peer-b')).toEqual(before);
    c.roll(3, 'left');
    expect(turns().at).toBe('peer-d');
    d.roll(10, 'left');
    expect(turns().at).toBe('peer-d');
    a.rule('peer-d', false);
    expect(turns().at).toBe('peer-b');
    b.roll(20, 'left');
    expect(turns().at).toBe('peer-c');
  });

  it('puts whoever joins a running game last, and goes past those who leave', () => {
    const { a, b, c, d, turns } = table3();
    b.open(7); c.open(15); d.open(12);
    const e = join('peer-e', 'Ed');
    expect(turns().order).toEqual(['peer-c', 'peer-d', 'peer-b', 'peer-e']);
    expect(e.mayOpen()).toBe(false);
    c.roll(2, 'up');
    room.delete('peer-d');
    for (const t of [a, b, c, e]) t.remove('peer-d');
    expect(turns().at).toBe('peer-b');
    a.skipTurn();
    expect(turns().at).toBe('peer-e');
    // Back after a reload, they still have their place.
    join('peer-d', 'Di');
    e.roll(2, 'up');
    c.roll(2, 'up');
    expect(turns().at).toBe('peer-d');
  });

  it('can start without a player who does not roll, and follows the seat to its next holder', () => {
    const { a, b, c, turns } = table3();
    a.skipTurn();
    expect(turns().order).toEqual([]);
    b.open(7); c.open(15);
    a.skipTurn();
    expect(turns().order).toEqual(['peer-c', 'peer-b', 'peer-d']);
    a.handDmTo('peer-c');
    expect(turns()).toMatchObject({ order: ['peer-b', 'peer-d', 'peer-a'], at: 'peer-b' });
  });

  it('lets a lost roll be made again', () => {
    const { a, b, c, d } = table3();
    b.open(7); c.open(15); d.open(12);
    room.delete('peer-a');
    c.roll(2, 'up');
    expect(c.mayRoll()).toBe(false);
    clock += 16_000;
    c.beat();
    expect(c.mayRoll()).toBe(true);
    room.set('peer-a', a);
    c.roll(2, 'up');
    expect(a.getView().game?.turns?.at).toBe('peer-d');
  });
});

describe('boosts, items and the Dragon-Master', () => {
  function two() {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    b.declare(' Old   map ');
    a.claimDm();
    a.start();
    b.open(12);
    return { a, b };
  }

  it('add an ability and an item to the roll, by the DM\'s own records', () => {
    const { a, b } = two();
    a.declare('Old Map', 3);
    a.move('peer-b', HERE);
    b.roll(1, 'up', { skill: 'magic' });
    expect(squareOf(a.placeOf('peer-b')!)).toEqual(squareOf(HERE));
    b.roll(1, 'up', { skill: 'strength' });
    expect(squareOf(a.placeOf('peer-b')!).row).toBe(squareOf(HERE).row + 1);
    b.roll(7, 'up', { item: 'old map' });
    expect(a.getView().game?.asks['peer-b']).toBeTruthy();
    expect(a.getView().log.at(-1)).toMatchObject({ kind: 'roll', value: 7, item: { name: 'Old map', plus: 3 } });
    a.skipTurn();
    a.receive('peer-b', { t: 'log', entry: { id: 'peer-b:x', name: 'Bo', at: clock, kind: 'roll', sides: 20, value: 2, toward: 'up', item: { name: 'Old map', plus: 20 } } });
    expect(squareOf(a.placeOf('peer-b')!).row).toBe(squareOf(HERE).row + 1);
  });

  it('tell everyone of a new item, which only the DM boosts and gives', () => {
    const { a, b } = two();
    const c = join('peer-c', 'Cy');
    b.declare('Lamp');
    expect(c.getView().log).toContainEqual(expect.objectContaining({ kind: 'item', name: 'Bo', item: 'Lamp' }));
    a.declare('Crown', 2);
    expect(c.getView().game?.items).toEqual([{ name: 'Old map', boost: 0 }, { name: 'Lamp', boost: 0 }, { name: 'Crown', boost: 2 }]);
    expect(b.reward('peer-c', 'Crown')).toBe(false);
    expect(a.reward('peer-c', 'Sword')).toBe(false);
    expect(a.reward('peer-c', 'crown', 2)).toBe(true);
    a.reward('peer-c', 'Crown');
    expect(c.getView().game?.shares['peer-c'].given).toEqual([{ name: 'Crown', quantity: 3 }]);
    expect(b.getView().log).toContainEqual(expect.objectContaining({ kind: 'reward', to: 'peer-c', who: 'Cy', item: 'Crown', quantity: 1 }));
    a.save();
    expect(reload(b.getView().saves[0]).items).toHaveLength(3);
    expect(a.end()).toContain('• Cy: 3 Crown');
    clock += 1;
    a.start();
    expect(a.getView().game?.items).toEqual([]);
  });

  it('go from one player to another once, through the DM', () => {
    const { a, b } = two();
    const c = join('peer-c', 'Cy');
    b.sendItem('peer-c', 'Old map', 2);
    expect(c.getView().game?.shares['peer-c']).toBeUndefined();
    clock += 16_000;
    b.beat();
    b.carry([{ name: 'Old map', quantity: 3 }]);
    expect(b.sendItem('peer-c', 'Old map', 2)).toBe(true);
    const asked = sent.find((s) => s.message.t === 'send')!.message;
    a.receive('peer-b', asked);
    expect(c.getView().game?.shares).toMatchObject({ 'peer-b': { sent: [{ name: 'Old map', quantity: 2 }] }, 'peer-c': { given: [{ name: 'Old map', quantity: 2 }] } });
    expect(c.getView().log.filter((e) => e.kind === 'sent')).toMatchObject([{ byWho: 'Bo', who: 'Cy', item: 'Old map', quantity: 2 }]);
    expect(b.maySend()).toBe(true);
    // What is gone cannot be sent again, even before the sender's own bag has caught up.
    b.sendItem('peer-c', 'Old map', 2);
    expect(c.getView().game?.shares['peer-c'].given).toEqual([{ name: 'Old map', quantity: 2 }]);
    clock += 16_000;
    b.beat();
    // Nothing moves without the DM's device, and a second one waits for the first.
    room.delete('peer-a');
    b.sendItem('peer-c', 'Old map', 1);
    expect(b.sendItem('peer-c', 'Old map', 1)).toBe(false);
    expect(c.getView().game?.shares['peer-c'].given).toEqual([{ name: 'Old map', quantity: 2 }]);
    expect(a.end()).toContain('• Cy: 2 Old map');
  });

  it('keep count of what was handed on, however much it comes to', () => {
    const { b } = two();
    const c = join('peer-c', 'Cy');
    const all = { name: 'Rope', quantity: 9999 };
    b.carry([all]);
    b.sendItem('peer-c', 'Rope', 9999);
    c.carry([all]);
    c.sendItem('peer-b', 'Rope', 9999);
    b.carry([]); b.carry([all]);
    b.sendItem('peer-c', 'rope', 1);
    const more = { name: 'Rope', quantity: 10_000 };
    expect(c.getView().game?.shares).toMatchObject({ 'peer-b': { sent: [more], given: [all] }, 'peer-c': { given: [more], sent: [all] } });
    // Sent 10,000 and given 9,999 back: one fewer than they began with.
    expect(openBag({ g: { items: [all], taken: {} } }, 'g', 'peer-b', earnedOf(c.getView().game!.shares['peer-b'])).g.items).toEqual([{ name: 'Rope', quantity: 9998 }]);
  });

  it('show everyone what a player carries', () => {
    const { a, b } = two();
    b.carry([{ name: 'Rope', quantity: 2 }, { name: 'Dust', quantity: 0 }]);
    const c = join('peer-c', 'Cy');
    for (const t of [a, c]) expect(t.getView().players.get('peer-b')?.items).toEqual([{ name: 'Rope', quantity: 2 }]);
    sent.length = 0;
    b.carry([{ name: 'Rope', quantity: 2 }]);
    expect(sent).toEqual([]);
    b.carry([]);
    expect(a.getView().players.get('peer-b')?.items).toBeUndefined();
  });

  it('are swapped whole, once the other player says yes', () => {
    const { a, b } = two();
    const c = join('peer-c', 'Cy');
    const [rope, lamp] = [{ name: 'Rope', quantity: 2 }, { name: 'Lamp', quantity: 1 }];
    b.offerSwap('peer-c', rope, lamp);
    expect(c.getView().game?.offers).toEqual({});
    b.carry([rope]);
    c.carry([lamp]);
    expect(b.offerSwap('peer-a', rope, lamp)).toBe(true);
    expect(a.getView().game?.offers).toEqual({});
    b.offerSwap('peer-c', rope, lamp);
    expect(c.getView().game?.offers['peer-b']).toMatchObject({ to: 'peer-c', give: rope, want: lamp });
    c.answerSwap('peer-b', false);
    expect(c.getView().game?.offers).toEqual({});
    b.offerSwap('peer-c', rope, lamp);
    // Only the two of them have a say.
    a.receive('peer-d', { t: 'answer', game: a.getView().game!.id, from: 'peer-b', id: a.getView().game!.offers['peer-b'].id, yes: true });
    expect(c.getView().game?.shares['peer-c']?.given).toBeUndefined();
    const yes = () => c.answerSwap('peer-b', true);
    yes(); yes();
    expect(c.getView().game).toMatchObject({
      offers: {},
      shares: { 'peer-b': { sent: [rope], given: [lamp] }, 'peer-c': { sent: [lamp], given: [rope] } },
    });
    expect(b.getView().log.filter((e) => e.kind === 'swap')).toMatchObject([{ byWho: 'Bo', who: 'Cy', gave: rope, got: lamp }]);
    // The offered item was sent to someone else in the meantime: no swap.
    const d = join('peer-d', 'Di');
    // Their bags have settled, and each found another of the same.
    b.carry([lamp]); b.carry([rope]);
    c.carry([rope]); c.carry([lamp]);
    b.offerSwap('peer-c', rope, lamp);
    b.sendItem('peer-d', 'Rope', 2);
    yes();
    expect(d.getView().game?.shares['peer-d'].given).toEqual([rope]);
    expect(c.getView().game?.shares['peer-c'].given).toEqual([rope]);
    expect(c.getView().log.filter((e) => e.kind === 'swap')).toHaveLength(1);
    expect(c.getView().game?.offers).toEqual({});
    // An offer goes when one of the two leaves.
    b.carry([]); b.carry([rope]);
    clock += 16_000;
    b.beat();
    b.offerSwap('peer-c', rope, lamp);
    expect(a.getView().game?.offers['peer-b']).toBeTruthy();
    room.delete('peer-c');
    a.remove('peer-c');
    expect(a.getView().game?.offers).toEqual({});
  });

  it('leave the DM\'s own piece free of squares', () => {
    const { a } = two();
    a.move('peer-a', HERE);
    rolls = [DANGER, 73];
    a.move('peer-a', FAR);
    expect(a.placeOf('peer-a')).toEqual(FAR);
    expect(a.getView().game?.dangers).toEqual({});
    expect(a.getView().log.some((e) => e.kind === 'square')).toBe(false);
  });
});

describe('health', () => {
  it('starts at 10, is the DM\'s to change, and goes down in a danger above 50', () => {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.start();
    const health = () => b.getView().game?.shares['peer-b']?.health;
    a.move('peer-b', HERE);
    rolls = [DANGER, 50];
    a.move('peer-b', FAR);
    expect(health()).toBeUndefined();
    rolls = [DANGER, 51];
    a.move('peer-b', [1, 0, 0]);
    expect(health()).toBe(9);
    expect(b.getView().log.at(-1)).toMatchObject({ kind: 'health', who: 'Bo', health: 9, by: -1 });
    b.setHealth('peer-b', 20);
    a.setHealth('peer-b', 100);
    a.setHealth('peer-a', 3);
    expect(health()).toBe(9);
    a.setHealth('peer-b', 12);
    expect(health()).toBe(12);
    a.setHealth('peer-b', 0);
    rolls = [DANGER, 99];
    a.move('peer-b', [-1, 0, 0]);
    expect(health()).toBe(0);
    a.save();
    expect(reload(b.getView().saves[0]).shares['peer-b'].health).toBe(0);
  });
});

describe('when the Dragon-Master leaves a running game', () => {
  function running() {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    const c = join('peer-c', 'Cy');
    a.claimDm();
    a.narrate('Long ago.');
    a.start();
    return { a, b, c };
  }

  it('saves it for everyone and closes the table, once', () => {
    const { a, b, c } = running();
    expect(b.closeTable()).toBe(false);
    expect(a.closeTable()).toBe(true);
    expect(a.closeTable()).toBe(false);
    for (const t of [b, c]) {
      expect(t.getView().closed).toBe(true);
      expect(t.getView().saves).toMatchObject([{ dm: 'Asha', over: false, tale: [{ text: 'Long ago.' }] }]);
    }
  });

  it('waits for one who only reloaded, then every player saves what they heard', () => {
    const { a, b, c } = running();
    room.delete('peer-a');
    for (const t of [b, c]) t.remove('peer-a');
    clock += DM_GONE_MS - 1;
    b.beat();
    expect(b.getView().closed).toBe(false);
    expect(b.claimDm()).toBe(false);
    // The first one is back before the time is up, and still leads.
    const back = join('peer-a', 'Asha');
    expect(c.dm()).toBe('peer-a');
    room.delete('peer-a');
    for (const t of [b, c]) t.remove('peer-a');
    clock += DM_GONE_MS;
    c.beat();
    expect(c.getView().closed).toBe(true);
    expect(c.getView().saves).toMatchObject([{ id: back.getView().game!.id, dm: 'Asha', shares: { 'peer-b': { name: 'Bo' } } }]);
    expect(c.getView().saves[0].shares['peer-a']).toBeUndefined();
  });

  it('leaves a game that has not started open for the next Dragon-Master', () => {
    const a = join('peer-a');
    const b = join('peer-b');
    a.claimDm();
    expect(a.closeTable()).toBe(false);
    room.delete('peer-a');
    b.remove('peer-a');
    clock += DM_GONE_MS * 2;
    b.beat();
    expect(b.getView().closed).toBe(false);
  });
});

describe('saved games', () => {
  function played() {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.narrate('Long ago.');
    a.start();
    a.move('peer-b', HERE);
    rolls = [KEY, 2];
    a.move('peer-b', FAR);
    clock += 10;
    a.narrate('The door opens.');
    return { a, b };
  }

  it('reach everyone, and any player can bring one back another day', () => {
    const { a, b } = played();
    expect(b.save()).toBe(false);
    expect(a.save()).toBe(true);
    const kept = reload(b.getView().saves);
    expect(kept).toEqual(reload(a.getView().saves));

    room.clear();
    clock += 86_400_000;
    const b2 = join('peer-b', 'Bo', Math.random, null, kept);
    const c = join('peer-c', 'Cy');
    // Somebody who was not there gets the save from whoever holds it.
    expect(c.getView().saves).toEqual(b2.getView().saves);
    c.claimDm();
    expect(c.resume(kept[0].id)).toBe(true);
    for (const t of [b2, c]) {
      expect(t.getView().game).toMatchObject({ phase: 'live', shares: { 'peer-b': { found: { key: 2 } } } });
      expect(t.placeOf('peer-b')).toEqual(FAR);
      expect(t.getView().tale.map((e) => (e as { text: string }).text)).toEqual(['Long ago.', 'The door opens.']);
    }
  });

  it('are taken only from the DM or from someone asked', () => {
    const { a, b } = played();
    a.save();
    const forged = { ...reload(a.getView().saves[0]), id: 'peer-x:1' };
    a.receive('peer-b', { t: 'save', save: forged });
    expect(a.getView().saves).toHaveLength(1);
    expect(b.getView().saves).toHaveLength(1);
  });

  it('do not come back once the game has ended', () => {
    const { a, b } = played();
    a.save();
    const old = reload(b.getView().saves);
    clock += 1000;
    a.end();
    const late = join('peer-d', 'Di', Math.random, null, old);
    for (const t of [a, b, late]) expect(t.getView().saves).toMatchObject([{ over: true }]);
    a.beat(); late.beat();
    expect(a.getView().saves).toMatchObject([{ over: true }]);
  });
});

describe('the story of a game', () => {
  it('ends in a post with the scenes and what everyone earned', () => {
    const a = join('peer-a', 'Asha');
    join('peer-b', 'Bo');
    join('peer-c', 'Cy');
    a.claimDm();
    a.narrate('Long ago.');
    a.start();
    a.move('peer-b', HERE);
    rolls = [GOLD, 23, DANGER, 73];
    clock += 1;
    a.move('peer-b', FAR);
    a.move('peer-b', [1, 0, 0]);
    a.tellScene('peer-b', 'A troll wakes.');
    // More rolls than the log can hold do not push the story out.
    for (let i = 0; i < 250; i += 1) { clock += 1; a.roll(3, 'up'); }
    expect(a.end()).toBe([
      '🐉 A Roleplay adventure', 'Told by Dragon-Master Asha', 'Long ago.', '⚠️ Danger 73 of 100 for Bo\nA troll wakes.',
      '🎒 Earned along the way\n• Bo: 23 Gold (faced 1 danger)\n• Cy: nothing this time',
    ].join('\n\n'));
    expect(a.end()).toBeNull();
    // The next game starts empty, but for an opening told since, however far the log has moved on.
    for (let i = 0; i < 250; i += 1) { clock += 1; a.roll(3, 'up'); }
    clock += 1;
    a.narrate('A new day.');
    a.start();
    expect(a.end()).not.toContain('Long ago.');
    expect(a.getView().tale).toHaveLength(1);
  });

  it('reaches a latecomer whole, and a DM who reloaded', () => {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.start();
    for (let i = 0; i < 90; i += 1) { clock += 1; a.narrate(`${i} ${'é'.repeat(900)}`); }
    const whole = a.getView().tale.map((e) => e.id);
    expect(whole.length).toBeGreaterThan(80);
    expect(join('peer-c', 'Cy').getView().tale.map((e) => e.id)).toEqual(whole);
    expect(join('peer-a', 'Asha').getView().tale.map((e) => e.id)).toEqual(whole);
    expect(b.getView().tale).toHaveLength(whole.length);
    // Every message stays under what the mesh relays.
    for (const { message } of sent) expect(new TextEncoder().encode(JSON.stringify(message)).length).toBeLessThan(48 * 1024);
  });
});

describe('a story at its longest', () => {
  it('still reaches a player who missed one line but not the next', () => {
    const a = join('peer-a', 'Asha');
    const b = join('peer-b', 'Bo');
    a.claimDm();
    a.start();
    const tell = () => { clock += 1; a.narrate('x'.repeat(1000)); };
    for (let i = 0; i < 130; i += 1) tell();
    room.delete('peer-b');
    tell();
    room.set('peer-b', b);
    tell();
    const ids = (t: RoleplayTable) => t.getView().tale.map((e) => e.id);
    expect(ids(b)).toHaveLength(ids(a).length);
    expect(ids(b)).not.toEqual(ids(a));
    b.beat();
    expect(ids(b)).toEqual(ids(a));
    sent.length = 0;
    a.beat(); b.beat();
    expect(sent.filter((s) => s.message.t === 'tale')).toEqual([]);
  });
});

describe('saves in parts', () => {
  it('join into one copy, and an older copy never replaces a newer one', () => {
    const tale = Array.from({ length: 60 }, (_, i) => ({ id: `peer-a:${i}`, from: 'peer-a', name: 'A', at: i, kind: 'story' as const, text: 'x'.repeat(900) }));
    const base: SavedGame = { id: 'g', at: 5, dm: 'A', over: false, places: {}, shares: {}, tale: [] };
    const pages = talePages(tale);
    expect(pages.length).toBeGreaterThan(1);
    const held = [...pages].reverse().reduce<readonly SavedGame[]>((all, page) => keepSave(all, { ...base, tale: page }), []);
    expect(held).toEqual([{ ...base, tale }]);
    expect(keepSave(held, { ...base, at: 4 })).toBe(held);
    expect(joinTales(tale, tale.slice(3))).toBe(tale);
  });
});
