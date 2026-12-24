/**
 * projectAppsBridge — carries App Store records (`projectAppsStore`) between
 * peers.
 *
 * A public project's records go over the mesh. A private project's go only to
 * members who proved who they are on this link, through the same gate as its
 * chat and calls (`privateProjectRooms`), and are refused on the open channel.
 *
 * A device keeps records only for projects it is on, or whose App Store is
 * open. It asks each newly connected peer for those, and asks everyone again
 * while an App Store is on screen.
 */
import { getCurrentUser } from '@/lib/auth';
import { getProject, getUserProjects, isPrivateProject, isProjectMember } from '@/lib/projects';
import {
  acceptProjectApps, attachProjectAppsGossip, listAppEditors, projectAppsBundle, setAppEditor, type ProjectAppsBundle,
} from '@/lib/remix/projectAppsStore';
import {
  getPrivateRoomTransport, projectIdForRoom, setPrivateProjectAppsHandler,
} from '@/lib/p2p/privateProjectRooms';
import type { Project } from '@/types';

const CHANNEL = 'project:apps';
const REQUEST_CHANNEL = 'project:apps:request';
const PEER_POLL_MS = 10_000;
const OPEN_STORE_ASK_MS = 20_000;
const MAX_ASKED_PROJECTS = 200;

interface AppsMesh {
  broadcast: (c: string, p: unknown) => void;
  send: (c: string, peerId: string, p: unknown) => Promise<boolean>;
  onMessage: (c: string, h: (peerId: string, payload: unknown) => void) => () => void;
  getConnectedPeerIds: () => string[];
}

interface PrivateAppsSignal {
  roomId: string;
  type: 'project-apps';
  request?: true;
  bundle?: ProjectAppsBundle;
}

const roomFor = (projectId: string) => `brain-project-${projectId}`;

const openStores = new Map<string, number>();
let mesh: AppsMesh | null = null;

async function loadProject(projectId: unknown): Promise<Project | null> {
  if (typeof projectId !== 'string' || !projectId) return null;
  return getProject(projectId).catch(() => null);
}

/** Take in a bundle that arrived the public or the private way. */
async function take(bundle: unknown, viaPrivate: boolean): Promise<void> {
  const project = await loadProject((bundle as ProjectAppsBundle | undefined)?.projectId);
  if (!project || isPrivateProject(project) !== viaPrivate) return;
  const me = getCurrentUser()?.id;
  if (!openStores.has(project.id) && !(me && isProjectMember(project, me))) return;
  await acceptProjectApps(bundle, project.owner);
}

const hasRecords = (b: ProjectAppsBundle) => !!b.access || b.apps.length > 0;

async function send(bundle: ProjectAppsBundle): Promise<void> {
  const project = await loadProject(bundle.projectId);
  if (!project) return;
  if (isPrivateProject(project)) {
    const roomId = roomFor(project.id);
    getPrivateRoomTransport()?.broadcast(roomId, { roomId, type: 'project-apps', bundle } satisfies PrivateAppsSignal);
  } else {
    mesh?.broadcast(CHANNEL, bundle);
  }
}

/** Ask for these projects' records: one peer, or everyone connected. */
function ask(projects: Project[], peerId?: string): void {
  const open = projects.filter((p) => !isPrivateProject(p)).slice(0, MAX_ASKED_PROJECTS).map((p) => p.id);
  if (open.length > 0) {
    if (peerId) void mesh?.send(REQUEST_CHANNEL, peerId, { projectIds: open });
    else mesh?.broadcast(REQUEST_CHANNEL, { projectIds: open });
  }
  for (const project of projects.filter(isPrivateProject)) {
    const roomId = roomFor(project.id);
    const signal: PrivateAppsSignal = { roomId, type: 'project-apps', request: true };
    if (peerId) getPrivateRoomTransport()?.sendTo(roomId, peerId, signal);
    else getPrivateRoomTransport()?.broadcast(roomId, signal);
  }
}

