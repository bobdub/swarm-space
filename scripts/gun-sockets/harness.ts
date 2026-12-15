/**
 * Browser side of the Gun socket check (scripts/gun-sockets/check.mjs).
 * Drives the real consumers (Global Cell, TorrentSwarm relay, stalled-dial
 * inbox, room graph) through their own entry points and exposes them on
 * `window.H`. Private mesh members are reached on purpose: this is a test
 * harness, not app code.
 */
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { getGlobalCell } from '@/lib/p2p/globalCell';
import { joinRoomGraph, leaveRoomGraph } from '@/lib/streaming/roomGraph';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const mesh = getSwarmMeshStandalone() as Any;
const cell = getGlobalCell() as Any;
const peerId: string = mesh.getPeerId();

const H = {
  peerId,
  /** Pretend the mesh is online without PeerJS (no signaling server needed). */
  meshOnline() { mesh.phase = 'online'; mesh.flags.enabled = true; },
  cellStart() { cell.start(); },
  cellStop() { cell.stop(); },
  torrentStart() { mesh.startTorrentSwarm(); },
  torrentStop() { mesh.stopTorrentSwarm(); },
  hasTorrent() { return !!mesh.torrentSwarmInstance; },
  /** A hard loss followed by coming back online (the torrent subsystem restarts). */
  hardCycle() { mesh.stopTorrentSwarm(); mesh.startTorrentSwarm(); },
  stall(target: string) { mesh.stallTracker.watchNewDial(target); mesh.stallTracker.noteIceFailed(target); },
  directOpen(target: string) { mesh.stallTracker.noteOpen(target); },
  joinRoom(room: string) { joinRoomGraph(room, peerId); },
  leaveRoom() { leaveRoomGraph(); },
  /** The explicit disable path (goodbye, torrent, relay, Global Cell release). */
  meshStop() { mesh.stop(); },
  seedEventCount: 0,
  fireSeedEvent() {
    const file = new File([new Uint8Array([1, 2, 3])], 'rec.webm', { type: 'video/webm' });
    window.dispatchEvent(new CustomEvent('torrent-seed-file', { detail: { fileId: `f-${Date.now()}`, file, fileName: 'rec.webm' } }));
  },
  setHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  },
};
(window as Any).H = H;
(window as Any).__harnessReady = true;
