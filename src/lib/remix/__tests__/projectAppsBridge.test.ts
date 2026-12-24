/** A private project's apps never touch the open mesh. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/types';

const h = vi.hoisted(() => ({
  projects: new Map<string, unknown>(), self: 'me',
  accept: vi.fn(async () => true), setEditor: vi.fn(async () => ({ ok: true })), gossip: null as null | ((b: unknown) => void),
}));
vi.mock('@/lib/projects', () => ({
  getProject: async (id: string) => h.projects.get(id) ?? null,
  getUserProjects: async () => [...h.projects.values()],
  isPrivateProject: (p: Project) => p.settings?.visibility === 'private',
  isProjectMember: (p: Project, id: string) => p.owner === id || p.members.includes(id),
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: h.self }) }));
vi.mock('../projectAppsStore', () => ({
  acceptProjectApps: h.accept,
  listAppEditors: () => ['still-here', 'gone'],
  setAppEditor: h.setEditor,
  attachProjectAppsGossip: (fn: (b: unknown) => void) => { h.gossip = fn; },
  projectAppsBundle: (projectId: string) => ({ projectId, apps: [{ name: 'x' }] }),
}));

import { attachProjectAppsMesh, revokeDepartedEditors, watchProjectApps } from '../projectAppsBridge';
import { deliverPrivateRoomSignal, setPrivateRoomTransport } from '@/lib/p2p/privateProjectRooms';

const project = (id: string, visibility: string, members = ['me', 'owner']) =>
  ({ id, owner: 'owner', members, settings: { visibility } }) as unknown as Project;
const flush = () => new Promise((r) => setTimeout(r, 20));
const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
const mesh = {
  broadcast: vi.fn(), send: vi.fn(async () => true), getConnectedPeerIds: () => ['peer-a'],
  onMessage: (c: string, fn: (peerId: string, payload: unknown) => void) => { handlers.set(c, fn); return () => {}; },
};
const gate = { broadcast: vi.fn(), sendTo: vi.fn(() => true) };
let poll: () => Promise<void>;

beforeEach(() => {
  vi.clearAllMocks();
  h.projects.clear();
  for (const p of [project('pub', 'public'), project('priv', 'private'), project('other', 'public', ['owner'])]) h.projects.set(p.id, p);
  setPrivateRoomTransport(gate);
  poll = attachProjectAppsMesh(mesh);
});

describe('projectAppsBridge', () => {
  it('sends public apps to the mesh and private ones only through the members gate', async () => {
    h.gossip!({ projectId: 'pub', apps: [] });
    h.gossip!({ projectId: 'priv', apps: [] });
    await vi.waitFor(() => expect(gate.broadcast).toHaveBeenCalled());
    expect(mesh.broadcast.mock.calls.map(([, b]) => (b as { projectId: string }).projectId)).toEqual(['pub']);
    expect(gate.broadcast).toHaveBeenCalledWith('brain-project-priv', expect.objectContaining({ type: 'project-apps' }));
  });

  it('does not answer or accept a private project on the open mesh', async () => {
    handlers.get('project:apps:request')!('peer-a', { projectIds: ['pub', 'priv'] });
    handlers.get('project:apps')!('peer-a', { projectId: 'priv', apps: [] });
    await vi.waitFor(() => expect(mesh.send).toHaveBeenCalled());
    await flush();
    expect(mesh.send.mock.calls.map((c) => ((c as unknown[])[2] as { projectId: string }).projectId)).toEqual(['pub']);
    expect(h.accept).not.toHaveBeenCalled();
    deliverPrivateRoomSignal('peer-a', { roomId: 'brain-project-priv', type: 'project-apps', bundle: { projectId: 'priv', apps: [] } });
    await vi.waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
  });

  it("keeps a project it is not on only while that App Store is open", async () => {
    const bundle = { projectId: 'other', apps: [] };
    handlers.get('project:apps')!('peer-a', bundle);
    await flush();
    expect(h.accept).not.toHaveBeenCalled();
    const stop = watchProjectApps('other');
    handlers.get('project:apps')!('peer-a', bundle);
    await vi.waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    stop();
    expect(mesh.broadcast).toHaveBeenCalledWith('project:apps:request', { projectIds: ['other'] });
  });

  it("ends the permission of someone who left, on the owner's device only", async () => {
    h.projects.clear();
    h.projects.set('pub', project('pub', 'public', ['owner', 'still-here']));
    await revokeDepartedEditors();
    expect(h.setEditor).not.toHaveBeenCalled();
    h.self = 'owner';
    await revokeDepartedEditors();
    h.self = 'me';
    expect(h.setEditor.mock.calls.map((c) => (c as unknown[]).slice(1))).toEqual([['gone', false]]);
  });

  it('asks a new peer once, private projects through the gate', async () => {
    h.projects.delete('other');
    await poll(); await poll(); await poll();
    expect(mesh.send).toHaveBeenCalledTimes(1);
    expect(mesh.send).toHaveBeenCalledWith('project:apps:request', 'peer-a', { projectIds: ['pub'] });
    expect(gate.sendTo).toHaveBeenCalledTimes(1);
  });
});
