/**
 * creationSync — carries Lab creations (minted pieces, pictures, forged
 * tools and rods) between peers over the mesh.
 *
 * A creation is sent to everyone connected when it is made. A peer who
 * connects later asks for the ones it lacks by listing the ids it holds, and
 * gets them from any peer that has them, not only from the maker: received
 * creations are stored and passed on. Main Brain creations go to everyone;
 * a project's go only between peers who are both on that project, the asker
 * having proved who they are on this connection.
 *
 * Records come from peers, so each is rebuilt field by field before it is
 * stored or sent on (`readPeerMint`, `readPeerTool`).
 */
import { getCurrentUser } from '@/lib/auth';
import { getProject, isProjectMember } from '@/lib/projects';
import type { Prefab, PrefabConstituent, PrefabSectionId } from '@/lib/brain/prefabHouseCatalog';
import { PREFAB_SECTIONS } from '@/lib/brain/prefabHouseCatalog';
import type { Tool, ToolActionKind, ToolPart } from '@/lib/brain/toolCatalog';
import { readRodMix } from '@/lib/brain/sea/rodCraft';
import { ELEMENT_COLORS } from '@/lib/virtualHub/compoundCatalog';
import { readPicture } from '@/lib/world/labPicture';
import {
  acceptPeerForgedTool,
  attachToolGossip,
  hydrateForgedTools,
  listForgedTools,
  type ForgedToolRecord,
} from '@/lib/brain/toolMintStore';
import {
  acceptPeerMint,
  attachMintedGossip,
  hydrateMintedPrefabs,
  listMintedPrefabs,
  type MintedRecord,
} from './mintedPrefabsStore';

export const MINT_CHANNEL = 'lab:mint';
export const TOOL_CHANNEL = 'tools:forged';
export const CREATIONS_REQUEST = 'lab:creations:sync-request';
export const CREATIONS_RESPONSE = 'lab:creations:sync-response';

/** A backfill message is closed once it holds about this many characters. */
const PAGE_CHARS = 64_000;
/** Most ids read from one request. */
const MAX_KNOWN_IDS = 10_000;

export type SharedMint = Omit<MintedRecord, '_origin'>;
export type SharedTool = Omit<ForgedToolRecord, '_origin'>;

export interface CreationMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  broadcast: (channel: string, payload: unknown) => void;
  getConnectedPeerIds: () => string[];
  /** The user id this peer proved on its current connection. */
  provenUserId: (peerId: string) => string | undefined;
}

// ── Reading records from peers ───────────────────────────────────────────

const HEX = /^#[0-9a-f]{6}$/i;
const SECTIONS = new Set<string>(PREFAB_SECTIONS.map((s) => s.id).filter((id) => id !== 'buildings'));
const ACTIONS = new Set<ToolActionKind>(['whittle', 'chop', 'dig', 'mine', 'gather', 'fish']);
const ROLES = new Set<ToolPart['role']>(['handle', 'head', 'binding']);

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const inRange = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isAtom = (v: { symbol?: unknown; count?: unknown } | null | undefined): boolean =>
  !!v && typeof v.symbol === 'string' && Object.prototype.hasOwnProperty.call(ELEMENT_COLORS, v.symbol) && inRange(v.count, 0, 100_000);

