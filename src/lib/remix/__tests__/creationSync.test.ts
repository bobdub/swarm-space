import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compositionToMolecule } from '@/lib/remix/labMaterials';
import { pictureFromStrokes } from '@/lib/world/labPicture';

const PROJECT = { id: 'p1', owner: 'alice', members: ['alice', 'bob'] };

/** Links between devices; a message is delivered on the next tick, as JSON. */
class Net {
  devices = new Map<string, Map<string, (peerId: string, payload: unknown) => void>>();
  links = new Set<string>();
  sent: { channel: string; to: string; payload: unknown }[] = [];
  link(a: string, b: string) { this.links.add(`${a}|${b}`); this.links.add(`${b}|${a}`); }
  unlink(a: string, b: string) { this.links.delete(`${a}|${b}`); this.links.delete(`${b}|${a}`); }
  mesh(me: string) {
    const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
    this.devices.set(me, handlers);
    const peers = () => [...this.devices.keys()].filter((id) => this.links.has(`${me}|${id}`));
    const send = async (channel: string, to: string, payload: unknown) => {
      if (!this.links.has(`${me}|${to}`)) return false;
      const wire = JSON.stringify(payload);
      this.sent.push({ channel, to, payload: JSON.parse(wire) });
      setTimeout(() => this.devices.get(to)?.get(channel)?.(me, JSON.parse(wire)), 0);
      return true;
    };
    return {
      send,
      broadcast: (channel: string, payload: unknown) => { for (const p of peers()) void send(channel, p, payload); },
      onMessage: (channel: string, h: (peerId: string, payload: unknown) => void) => { handlers.set(channel, h); return () => {}; },
      getConnectedPeerIds: peers,
      provenUserId: (peerId: string) => peerId,
    };
  }
}

/** One device: its own copy of the stores, signed in as `user`. */
async function device(net: Net, user: string) {
  vi.resetModules();
  vi.doMock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: user }) }));
  vi.doMock('@/lib/projects', () => ({
    getProject: async (id: string) => (id === PROJECT.id ? PROJECT : null),
    isProjectMember: (p: typeof PROJECT, id: string) => p.members.includes(id),
  }));
  const [sync, mints, tools, lab, forge, catalog] = await Promise.all([
    import('@/lib/remix/creationSync'),
    import('@/lib/remix/mintedPrefabsStore'),
    import('@/lib/brain/toolMintStore'),
    import('@/lib/remix/lab.bus'),
    import('@/lib/brain/tool.bus'),
    import('@/lib/brain/prefabHouseCatalog'),
  ]);
  const ask = sync.wireCreationSync(net.mesh(user));
  return { sync, ...mints, ...tools, ...lab, ...forge, ...catalog, ask };
}

/**
 * Lets every message on its way arrive and be answered. Counted in turns of
 * the event loop, not one 60 ms wait, which a busy machine can use up on the
 * first message with the answer still to come.
 */
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 2)); };
const mol = (name: string) => compositionToMolecule({ wood: 4, stone: 2 }, name)!;
const picture = pictureFromStrokes([{ color: '#112233', points: [{ x: 0, y: 0, pressure: 1 }, { x: 50, y: 40, pressure: 1 }] }])!;

beforeEach(() => { vi.stubGlobal('BroadcastChannel', undefined); vi.stubGlobal('indexedDB', undefined); });
// The mocks stay: every device sets its own, and Vitest settles queued mocks and
// unmocks together, so an unmock here could land after the next test's mock.
afterEach(() => { vi.unstubAllGlobals(); });

