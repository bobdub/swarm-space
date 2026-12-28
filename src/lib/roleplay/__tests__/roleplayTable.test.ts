import { beforeEach, describe, expect, it } from 'vitest';
import { noSkills, type Character, type StyleId } from '../character';
import { distance, landingPlace, PIECE_GAP, readPlace, type Place } from '../globe';
import { joinTales, keepSave, talePages, type SavedGame } from '../savedGame';
import { squareOf, stepPlace } from '../squares';
import { PLAYER_GONE_MS, RoleplayTable, type GameState } from '../roleplayTable';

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
    a.move('peer-b', HERE);
    return { a, b, at: () => squareOf(a.placeOf('peer-b')!), start: squareOf(HERE) };
  }

  it('over 10 steps one square the chosen way and finds what is there', () => {
    const { b, at, start } = playing();
    rolls = [GOLD, 12];
    b.roll(11, 'up');
    expect(at()).toEqual({ row: start.row + 1, column: start.column });
    expect(b.getView().game?.shares['peer-b'].found).toEqual({ gold: 12 });
    b.roll(20, 'left');
    expect(at()).toEqual({ row: start.row + 1, column: 17 });
    b.roll(15, 'right');
    b.roll(15, 'down');
    expect(at()).toEqual(start);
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
    a.move('peer-b', HERE);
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
