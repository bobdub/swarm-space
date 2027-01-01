/** What the page and SwarmOS's node say to each other about the mesh. Every name here is one of the mesh's own. */

/** Read by the page at once and without asking, so the node tells them whenever they change. */
export const READ = ['getPhase', 'getPeerId', 'getNodeId', 'getSignalingEndpoint', 'getFlags', 'getToggles', 'getMiningStats', 'isMiningActive',
  'getLibrary', 'getBlockedPeers', 'getStats', 'getConnectedPeers', 'getConnectedPeerIds', 'getRelayedPeerIds', 'getPeerDetails', 'getStallDiagnoses',
  'getContentBlockCount', 'getChainSyncProgress', 'isAutoConnectEnabled', 'getLocalTrustScore', 'getAllFileSeederCounts'] as const;

/** Done by the node. The page gets a promise. */
export const ASK = ['start', 'autoStart', 'privateProjectState', 'takePrivateProjectState', 'hydrateProjectsIntoContentStore',
  'broadcastMarketSnapshot', 'getFileTransferList', 'deleteFile', 'flushStuckTransfers', 'reseedFile', 'ensureManifestAndChunks'] as const;

/** Done by the node, with nothing to hear about it. */
export const TELL = ['setToggle', 'removeFromLibrary', 'rememberKnownPeer', 'forgetKnownPeer', 'blockPeer', 'unblockPeer', 'stop', 'pingPeer', 'disconnectPeer',
  'addContent', 'broadcastNewPost', 'broadcastProject', 'sendPrivateProject', 'sendDeletedPrivateProjects', 'broadcastComment', 'broadcastMentionAlert',
  'forgetPublicContent', 'announceChainBlock', 'setFilePref', 'noteSourceOutcome', 'broadcast'] as const;

/** Done by the node with a number the page gave it already. */
export const NUMBERED = ['addTransaction'] as const;

/** Done by the node. The page is told at once whether it was worth a try, from what it knows. */
export const TRY = ['connectToPeer', 'dialViaBus', 'registerPeerConnection', 'punchRoomPeer', 'knockBack', 'relayKnock', 'requestContent'] as const;

/** Said to others or dialled by the window that is on the mesh, and by no other. What a person makes or chooses in another window still counts. */
export const ONLY_HERE: ReadonlySet<string> = new Set<string>(['broadcast', 'pingPeer', ...TRY]);

/** What the page can listen to. */
export const HEAR = ['onPhaseChange', 'onPeersChange', 'onLibraryChange', 'onRelayChange', 'onToggleChange', 'onMiningChange', 'onPeerDeparted', 'onContent',
  'onAlert'] as const;

export type Name<List extends readonly string[]> = List[number];

/** What belongs to single peers. */
export interface PeerFacts {
  /** The account each connected peer has proven. */
  proven: Record<string, string>;
  /** Bytes that wait to go out to each. */
  waiting: Record<string, number>;
  /** Those the person disconnected. */
  apart: string[];
}
/** How it looks where SWARM is not on the mesh: with it switched off, and in a window beside the one that is. */
export const AWAY = { getPhase: 'off', getConnectedPeerIds: [], getConnectedPeers: [], getRelayedPeerIds: [], getPeerDetails: [], proven: {}, waiting: {} };
export type MeshState = { [K in Name<typeof READ>]?: unknown } & Partial<PeerFacts>;

export type MeshAsk =
  | { do: 'call'; r: number; name: Name<typeof ASK> | Name<typeof TELL> | Name<typeof TRY> | Name<typeof NUMBERED>; args: unknown[] }
  | { do: 'send'; r: number; channel: string; peer: string; payload: unknown }
  /** Which accounts may have it was decided by the page. */
  | { do: 'privateContent'; r: number; kind: 'post' | 'comment'; data: Record<string, unknown>; users: string[] }
  | { do: 'listen'; channel: string; on: boolean }
  /** This window is the one on the mesh, or not any more. Until it is, it hears nothing and sends nothing. */
  | { do: 'here'; r: number; on: boolean }
  /** Somebody has a window of the browser open. A page can go on without one, and until it says so there is none. */
  | { do: 'seen'; on: boolean };

export type MeshAnswer =
  | { say: 'state'; state: MeshState }
  | { say: 'event'; name: Name<typeof HEAR>; args: unknown[] }
  | { say: 'message'; channel: string; peer: string; payload: unknown }
  | { say: 'result'; r: number; value?: unknown; error?: string; waiting?: number };