/** Who made it, when, and for which Brain; null when any of it is unsound. */
function readMeta(r: Partial<SharedMint>): Pick<SharedMint, 'actorId' | 'createdAt' | 'projectId'> | null {
  if (!isText(r.actorId, 200) || !inRange(r.createdAt, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (r.projectId !== undefined && !isText(r.projectId, 200)) return null;
  return { actorId: r.actorId, createdAt: r.createdAt, ...(r.projectId ? { projectId: r.projectId } : {}) };
}

export function readPeerMint(raw: unknown): SharedMint | null {
  const r = raw as Partial<SharedMint> | null | undefined;
  const p = r?.prefab as Partial<Prefab> | undefined;
  if (!r || !p || typeof p !== 'object') return null;
  const meta = readMeta(r);
  if (!meta || !isText(r.id, 300) || !r.id.startsWith('mint:') || p.id !== r.id) return null;
  if (!isText(p.label, 5000) || typeof p.formula !== 'string' || p.formula.length > 500) return null;
  if (!SECTIONS.has(p.sectionId as string) || !HEX.test(String(p.color))) return null;
  if (!Array.isArray(p.constituents) || !p.constituents.length || p.constituents.length > 40) return null;
  if (!p.constituents.every(isAtom)) return null;
  if (!inRange(p.width, 0.001, 20) || !inRange(p.depth, 0.001, 20) || !inRange(p.height, 0.001, 20)) return null;
  if (!inRange(p.density, 0, 100) || !inRange(p.mass, 0, 1e6) || !inRange(p.basin, 0, 5)) return null;
  if (!inRange(p.yawSnapStep, 0, 7) || !inRange(p.waterResistance, 0, 1) || !inRange(p.flammability, 0, 1)) return null;
  const picture = p.picture ? readPicture(p.picture) : null;
  if (p.picture && !picture) return null;
  return {
    ...meta,
    id: r.id,
    prefab: {
      id: r.id,
      label: p.label.slice(0, 200),
      sectionId: p.sectionId as PrefabSectionId,
      formula: p.formula,
      constituents: p.constituents.map(({ symbol, count }: PrefabConstituent) => ({ symbol, count })),
      density: p.density,
      width: p.width,
      depth: p.depth,
      height: p.height,
      yawSnapStep: p.yawSnapStep,
      color: p.color as string,
      mass: p.mass,
      basin: p.basin,
      waterResistance: p.waterResistance,
      flammability: p.flammability,
      shellTags: Array.isArray(p.shellTags) ? p.shellTags.filter((n) => inRange(n, 0, 10)).slice(0, 10) : [],
      ...(picture ? { picture } : {}),
    },
  };
}

export function readPeerTool(raw: unknown): SharedTool | null {
  const r = raw as Partial<SharedTool> | null | undefined;
  const t = r?.tool as Partial<Tool> | undefined;
  if (!r || !t || typeof t !== 'object') return null;
  const meta = readMeta(r);
  if (!meta || !isText(r.id, 300) || !r.id.startsWith('forge:') || t.id !== r.id) return null;
  if (!isText(t.label, 5000) || !ACTIONS.has(t.actionKind as ToolActionKind) || !HEX.test(String(t.color))) return null;
  if (!Array.isArray(t.parts) || !t.parts.length || t.parts.length > 6) return null;
  if (!t.parts.every((p) => isAtom(p) && ROLES.has(p.role))) return null;
  if (!inRange(t.width, 0.001, 5) || !inRange(t.depth, 0.001, 5) || !inRange(t.height, 0.001, 5)) return null;
  if (!inRange(t.headAspect, 0, 100) || !inRange(t.mass, 0, 1e6) || !inRange(t.basin, 0, 5)) return null;
  if (!inRange(t.baseSharpness, 0, 1) || !inRange(t.headDensity, 0, 1e6)) return null;
  const rod = t.actionKind === 'fish' ? readRodMix(t.rod) : null;
  return {
    ...meta,
    id: r.id,
    tool: {
      id: r.id,
      label: t.label.slice(0, 200),
      actionKind: t.actionKind as ToolActionKind,
      parts: t.parts.map(({ role, symbol, count }) => ({ role, symbol, count })),
      width: t.width,
      depth: t.depth,
      height: t.height,
      headAspect: t.headAspect,
      color: t.color as string,
      mass: t.mass,
      basin: t.basin,
      baseSharpness: t.baseSharpness,
      headDensity: t.headDensity,
      ...(rod ? { rod } : {}),
    },
  };
}

// ── Who may have which ───────────────────────────────────────────────────

/** Is this creation for a Brain that both this device's user and the peer are in? */
async function sharedWith(mesh: CreationMesh, peerId: string, projectId: string | undefined): Promise<boolean> {
  if (!projectId) return true;
  const peerUser = mesh.provenUserId(peerId);
  if (!peerUser) return false;
  try {
    const project = await getProject(projectId);
    const self = getCurrentUser();
    return Boolean(project && self && isProjectMember(project, self.id) && isProjectMember(project, peerUser));
  } catch {
    return false;
  }
}

/** `sharedWith` for many creations at once: each project is looked up once. */
function sharedWithPeer(mesh: CreationMesh, peerId: string): (projectId: string | undefined) => Promise<boolean> {
  const allowed = new Map<string, boolean>();
  return async (projectId) => {
    const key = projectId ?? '';
    if (!allowed.has(key)) allowed.set(key, await sharedWith(mesh, peerId, projectId));
    return allowed.get(key)!;
  };
}

async function sendNew(mesh: CreationMesh, channel: string, rec: SharedMint | SharedTool): Promise<void> {
  if (!rec.projectId) { mesh.broadcast(channel, rec); return; }
  for (const peerId of mesh.getConnectedPeerIds()) {
    if (await sharedWith(mesh, peerId, rec.projectId)) void mesh.send(channel, peerId, rec);
  }
}

// ── Wiring ───────────────────────────────────────────────────────────────

async function takeMint(mesh: CreationMesh, peerId: string, raw: unknown): Promise<void> {
  const rec = readPeerMint(raw);
  if (rec && await sharedWith(mesh, peerId, rec.projectId)) await acceptPeerMint(rec);
}

async function takeTool(mesh: CreationMesh, peerId: string, raw: unknown): Promise<void> {
  const rec = readPeerTool(raw);
  if (rec && await sharedWith(mesh, peerId, rec.projectId)) await acceptPeerForgedTool(rec);
}

const hydrateBoth = () => Promise.all([hydrateMintedPrefabs(), hydrateForgedTools()]);

async function answer(mesh: CreationMesh, peerId: string, payload: unknown): Promise<void> {
  const have = (payload as { have?: unknown } | null | undefined)?.have;
  const known = new Set<unknown>(Array.isArray(have) ? have.slice(0, MAX_KNOWN_IDS) : []);
  await hydrateBoth();
  const mayHave = sharedWithPeer(mesh, peerId);
  let page: { mints: SharedMint[]; tools: SharedTool[] } = { mints: [], tools: [] };
  let chars = 0;
  const flush = () => {
    if (chars === 0) return;
    void mesh.send(CREATIONS_RESPONSE, peerId, page);
    page = { mints: [], tools: [] };
    chars = 0;
  };
  const add = (put: () => void, rec: unknown) => {
    const size = JSON.stringify(rec).length;
    if (chars > 0 && chars + size > PAGE_CHARS) flush();
    put();
    chars += size;
  };
  for (const own of listMintedPrefabs()) {
    if (known.has(own.id) || !(await mayHave(own.projectId))) continue;
    const rec = readPeerMint(own);
    if (rec) add(() => page.mints.push(rec), rec);
  }
  for (const own of listForgedTools()) {
    if (known.has(own.id) || !(await mayHave(own.projectId))) continue;
    const rec = readPeerTool(own);
    if (rec) add(() => page.tools.push(rec), rec);
  }
  flush();
}

/** Wire the stores to the mesh. Returns how to ask one peer for what is missing here. */
export function wireCreationSync(mesh: CreationMesh): (peerId: string) => Promise<void> {
  const failed = (what: string) => (err: unknown) => console.warn(`[creationSync] ${what} failed`, err);

  attachMintedGossip(({ _origin: _o, ...rec }) => { void sendNew(mesh, MINT_CHANNEL, rec).catch(failed('send')); });
  attachToolGossip(({ _origin: _o, ...rec }) => { void sendNew(mesh, TOOL_CHANNEL, rec).catch(failed('send')); });

  mesh.onMessage(MINT_CHANNEL, (peerId, raw) => { void takeMint(mesh, peerId, raw).catch(failed('accept')); });
  mesh.onMessage(TOOL_CHANNEL, (peerId, raw) => { void takeTool(mesh, peerId, raw).catch(failed('accept')); });
  mesh.onMessage(CREATIONS_REQUEST, (peerId, payload) => { void answer(mesh, peerId, payload).catch(failed('answer')); });
  mesh.onMessage(CREATIONS_RESPONSE, (peerId, payload) => {
    const body = payload as { mints?: unknown; tools?: unknown } | null | undefined;
    void (async () => {
      for (const raw of Array.isArray(body?.mints) ? body.mints : []) await takeMint(mesh, peerId, raw);
      for (const raw of Array.isArray(body?.tools) ? body.tools : []) await takeTool(mesh, peerId, raw);
    })().catch(failed('merge'));
  });

  return async (peerId) => {
    await hydrateBoth();
    // An id spells out its creation's name, so a project's ids stay in the project too.
    const mayKnow = sharedWithPeer(mesh, peerId);
    const have: string[] = [];
    for (const r of [...listMintedPrefabs(), ...listForgedTools()]) if (await mayKnow(r.projectId)) have.push(r.id);
    await mesh.send(CREATIONS_REQUEST, peerId, { have });
  };
}
