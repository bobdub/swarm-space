import { StandaloneSwarmMesh, type SwarmPeer } from '@/lib/p2p/swarmMesh.standalone';
import { onSharingChange, sharingChoice } from '@/lib/p2p/backgroundSharing';
import { MeshTab } from '@/lib/p2p/meshTab';
import { ASK, AWAY, HEAR, ONLY_HERE, READ, TELL, type MeshAnswer, type MeshAsk, type MeshState, type Name } from './meshWords';
import { speak, type Line } from './wire';

/**
 * The mesh for SWARM's page where SwarmOS's node is the one on it (os/node/src/meshDoor.ts). The page is nobody of its own: it
 * says and hears everything as the node. What a page reads without waiting is a copy here, and the node keeps it true.
 *
 * Of several windows one is on the mesh, as with the tabs of a browser. In the others SWARM looks switched off, and they say so.
 *
 * Calls need nothing more: the page makes their connections itself, and only their set-up goes through `send`.
 */
type Mesh = { [K in keyof StandaloneSwarmMesh]: StandaloneSwarmMesh[K] };
type Handler = (...args: never[]) => void;
type Reads = Pick<Mesh, Name<typeof READ>>;
type Asks = Pick<Mesh, Name<typeof ASK>>;
type Tells = Pick<Mesh, Name<typeof TELL>>;
type Hears = Pick<Mesh, Name<typeof HEAR>>;

/** These tell their listener how it is now, and then each time it changes. */
const CURRENT: Partial<Record<Name<typeof HEAR>, Name<typeof READ>>> = {
  onPhaseChange: 'getPhase', onPeersChange: 'getPeerDetails', onLibraryChange: 'getLibrary', onToggleChange: 'getToggles', onMiningChange: 'getMiningStats',
};

const table = <T extends object>(names: readonly (keyof T)[], make: (name: never) => unknown) => Object.fromEntries(names.map((name) => [name, make(name as never)])) as unknown as T;

