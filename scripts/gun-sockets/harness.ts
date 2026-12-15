/**
 * Browser side of the Gun socket check (scripts/gun-sockets/check.mjs).
 * Drives the real consumers (Global Cell, TorrentSwarm relay, stalled-dial
 * inbox, room graph) through their own entry points and exposes them on
 * `window.H`. Private mesh members are reached on purpose: this is a test
 * harness, not app code.
 */
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { getGlobalCell } from '@/lib/p2p/globalCell';
import {
  joinRoomGraph, leaveRoomGraph, onRoomGraphPeer, onRoomGraphPeerGone, onRoomInboxSignal, sendRoomInboxSignal,
} from '@/lib/streaming/roomGraph';
import { MeshRelayLink } from '@/lib/p2p/meshRelayLink';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const mesh = getSwarmMeshStandalone() as Any;
const cell = getGlobalCell() as Any;
const peerId: string = mesh.getPeerId();

const events: string[] = [];
onRoomGraphPeer((room, peer) => events.push(`room-peer:${room}:${peer}`));
onRoomGraphPeerGone((room, peer, why) => events.push(`room-gone:${room}:${peer}:${why}`));
onRoomInboxSignal((room, from, env) => events.push(`room-inbox:${room}:${from}:${String(env.note)}`));
cell.onInviteKnock((from: string) => events.push(`knock:${from}`));
cell.onRegistry('gun-check', (_from: string, payload: unknown) => events.push(`registry:${String(payload)}`));
const relayLink = new MeshRelayLink();
relayLink.onMessage((from, raw) => events.push(`relay:${from}:${raw}`));

const H = {
  events,
  knownCellPeers() { return cell.getKnownPeers().map((p: { peerId: string }) => p.peerId); },
  knock(target: string) { return cell.sendInviteKnock(target); },
  publish(value: string) { return cell.publishRegistry('gun-check', `gun-check~${peerId}`, value); },
  roomSignal(room: string, to: string, note: string) {
    return sendRoomInboxSignal(room, to, { from: peerId, to, roomId: room, ts: Date.now(), note });
  },
  relayStart() { return relayLink.ensureStarted(peerId); },
  relaySend(to: string, raw: string) { return relayLink.send(to, raw); },
  relayStop() { relayLink.stop(); },
  /** Raw Global Cell traffic as the adapter hands it over (debugging delivery). */
  tapCell() {
    const adapter = cell.gunAdapter;
    adapter?.onMessage('*', (from: string, msg: unknown) => events.push(`cell-raw:${from}:${JSON.stringify(msg).slice(0, 200)}`));
    return !!adapter;
  },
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
  /** Pool entries (empty on builds without the pool, so the harness also runs on older code). */
  async poolStats() {
    const path = '/src/lib/p2p/transports/gunPool.ts';
    try { return (await import(/* @vite-ignore */ path)).getGunPoolStats(); } catch { return []; }
  },
  setHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  },
};
(window as Any).H = H;
(window as Any).__harnessReady = true;
