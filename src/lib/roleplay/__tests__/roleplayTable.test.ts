import { beforeEach, describe, expect, it } from 'vitest';
import { noSkills, type Character, type StyleId } from '../character';
import { distance, PIECE_GAP, type Place } from '../globe';
import { PLAYER_GONE_MS, RoleplayTable, type GameState } from '../roleplayTable';

const hero = (name: string, style: StyleId = 'knight'): Character => ({ name, style, skills: { ...noSkills(), strength: 10 } });

/** A room where every message arrives at once, as JSON like on the wire. */
let clock = 0;
let room: Map<string, RoleplayTable>;
let sent: Array<{ from: string; to: string | null; message: { t: string } }>;
beforeEach(() => { clock = 1_000_000; room = new Map(); sent = []; });

function join(id: string, name = id, random: () => number = Math.random, savedLog?: unknown): RoleplayTable {
  const wire = (m: unknown) => JSON.parse(JSON.stringify(m));
  const table = new RoleplayTable(id, hero(name), {
    broadcast: (m) => { sent.push({ from: id, to: null, message: wire(m) }); for (const [to, t] of [...room]) if (to !== id) t.receive(id, wire(m)); },
    sendTo: (to, m) => { sent.push({ from: id, to, message: wire(m) }); room.get(to)?.receive(id, wire(m)); },
    now: () => clock,
    random,
  }, savedLog);
  room.set(id, table);
  table.announce(true);
  return table;
}

const FAR: Place = [0, 0, -1];

describe('players', () => {
  it('meet, and a latecomer gets the game and the log', () => {
    const a = join('peer-a', 'Asha');
    a.claimDm();
    a.start();
    a.narrate('A door creaks.');
    a.roll(20, 17);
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
    const claim = (dm: string, since: number): GameState => ({ term: 1, rev: 0, dm, since, phase: 'waiting', places: {} });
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
    b.roll(6, 4);
    const [roll] = a.getView().log;
    expect(roll).toMatchObject({ kind: 'roll', name: 'Bo', sides: 6, value: 4 });
    a.receive('peer-b', { t: 'log', entry: roll });
    a.receive('peer-c', { t: 'log', entry: { ...roll, value: 6 } });
    a.receive('peer-b', { t: 'log', entry: { ...roll, id: 'peer-b:x', value: 9 } });
    a.receive('peer-b', { t: 'log', entry: { ...roll, id: 'peer-b:y', sides: 7 } });
    expect(a.getView().log).toHaveLength(1);
  });

  it('keeps own rolls across a reload', () => {
    const a = join('peer-a');
    a.roll(8, 3);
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