/** Keep a project's App Store fresh while it is on screen. Returns the stop. */
export function watchProjectApps(projectId: string): () => void {
  openStores.set(projectId, (openStores.get(projectId) ?? 0) + 1);
  const askNow = () => { void loadProject(projectId).then((p) => { if (p) ask([p]); }); };
  askNow();
  const timer = setInterval(askNow, OPEN_STORE_ASK_MS);
  return () => {
    clearInterval(timer);
    const left = (openStores.get(projectId) ?? 1) - 1;
    if (left > 0) openStores.set(projectId, left);
    else openStores.delete(projectId);
  };
}

let revoking = false;

/**
 * Someone who leaves a project by themselves cannot sign the owner's access
 * record, so the owner's device ends their permission once it sees them gone.
 */
export async function revokeDepartedEditors(): Promise<void> {
  const me = getCurrentUser()?.id;
  if (!me || revoking) return;
  revoking = true;
  try {
    for (const project of await getUserProjects()) {
      if (project.owner !== me) continue;
      for (const id of listAppEditors(project.id, me)) {
        if (!isProjectMember(project, id)) await setAppEditor(project, id, false);
      }
    }
  } catch (err) {
    console.warn('[projectApps] could not end a departed member\'s permission', err);
  } finally {
    revoking = false;
  }
}

/** Wire the store to a running mesh. Returns the peer check, run on a timer. */
export function attachProjectAppsMesh(next: AppsMesh): () => Promise<void> {
  mesh = next;
  attachProjectAppsGossip((bundle) => { void send(bundle); });

  mesh.onMessage(CHANNEL, (_peerId, payload) => { void take(payload, false); });
  mesh.onMessage(REQUEST_CHANNEL, (peerId, payload) => {
    const ids = (payload as { projectIds?: unknown } | undefined)?.projectIds;
    if (!Array.isArray(ids)) return;
    void (async () => {
      for (const id of new Set(ids.slice(0, MAX_ASKED_PROJECTS))) {
        const project = await loadProject(id);
        if (!project || isPrivateProject(project)) continue;
        const bundle = projectAppsBundle(project.id);
        if (hasRecords(bundle)) await next.send(CHANNEL, peerId, bundle);
      }
    })();
  });

  setPrivateProjectAppsHandler((peerId, payload) => {
    const signal = payload as PrivateAppsSignal;
    const projectId = projectIdForRoom(signal.roomId);
    if (!projectId) return;
    if (signal.request) {
      const bundle = projectAppsBundle(projectId);
      if (hasRecords(bundle)) {
        getPrivateRoomTransport()?.sendTo(signal.roomId, peerId, { roomId: signal.roomId, type: 'project-apps', bundle } satisfies PrivateAppsSignal);
      }
    } else if (signal.bundle?.projectId === projectId) {
      void take(signal.bundle, true);
    }
  });

  // Asked on the second sighting, so a member has had time to prove who they are.
  const seen = new Map<string, 'new' | 'asked'>();
  return async () => {
    const live = new Set(next.getConnectedPeerIds());
    for (const id of [...seen.keys()]) if (!live.has(id)) seen.delete(id);
    const due: string[] = [];
    for (const id of live) {
      if (seen.get(id) === 'new') due.push(id);
      seen.set(id, seen.has(id) ? 'asked' : 'new');
    }
    if (due.length === 0) return;
    void revokeDepartedEditors();
    const mine = await getUserProjects().catch(() => [] as Project[]);
    for (const id of due) ask(mine, id);
  };
}

let booted = false;

export function bootProjectAppsBridge(): void {
  if (booted) return;
  booted = true;
  void (async () => {
    try {
      const { getSwarmMeshStandalone } = await import('@/lib/p2p/swarmMesh.standalone');
      const poll = attachProjectAppsMesh(getSwarmMeshStandalone() as unknown as AppsMesh);
      void poll();
      void revokeDepartedEditors();
      window.addEventListener('p2p-projects-updated', () => { void revokeDepartedEditors(); });
      setInterval(() => { void poll(); }, PEER_POLL_MS);
    } catch (err) {
      booted = false;
      console.warn('[projectApps] mesh unavailable', err);
    }
  })();
}
