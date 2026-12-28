import { describe, expect, it } from 'vitest';
import { noSkills, type StyleId } from '../character';
import { isRoleplayRoom, newRoleplayRoom, ROLEPLAY_ROOM_ID, roleplayPathOf, roleplayUrl, roomOfTable } from '../roleplayPath';
import { isPeek, RoleplayTable } from '../roleplayTable';
import { freshTables, hearTable, TABLE_GONE_MS, tableName, tableState, withoutTeller, type OpenTable } from '../tables';

describe('rooms for games', () => {
  it('are told apart from every other room, and travel in a link', () => {
    const roomId = newRoleplayRoom();
    expect(newRoleplayRoom()).not.toBe(roomId);
    for (const id of [roomId, ROLEPLAY_ROOM_ID]) {
      expect(isRoleplayRoom(id)).toBe(true);
      const link = new URL(roleplayUrl('https://x.test', 'peer-a', id));
      expect([link.pathname, link.hash]).toEqual(['/roleplay', '#peer-a']);
      expect(roomOfTable(link.searchParams.get('table'))).toBe(id);
    }
    for (const id of ['brain-universe-shared', 'roleplay-table-', 'roleplay-table-a/b?c#d', `${roomId}${roomId}`, null]) expect(isRoleplayRoom(id)).toBe(false);
    expect(roomOfTable('../../wallet')).toBe(ROLEPLAY_ROOM_ID);
    expect(roleplayPathOf('meeting-x')).toBe('/roleplay');
  });
});

/** Tables on one mesh, each device at the table of its room, and someone outside who asks. */
function mesh() {
  const seated = new Map<string, { roomId: string; table: RoleplayTable }>();
  let tables: OpenTable[] = [];
  let now = 1_000_000;
  const wire = (m: unknown) => JSON.parse(JSON.stringify(m));
  const sit = (id: string, name: string, roomId: string, style: StyleId = 'knight') => {
    const others = () => [...seated].filter(([other, s]) => other !== id && s.roomId === roomId);
    const table = new RoleplayTable(id, { name, style, skills: { ...noSkills(), strength: 10 } }, {
      broadcast: (m) => others().forEach(([, s]) => s.table.receive(id, wire(m))),
      sendTo: (to, m) => { if (to === 'asker') tables = hearTable(tables, roomId, id, wire(m), now); else seated.get(to)?.table.receive(id, wire(m)); },
      now: () => now, ownRoom: roomId !== ROLEPLAY_ROOM_ID,
    });
    seated.set(id, { roomId, table });
    table.announce(true);
    return table;
  };
  return {
    sit,
    tables: () => tables,
    ask: () => { seated.forEach((s) => s.table.receive('asker', { t: 'peek' })); return tables; },
    later: (ms: number) => { now += ms; return freshTables(tables, now); },
  };
}

describe('the games going on', () => {
  it('each answer once, with who runs them and how many play', () => {
    const { sit, ask } = mesh();
    const own = newRoleplayRoom();
    const vex = sit('peer-a', 'Vex', ROLEPLAY_ROOM_ID);
    sit('peer-b', 'Bo', ROLEPLAY_ROOM_ID);
    vex.claimDm(); vex.start();
    sit('peer-d', 'Di', own);
    sit('peer-c', 'Cy', own);
    expect(ask()).toMatchObject([
      { roomId: ROLEPLAY_ROOM_ID, from: 'peer-a', dm: 'Vex', phase: 'live', players: 2 },
      { roomId: own, from: 'peer-c', dm: null, host: 'Cy', phase: null, players: 2 },
    ]);
    expect(ask()).toHaveLength(2);
    expect(ask().map(tableName)).toEqual(['Vex’s game', 'Cy’s game']);
    expect(ask().map(tableState)).toEqual(['2 players · playing now', '2 players · gathering · no Dragon-Master yet']);
  });

  it('leave the list when they stop answering, or their teller goes', () => {
    const { sit, ask, later } = mesh();
    sit('peer-a', 'Vex', ROLEPLAY_ROOM_ID);
    const heard = ask();
    expect(later(TABLE_GONE_MS)).toBe(heard);
    expect(later(1)).toEqual([]);
    expect(withoutTeller(heard, ROLEPLAY_ROOM_ID, 'peer-a')).toEqual([]);
    expect(withoutTeller(heard, ROLEPLAY_ROOM_ID, 'peer-b')).toBe(heard);
  });

  it('shows the Dragon-Master of an older app, who only sends their record', () => {
    const { sit } = mesh();
    const a = sit('peer-a', 'Vex', ROLEPLAY_ROOM_ID);
    a.claimDm();
    const record = (a as unknown as { me(): unknown }).me();
    const heard = hearTable([], ROLEPLAY_ROOM_ID, 'peer-a', JSON.parse(JSON.stringify(record)), 5);
    expect(heard).toMatchObject([{ roomId: ROLEPLAY_ROOM_ID, dm: 'Vex', players: null }]);
    expect(tableState(heard[0])).toBe('gathering');
    // Somebody else's record says nothing of the seat; their own, without it, empties it.
    expect(hearTable(heard, ROLEPLAY_ROOM_ID, 'peer-b', { t: 'me', player: { character: { name: 'Bo', style: 'knight', skills: { ...noSkills(), magic: 10 } } }, game: null }, 6)).toBe(heard);
    expect(hearTable(heard, ROLEPLAY_ROOM_ID, 'peer-a', { t: 'me', player: { character: { name: 'Vex', style: 'knight', skills: { ...noSkills(), magic: 10 } } }, game: null }, 6)).toEqual([]);
  });

  it('believes no card from another room or with nonsense in it', () => {
    const card = { t: 'table', dm: 'Vex', host: 'Vex', phase: 'live', players: 2 };
    const hear = (raw: unknown, roomId = ROLEPLAY_ROOM_ID) => hearTable([], roomId, 'peer-a', raw, 5);
    expect(hear(card)).toHaveLength(1);
    expect(hear(card, 'meeting-x')).toEqual([]);
    for (const wrong of [null, 'table', { ...card, host: 7 }, { ...card, players: -1 }, { ...card, players: 1e9 }]) expect(hear(wrong)).toEqual([]);
    expect(hear({ ...card, phase: 'party', dm: {} })).toMatchObject([{ phase: null, dm: null }]);
    // One device is at one table, however many it claims.
    expect(hearTable(hear(card), newRoleplayRoom(), 'peer-a', card, 6)).toHaveLength(1);
    expect(isPeek({ t: 'peek' })).toBe(true);
    expect(isPeek(null)).toBe(false);
  });
});