describe('Lab creations on the mesh', () => {
  it('reach whoever is connected, and whoever joins later, even once the maker has gone', async () => {
    const net = new Net();
    const alice = await device(net, 'alice');
    const bob = await device(net, 'bob');
    const carol = await device(net, 'carol');
    net.link('alice', 'bob');
    await alice.mintMolecule({ molecule: mol('Bench'), actorId: 'alice', sizePreset: 'standard' });
    await alice.mintMolecule({ molecule: mol('Sunset'), actorId: 'alice', sizePreset: 'painting', picture });
    await alice.forgeMoleculeAsTool({ molecule: mol('Shark Rod'), actorId: 'alice', actionKind: 'fish', rodMix: { gold: 12 } });
    await settle();
    expect(bob.listMintedPrefabs()).toHaveLength(2);
    expect(bob.listForgedTools()).toHaveLength(1);

    net.unlink('alice', 'bob');
    net.link('bob', 'carol');
    await carol.ask('bob');
    await settle();
    expect(carol.listMintedPrefabs().map((r) => r.prefab.label).sort()).toEqual(['Bench', 'Sunset']);
    expect(carol.listMintedPrefabs().find((r) => r.prefab.picture)?.prefab.picture).toEqual(picture);
    expect(carol.listForgedTools()[0]).toMatchObject({ actorId: 'alice', _origin: 'peer', tool: { rod: { gold: 12 } } });
    expect(carol.getPrefab(carol.listForgedTools()[0].id)).toBeTruthy();

    // Asking again sends nothing it already has.
    net.sent = [];
    await carol.ask('bob');
    await settle();
    expect(net.sent.filter((m) => m.to === 'carol')).toEqual([]);
  });

  it('keeps a project\'s creations between that project\'s people', async () => {
    const net = new Net();
    const alice = await device(net, 'alice');
    const bob = await device(net, 'bob');
    const mallory = await device(net, 'mallory');
    net.link('alice', 'mallory');
    await alice.mintMolecule({ molecule: mol('Secret'), actorId: 'alice', projectId: 'p1' });
    await alice.forgeMoleculeAsTool({ molecule: mol('Secret Axe'), actorId: 'alice', actionKind: 'chop', projectId: 'p1' });
    await mallory.ask('alice');
    await alice.ask('mallory');
    await settle();
    // Not even the ids go out: they spell the creations' names.
    expect(net.sent.filter((m) => m.to === 'mallory').map((m) => m.payload)).toEqual([{ have: [] }]);

    net.link('alice', 'bob');
    await bob.ask('alice');
    await settle();
    expect(bob.listMintedPrefabs()[0]).toMatchObject({ projectId: 'p1', prefab: { label: 'Secret' } });
    expect(bob.listForgedTools()).toHaveLength(1);
    net.sent = [];
    await bob.ask('alice');
    await settle();
    expect((net.sent[0].payload as { have: string[] }).have).toHaveLength(2);
    expect(net.sent.filter((m) => m.to === 'bob')).toEqual([]);
  });

  it('keeps received creations through a reload without marking them as its own', async () => {
    const net = new Net();
    const alice = await device(net, 'alice');
    const bench = await alice.mintMolecule({ molecule: mol('Bench'), actorId: 'alice' });
    const axe = await alice.forgeMoleculeAsTool({ molecule: mol('Axe'), actorId: 'alice', actionKind: 'chop' });

    vi.stubGlobal('indexedDB', new IDBFactory());
    const before = await device(net, 'bob');
    await before.acceptPeerMint(bench);
    await before.acceptPeerForgedTool(axe);
    const own = await before.mintMolecule({ molecule: mol('Mine'), actorId: 'bob' });
    // A peer's version of something already here is not taken.
    await before.acceptPeerMint({ ...own, actorId: 'thief' });

    const after = await device(net, 'bob');
    await Promise.all([after.hydrateMintedPrefabs(), after.hydrateForgedTools()]);
    expect(Object.fromEntries(after.listMintedPrefabs().map((r) => [r.prefab.label, [r.actorId, r._origin]])))
      .toEqual({ Bench: ['alice', 'peer'], Mine: ['bob', 'local'] });
    expect(after.listForgedTools()[0]._origin).toBe('peer');
  });

  it('refuses unsound records', async () => {
    const net = new Net();
    const alice = await device(net, 'alice');
    const { readPeerMint, readPeerTool } = alice.sync;
    const good = await alice.mintMolecule({ molecule: mol('Bench'), actorId: 'alice' });
    const tool = await alice.forgeMoleculeAsTool({ molecule: mol('Axe'), actorId: 'alice', actionKind: 'chop' });
    expect(readPeerMint(good)?.prefab).toEqual(good.prefab);
    expect(readPeerTool(tool)?.tool).toEqual(tool.tool);
    const mint = (patch: object) => readPeerMint({ ...good, prefab: { ...good.prefab, ...patch } });
    // It may not stand in for something built in, or be sold as if it were.
    expect(readPeerMint({ ...good, id: 'structure_jetty', prefab: { ...good.prefab, id: 'structure_jetty' } })).toBeNull();
    expect(mint({ id: 'mint:other' })).toBeNull();
    expect(mint({ sectionId: 'buildings' })).toBeNull();
    expect(mint({ width: 5000 })).toBeNull();
    expect(mint({ constituents: [{ symbol: 'constructor', count: 1 }] })).toBeNull();
    expect(mint({ picture: { w: 1 } })).toBeNull();
    expect(mint({ priceSwarm: 5 })?.prefab).not.toHaveProperty('priceSwarm');
    expect(readPeerTool({ ...tool, tool: { ...tool.tool, actionKind: 'claim' } })).toBeNull();
    expect(readPeerTool({ ...tool, id: 'tool_x', tool: { ...tool.tool, id: 'tool_x' } })).toBeNull();
  });
});
