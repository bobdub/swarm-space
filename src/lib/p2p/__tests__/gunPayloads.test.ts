import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../swarmMesh.standalone', () => ({
  getSwarmMeshStandalone: () => ({
    getStats: () => ({ phase: 'online', connectedPeers: 0 }),
    getPeerId: () => 'peer-self0',
    getMiningStats: () => null,
    isAutoConnectEnabled: () => false,
    getConnectedPeers: () => [],
    getPeerDetails: () => [],
    getLibrary: () => [],
  }),
}));

const NEWCOMER = 'peer-newcomer';
type Handler = (from: string, payload: unknown) => void;
const gun = vi.hoisted(() => ({ handlers: new Map<string, unknown>(), sent: [] as Array<[string, unknown]> }));
vi.mock('../transports/gunAdapter', () => ({
  GunAdapter: class {
    async start() { /* ready at once */ }
    stop() { /* nothing held */ }
    canSubmit() { return true; }
    onMessage(channel: string, fn: unknown) { gun.handlers.set(channel, fn); return () => {}; }
    broadcastToAll(channel: string, payload: unknown) { gun.sent.push([channel, payload]); return true; }
  },
}));

import { getGlobalCell, readGunBeacon, GLOBAL_CELL_STALE_THRESHOLD } from '../globalCell';

const receive = (channel: string, payload: unknown) => (gun.handlers.get(channel) as Handler)(NEWCOMER, payload);
const known = () => getGlobalCell().getKnownPeers().map((p) => p.peerId);
const beacon = (over: object = {}) => ({ peerId: NEWCOMER, trustScore: 0.3, ts: Date.now(), conns: 0, ...over });

describe('what the Global Cell writes to and reads from Gun', () => {
  beforeEach(async () => {
    gun.handlers.clear();
    gun.sent.length = 0;
    getGlobalCell().start();
    await vi.waitFor(() => expect(gun.sent.some(([channel]) => channel === 'presence')).toBe(true));
  });
  afterEach(() => getGlobalCell().stop());

  it('writes beacons and knocks as text, which Gun does not turn into a link', () => {
    expect(getGlobalCell().sendInviteKnock(NEWCOMER)).toBe(true);
    for (const [, payload] of gun.sent) expect(typeof payload).toBe('string');
    const [, knock] = gun.sent.find(([channel]) => channel === 'invite-knock')!;
    expect(JSON.parse(knock as string)).toMatchObject({ from: 'peer-self0', to: NEWCOMER });
  });

  it('hears a newcomer from a text beacon, and from an object one', () => {
    receive('presence', JSON.stringify(beacon()));
    receive('presence', beacon({ peerId: 'peer-other' }));
    expect(known()).toEqual([NEWCOMER, 'peer-other']);
  });

  it('dials back on a text knock, and on an object one', () => {
    const heard: string[] = [];
    const off = getGlobalCell().onInviteKnock((from) => heard.push(from));
    const knock = (id: string) => ({ id, from: NEWCOMER, to: 'peer-self0', at: Date.now() });
    receive('invite-knock', JSON.stringify(knock('k1')));
    receive('invite-knock', knock('k2'));
    receive('invite-knock', 'not json');
    receive('invite-knock', { '#': 'swarm-space/presence/x/payload' });
    off();
    expect(heard).toEqual([NEWCOMER, NEWCOMER]);
  });

  it('ignores links, nonsense and the replayed beacons of people long gone', () => {
    for (const payload of [
      { '#': 'swarm-space/presence/x/payload' }, 'not json', 'null', null, 7,
      JSON.stringify(beacon({ peerId: 'swarm-lobby-v1-0' })),
      JSON.stringify(beacon({ ts: 'now' })),
      JSON.stringify(beacon({ ts: Date.now() - GLOBAL_CELL_STALE_THRESHOLD - 1_000 })),
      JSON.stringify(beacon({ ts: Date.now() + GLOBAL_CELL_STALE_THRESHOLD + 60_000 })),
    ]) receive('presence', payload);
    expect(known()).toEqual([]);
  });

  it('keeps only fields of the right kind', () => {
    const now = 1_000_000;
    expect(readGunBeacon(JSON.stringify({
      peerId: NEWCOMER, ts: now, trustScore: 99, conns: 'many', helper: 'yes', location: 'brain', roles: ['gateway', 4], extra: 1,
    }), now)).toEqual({ peerId: NEWCOMER, ts: now, trustScore: 1, location: 'brain', roles: ['gateway'] });
  });
});