/** Resolves once the node has said how things are. Rejects when it is gone before that. */
export function remoteMesh(line: Line): Promise<StandaloneSwarmMesh> {
  let state: MeshState = {};
  let last = 0;
  let over = false;
  let begun = () => {};
  const handlers = new Map<string, Set<Handler>>();
  const channels = new Map<string, Set<(peerId: string, payload: unknown) => void>>();
  const beforeStop = new Set<() => void>();
  const open = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void; peer?: string; size: number }>();
  /** What the page sent and the node has not passed on yet, for those who hold back while much waits. */
  const onTheWay = new Map<string, number>();

  const report = (error: unknown) => console.error('[mesh] SwarmOS was not understood:', error);
  const say = speak<MeshAsk, MeshAnswer>(line, hear, (error, unsaid) => {
    if (unsaid && 'r' in unsaid) settle(unsaid.r, { error: (error as Error).message });
    else report(error);
  });
  const run = (list: Iterable<Handler>, args: unknown[]) => {
    for (const each of [...list]) { try { (each as (...args: unknown[]) => void)(...args); } catch (error) { console.error('[mesh] A listener failed:', error); } }
  };
  const emit = (name: Name<typeof HEAR>, args: unknown[] = []) => {
    const now = name === 'onRelayChange' ? 'getRelayedPeerIds' : CURRENT[name];
    run(handlers.get(name) ?? [], now ? [copy(state[now])] : args);
  };
  /** Each reader gets its own, as from the mesh, and can sort or change it. */
  const copy = <T,>(value: T): T => (typeof value === 'object' ? structuredClone(value) : value);
  const read = <K extends keyof Reads>(name: K) => copy(state[name]) as ReturnType<Reads[K]>;
  const tellNow = () => { emit('onPhaseChange'); emit('onPeersChange'); emit('onRelayChange'); };
  const goAway = () => { state = { ...state, ...structuredClone(AWAY) }; tellNow(); };

  /** This window is the one on the mesh. */
  let here = false;
  const comeHere = async () => {
    here = true;
    await ask((r) => ({ do: 'here', r, on: true }));
    if (here) tellNow();
  };
  const windowLock = new MeshTab({
    onLost: () => {
      // Calls end here and say goodbye while this window can still send.
      run(beforeStop, []);
      here = false;
      ask((r) => ({ do: 'here', r, on: false })).catch(() => { /* the node is gone */ });
      goAway();
    },
    onFree: () => { comeHere().catch(report); },
  }, () => 'swarmos-node');
  /** The app says whether a window is open (backgroundSharing.ts), and the node shares files by it. */
  let seen = false;
  const look = () => {
    const now = sharingChoice()?.out === false;
    if (now === seen) return;
    seen = now;
    say({ do: 'seen', on: seen });
  };
  const isLinked = (peerId: string) => read('getConnectedPeerIds').includes(peerId);

  function settle(r: number, { value, error, waiting }: { value?: unknown; error?: string; waiting?: number }) {
    const asked = open.get(r);
    if (!asked) return;
    open.delete(r);
    if (asked.peer) {
      onTheWay.set(asked.peer, Math.max(0, (onTheWay.get(asked.peer) ?? 0) - asked.size));
      if (waiting !== undefined) state.waiting = { ...state.waiting, [asked.peer]: waiting };
    }
    if (error === undefined) asked.resolve(value);
    else asked.reject(new Error(error));
  }
  function hear(said: MeshAnswer) {
    if (said.say === 'state') { state = { ...state, ...said.state }; begun(); }
    else if (said.say === 'event') emit(said.name, said.args);
    else if (said.say === 'message') run(channels.get(said.channel) ?? [], [said.peer, said.payload]);
    else settle(said.r, said);
  }
  const ask = <T,>(said: (r: number) => MeshAsk, peer?: string, size = 0) => new Promise<T>((resolve, reject) => {
    if (over) return reject(new Error('SwarmOS\'s node does not answer'));
    const r = ++last;
    open.set(r, { resolve: resolve as (value: unknown) => void, reject, peer, size });
    say(said(r));
  });
  const call = <T,>(name: Extract<MeshAsk, { do: 'call' }>['name'], args: unknown[]) => ask<T>((r) => ({ do: 'call', r, name, args }));
  const tell = (name: Extract<MeshAsk, { do: 'call' }>['name'], args: unknown[]) => { if (here || !ONLY_HERE.has(name)) call(name, args).catch((error) => console.warn(`[mesh] ${name}:`, error)); };

  /** Files' settings and trust are worked out from localStorage and from what is given, which the page has too. Made anew each time, as it keeps what it once read. */
  const plain = () => Object.create(StandaloneSwarmMesh.prototype) as StandaloneSwarmMesh;
  /** What this page chose for files, until localStorage has it from the node. */
  const chosen = new Map<string, Partial<ReturnType<Mesh['getFilePref']>>>();
  const watchChoices = (event: StorageEvent) => { if (event.key === null || event.key === StandaloneSwarmMesh.PREFS_KEY) chosen.clear(); };
  window.addEventListener('storage', watchChoices);
  const unused = (name: string) => () => { throw new Error(`${name} is only in SwarmOS's node`); };

  const online = () => read('getPhase') === 'online';
  const other = (peerId: string) => { const id = peerId.trim(); return Boolean(id) && id !== read('getPeerId') && !mesh.isBlocked(id); };
  const attempt = (name: Parameters<typeof tell>[0], args: unknown[], worthIt: boolean) => {
    tell(name, args);
    return here && worthIt;
  };

  const tells = table<Tells>(TELL, (name: Name<typeof TELL>) => (...args: unknown[]) => tell(name, args));
  const mesh: Mesh = {
    ...table<Reads>(READ, (name: Name<typeof READ>) => () => read(name)),
    ...table<Asks>(ASK, (name: Name<typeof ASK>) => (...args: unknown[]) => call(name, args)),
    ...tells,
    ...table<Hears>(HEAR, (name: Name<typeof HEAR>) => (handler: Handler) => {
      const list = handlers.get(name) ?? new Set();
      handlers.set(name, list.add(handler));
      const now = CURRENT[name];
      if (now) (handler as (now: unknown) => void)(read(now));
      return () => { list.delete(handler); };
    }),

    // The mesh does these at once, and who asks looks right after.
    stop: () => {
      run(beforeStop, []);
      tells.stop();
      goAway();
    },
    setToggle: (key, value) => {
      state.getToggles = { ...read('getToggles'), [key]: value };
      if (key === 'autoConnect') state.isAutoConnectEnabled = value;
      tells.setToggle(key, value);
    },
    blockPeer: (id, options) => { state.getBlockedPeers = [...new Set([...read('getBlockedPeers'), id])]; tells.blockPeer(id, options); },
    unblockPeer: (id, options) => { state.getBlockedPeers = read('getBlockedPeers').filter((each) => each !== id); tells.unblockPeer(id, options); },
    disconnectPeer: (peerId) => { state.apart = [...new Set([...state.apart ?? [], peerId.trim()])]; tells.disconnectPeer(peerId); },

    isBlocked: (id) => read('getBlockedPeers').includes(id),
    isKeptApart: (peerId) => state.apart?.includes(peerId) ?? false,
    isPeerRelayed: (peerId) => read('getRelayedPeerIds').includes(peerId),
    provenUserId: (peerId) => state.proven?.[peerId],
    getFileSeederCount: (fileId) => read('getAllFileSeederCounts').get(fileId) ?? 0,
    getBufferedAmount: (peerId) => (state.waiting?.[peerId] ?? 0) + (onTheWay.get(peerId) ?? 0),
    getPeerRttMs: (peerId, since) => {
      const peer = (state.getPeerDetails as SwarmPeer[] | undefined)?.find((each) => each.peerId === peerId);
      return peer?.lastPongFor != null && peer.lastPongFor >= since ? peer.avgRttMs : null;
    },
    getFilePref: (fileId) => ({ ...plain().getFilePref(fileId), ...chosen.get(fileId) }),
    setFilePref: (fileId, key, value) => {
      // One file at a time is first.
      if (key === 'hostFirst' && value) for (const each of chosen.values()) delete each.hostFirst;
      chosen.set(fileId, { ...chosen.get(fileId), [key]: value });
      tells.setFilePref(fileId, key, value);
    },
    isFileBlocked: (fileId) => { const { paused, ignored } = mesh.getFilePref(fileId); return paused || ignored || plain().isFileBlocked(fileId); },
    isHostFirst: (fileId) => mesh.getFilePref(fileId).hostFirst,
    computeTrustScore: (stats) => plain().computeTrustScore(stats),
    // The node knows who answers best, and puts its own pulls in order. The page's order stands for the page's.
    rankPeersBySynapticPath: (peerIds) => [...peerIds],
    // The node has no torrents of its own. Those of the page run in the page, over `send`.
    getTorrentSwarm: () => null,
    isInAnotherTab: () => windowLock.isElsewhere(),
    onTabChange: (handler) => windowLock.subscribe(handler),
    start: async () => { if (await windowLock.claim()) await call('start', []); },
    autoStart: async () => { if (await windowLock.claim()) await call('autoStart', []); },
    useThisTab: async () => {
      if (!(await windowLock.take())) return;
      await comeHere();
      await call('start', []);
    },
    onBeforeStop: (handler) => { beforeStop.add(handler); return () => { beforeStop.delete(handler); }; },

    connectToPeer: (peerId, intent) => attempt('connectToPeer', [peerId, intent], other(peerId)),
    dialViaBus: (peerId, source) => attempt('dialViaBus', [peerId, source], other(peerId) && online() && !isLinked(peerId.trim())),
    registerPeerConnection: (peerId) => attempt('registerPeerConnection', [peerId], other(peerId) && read('isAutoConnectEnabled')),
    punchRoomPeer: (peerId) => attempt('punchRoomPeer', [peerId], other(peerId) && !isLinked(peerId.trim()) && read('isAutoConnectEnabled')),
    knockBack: (peerId) => attempt('knockBack', [peerId], other(peerId) && !isLinked(peerId)),
    relayKnock: (via, peerId) => attempt('relayKnock', [via, peerId], via !== peerId && isLinked(via) && !mesh.isBlocked(peerId)),
    requestContent: (ids, peerId) => { tell('requestContent', [ids, peerId]); return ids.length ? (peerId ? 1 : read('getConnectedPeerIds').length) : 0; },

    send: (channel, peer, payload) => {
      const size = JSON.stringify(payload)?.length ?? 0;
      onTheWay.set(peer, (onTheWay.get(peer) ?? 0) + size);
      return ask<boolean>((r) => ({ do: 'send', r, channel, peer, payload }), peer, size).catch(() => false);
    },
    onMessage: (channel, handler) => {
      const list = channels.get(channel) ?? new Set();
      if (!list.size) say({ do: 'listen', channel, on: true });
      channels.set(channel, list.add(handler));
      return () => { if (list.delete(handler) && !list.size) say({ do: 'listen', channel, on: false }); };
    },
    sendPrivateProjectContent: (kind, data, to = () => true) => ask((r) => ({ do: 'privateContent', r, kind, data, users: Object.values(state.proven ?? {}).filter(to) })),
    addTransaction: (actionType, target, meta) => {
      const txId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      tell('addTransaction', [actionType, target, meta, txId]);
      return txId;
    },

    // No page uses these, and the whole list of posts would go over at each change.
    getContent: unused('getContent'),
    onContentChange: unused('onContentChange'),
    getAssetPullState: unused('getAssetPullState'),
  };

  return new Promise((resolve, reject) => {
    const looksAway = onSharingChange(look);
    look();
    begun = () => {
      begun = () => {};
      windowLock.claim().then((mine) => (mine ? comeHere() : undefined)).then(() => resolve(mesh as unknown as StandaloneSwarmMesh), reject);
    };
    line.onEnd(() => {
      over = true;
      looksAway();
      reject(new Error('SwarmOS\'s node does not answer'));
      for (const r of [...open.keys()]) settle(r, { error: 'SwarmOS\'s node does not answer' });
      goAway();
    });
  });
}
