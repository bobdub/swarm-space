/**
 * Synchronous view of this device's private projects, for code that has to
 * decide on the spot whether a room is private (the signaling bridge's
 * send/receive path). A private project's chat and call room
 * (`brain-project-<id>`) never travels the public mesh or the Gun room
 * graph: its signals go only to the project's proven members through
 * `PrivateRoomGate`.
 *
 * Fed by `projects.ts` writes, the mesh's project sync and the chat's
 * project list, so it tracks the local `projects` store.
 */
const PROJECT_ROOM_PREFIX = 'brain-project-';

interface PrivateRoomInfo {
  owner: string;
  members: string[];
}

const rooms = new Map<string, PrivateRoomInfo>();

interface ProjectLike {
  id?: unknown;
  owner?: unknown;
  members?: unknown;
  settings?: unknown;
}

export function projectIdForRoom(roomId: string): string | null {
  return roomId.startsWith(PROJECT_ROOM_PREFIX) ? roomId.slice(PROJECT_ROOM_PREFIX.length) : null;
}

/** Record (or clear) one project. Public projects are removed from the view. */
export function notePrivateProjectRoom(project: ProjectLike | null | undefined): void {
  if (!project || typeof project.id !== 'string') return;
  const visibility = (project.settings as { visibility?: string } | undefined)?.visibility ?? 'public';
  if (visibility !== 'private') {
    rooms.delete(project.id);
    return;
  }
  rooms.set(project.id, {
    owner: typeof project.owner === 'string' ? project.owner : '',
    members: Array.isArray(project.members) ? (project.members as unknown[]).filter((m): m is string => typeof m === 'string') : [],
  });
}

export function forgetPrivateProjectRoom(projectId: string): void {
  rooms.delete(projectId);
}

/** Replace the view with the full local project list. */
export function syncPrivateProjectRooms(projects: ProjectLike[]): void {
  rooms.clear();
  for (const project of projects) notePrivateProjectRoom(project);
}

export function isPrivateProjectRoom(roomId: string): boolean {
  const projectId = projectIdForRoom(roomId);
  return projectId !== null && rooms.has(projectId);
}

/** True when `userId` is the owner or an invited guest of the room's project. */
export function isPrivateRoomMember(roomId: string, userId: string | undefined): boolean {
  const projectId = projectIdForRoom(roomId);
  const info = projectId ? rooms.get(projectId) : undefined;
  return !!info && !!userId && (info.owner === userId || info.members.includes(userId));
}

// ── Gate between the signaling bridge and the mesh ──────────────────

export interface PrivateRoomTransport {
  /** Send a signal envelope to every proven member of the room's project. */
  broadcast(roomId: string, payload: unknown): void;
  /** Send to one peer, only if they proved membership. False when refused. */
  sendTo(roomId: string, peerId: string, payload: unknown): boolean;
}

let transport: PrivateRoomTransport | null = null;
let incoming: ((fromPeerId: string, payload: unknown) => void) | null = null;

/** The mesh registers how private-room signals reach members. */
export function setPrivateRoomTransport(next: PrivateRoomTransport | null): void {
  transport = next;
}

export function getPrivateRoomTransport(): PrivateRoomTransport | null {
  return transport;
}

/** The signaling bridge registers where verified private-room signals go. */
export function setPrivateRoomIncomingHandler(handler: ((fromPeerId: string, payload: unknown) => void) | null): void {
  incoming = handler;
}

let appsHandler: ((fromPeerId: string, payload: unknown) => void) | null = null;

/** The App Store registers where a private project's app records go. */
export function setPrivateProjectAppsHandler(handler: ((fromPeerId: string, payload: unknown) => void) | null): void {
  appsHandler = handler;
}

export function deliverPrivateRoomSignal(fromPeerId: string, payload: unknown): void {
  if ((payload as { type?: unknown } | null)?.type === 'project-apps') {
    appsHandler?.(fromPeerId, payload);
    return;
  }
  incoming?.(fromPeerId, payload);
}

/** Test hook. */
export function _resetPrivateProjectRoomsForTests(): void {
  rooms.clear();
  transport = null;
  incoming = null;
  appsHandler = null;
}
