import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { RECORD_KINDS } from '@/lib/account/recordKinds';
import { listShares } from '@/lib/hotbox/hotboxStore';
import * as hotbox from '@/lib/hotbox/hotboxStore';
import type { HotBoxMesh } from '@/lib/hotbox/hotboxWire';
import { listUserAchievementProgress } from '@/lib/achievementsStore';
import { closeSiteDrafts, getDraft, saveDraft } from '@/lib/sites/siteDrafts';
import { authorStanding } from '@/lib/p2p/authorProof';
import { get, getAll, put } from '@/lib/store';
import type { Comment, Post } from '@/types';
import { chatNameOf } from '../agentActions';
import { AgentClient, type AgentResult } from '../agentClient';
import { attachAgentHost } from '../agentHost';
import { agentInstructions, agentUrl, parseAgentInvite } from '../agentInvite';
import {
  agentsOf, approveAsk, ASK_MS, closeAgents, createAgent, declineAsk, endPair, listAgents, removeAgent, type AgentSlot,
} from '../agentStore';
import { agentTagIn, caretakerOf, readAgentTag } from '../agentVouch';

const session = vi.hoisted(() => ({
  user: null as { id: string; username: string; publicKey: string; keys: CryptoKeyPair } | null, unlocked: true, cell: null as string | null,
}));
const mesh = vi.hoisted(() => ({
  getPhase: () => 'online', broadcastNewPost: vi.fn(), broadcastComment: vi.fn(), broadcastMentionAlert: vi.fn(),
}));
const chat = vi.hoisted(() => ({ sendRoomChatMessage: vi.fn(), lines: [] as object[], stopAsking: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => session.user }));
vi.mock('@/lib/p2p/swarmMesh.standalone', () => ({ getSwarmMeshStandalone: () => mesh }));
vi.mock('@/lib/p2p/userCell', async (original) => ({
  ...(await original<typeof import('@/lib/p2p/userCell')>()), privateCellScope: () => session.cell,
}));
vi.mock('@/lib/streaming/webrtcSignalingBridge.standalone', async (original) => ({
  ...(await original<typeof import('@/lib/streaming/webrtcSignalingBridge.standalone')>()),
  sendRoomChatMessage: chat.sendRoomChatMessage,
  getRoomChatMessages: () => chat.lines,
  onRoomChatHistory: (fn: (room: string) => void) => { setTimeout(() => fn('brain-universe-shared')); return () => undefined; },
  requestRoomChatHistory: () => chat.stopAsking,
}));
vi.mock('@/lib/p2p/identityProof', async (original) => ({
  ...(await original<typeof import('@/lib/p2p/identityProof')>()),
  proveAs: async (userId: string, text: string, signedAt: string) => {
    if (!session.unlocked || session.user?.id !== userId) return null;
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.user.keys.privateKey, new TextEncoder().encode(`${text}\n${signedAt}`));
    return { publicKey: session.user.publicKey, signedAt, signature: arrayBufferToBase64(signature) };
  },
}));

const HOST = 'peer-caretaker';
/** Browsers linked to the caretaker's; a message arrives a turn later, as JSON. */
class Net {
  private inboxes = new Map<string, Map<string, (from: string, payload: unknown) => void>>();
  private watchers = new Set<() => void>();
  private links = new Set<string>();
  seen: string[] = [];
  link(peer: string) { this.links.add(peer); this.watchers.forEach((fn) => fn()); }
  cut(peer: string) { this.links.delete(peer); this.watchers.forEach((fn) => fn()); }
  mesh(me: string): HotBoxMesh {
    const inbox = new Map<string, (from: string, payload: unknown) => void>();
    this.inboxes.set(me, inbox);
    const peers = () => (me === HOST ? [...this.links] : this.links.has(me) ? [HOST] : []);
    return {
      send: async (channel, to, payload) => {
        if (!peers().includes(to)) return false;
        const wire = JSON.stringify(payload);
        this.seen.push(wire);
        setTimeout(() => this.inboxes.get(to)?.get(channel)?.(me, JSON.parse(wire)));
        return true;
      },
      onMessage: (channel, fn) => { inbox.set(channel, fn); return () => { inbox.delete(channel); }; },
      getPeerIds: peers,
      onPeersChange: (fn) => { this.watchers.add(fn); fn(); return () => { this.watchers.delete(fn); }; },
    };
  }
}

let net: Net;
let stops: Array<() => void>;

async function account(username: string) {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', keys.publicKey));
  return { id: await computeUserId(publicKey), username, publicKey, keys };
}

async function arrives(slot: AgentSlot, over: Partial<{ peer: string; secret: string }> = {}): Promise<AgentClient> {
  const peer = over.peer ?? `peer-${slot.nodeId}`;
  const made = new AgentClient({ hostPeerId: HOST, botId: slot.id, nodeId: slot.nodeId, secret: over.secret ?? slot.secret }, net.mesh(peer));
  await made.start();
  net.link(peer);
  stops.push(() => made.stop());
  return made;
}
const reaches = (made: AgentClient, status: string) => vi.waitFor(() => expect(made.status).toBe(status), { interval: 5 });
const held = async (id: string) => (await listAgents()).find((agent) => agent.id === id)!;

async function letIn(made: AgentClient, id: string): Promise<void> {
  await reaches(made, 'waiting');
  await approveAsk(id, (await held(id)).ask!.key);
  await reaches(made, 'confirm');
  expect(await made.confirm((await held(id)).ask!.code!)).toEqual({ ok: true });
  await reaches(made, 'paired');
}
async function paired() {
  const slot = await createAgent('Claude');
  const made = await arrives(slot);
  await letIn(made, slot.id);
  return { slot, made };
}
const failure = (reason: string) => expect.objectContaining({ ok: false, reason }) as AgentResult;
const aPost = (id: string, over: Partial<Post> = {}): Post =>
  ({ id, author: 'feedfacefeedface', authorName: 'Ann', type: 'text', content: `words of ${id}`, createdAt: '2026-12-01T10:00:00.000Z', ...over });

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  chat.lines = [];
  session.user = await account('bob');
  session.unlocked = true;
  session.cell = null;
  net = new Net();
  stops = [attachAgentHost(net.mesh(HOST))];
});
afterEach(() => {
  vi.useRealTimers();
  stops.forEach((stop) => stop());
  closeAgents();
  closeSiteDrafts();
});

it('keeps one identity and one peer ID for a bot, encrypted, and its link is the same every time', async () => {
  const slot = await createAgent('  My bot  ');
  expect(await agentsOf(session.user!.id)).toEqual([slot]);
  expect(slot.id).toBe(await computeUserId(slot.publicKey));
  const link = new URL(agentUrl('https://swarm.example', { hostPeerId: 'peer-1', botId: slot.id, nodeId: slot.nodeId, secret: slot.secret }));
  expect(parseAgentInvite(link.pathname, link.hash)).toEqual({ hostPeerId: 'peer-1', botId: slot.id, nodeId: slot.nodeId, secret: slot.secret });
  // Nothing the server that hosts the app gets to see.
  expect(link.pathname + link.search).toBe('/agent/peer-1');
  expect(agentInstructions(link.href, slot.name)).not.toContain(slot.privateKey);

  const db = await new Promise<IDBDatabase>((resolve) => { const open = indexedDB.open('swarm-agents'); open.onsuccess = () => resolve(open.result); });
  const rows = await new Promise<{ data: ArrayBuffer }[]>((resolve) => { const all = db.transaction('slots').objectStore('slots').getAll(); all.onsuccess = () => resolve(all.result); });
  db.close();
  expect(rows.length).toBeGreaterThan(0);
  for (const { data } of rows) expect(new TextDecoder().decode(data)).not.toContain(slot.name);
  await expect(createAgent('my BOT')).rejects.toThrow('already have');
  session.unlocked = false;
  await expect(createAgent('Second')).rejects.toThrow('Unlock your wallet');
});

it('lets a session act only after the approval and its one-time code', async () => {
  const slot = await createAgent('Claude');
  const made = await arrives(slot);
  await reaches(made, 'waiting');
  expect(await made.call({ op: 'post', text: 'early' })).toEqual(failure('not-paired'));
  expect(await made.confirm('000000')).toEqual(failure('not-paired'));

  const { ask } = await held(slot.id);
  await approveAsk(slot.id, ask!.key);
  await reaches(made, 'confirm');
  expect(await made.call({ op: 'feed' })).toEqual(failure('not-paired'));
  const code = (await held(slot.id)).ask!.code!;
  expect(code).toMatch(/^\d{6}$/);
  const wrong = code === '111111' ? '222222' : '111111';
  expect(await made.confirm(wrong)).toEqual(failure('wrong-code'));
  expect(await made.confirm(code)).toEqual({ ok: true });
  await reaches(made, 'paired');
  expect((await held(slot.id)).ask).toBeUndefined();
  expect(await made.call({ op: 'feed' })).toMatchObject({ ok: true });
  // Neither the link's secret nor the bot's signing key ever crosses.
  expect(net.seen.join()).not.toContain(slot.secret);
  expect(net.seen.join()).not.toContain(slot.privateKey);
});

it('says hello once when its caretaker is there already, so no call is lost to a second session', async () => {
  const slot = await createAgent('Claude');
  net.link(`peer-${slot.nodeId}`);
  const made = await arrives(slot);
  await letIn(made, slot.id);
  expect(net.seen.filter((wire) => wire.includes('"t\\":\\"hello') || wire.includes('"t":"hello'))).toHaveLength(1);
});

it('ends a session after five wrong codes', async () => {
  const slot = await createAgent('Claude');
  const made = await arrives(slot);
  await reaches(made, 'waiting');
  await approveAsk(slot.id, (await held(slot.id)).ask!.key);
  await reaches(made, 'confirm');
  const wrong = (await held(slot.id)).ask!.code === '111111' ? '222222' : '111111';
  for (let i = 0; i < 4; i++) expect(await made.confirm(wrong)).toEqual(failure('wrong-code'));
  expect(await made.confirm(wrong)).toMatchObject({ ok: false });
  await reaches(made, 'locked');
  expect((await held(slot.id)).ask).toBeUndefined();
});

it('answers nobody without the link, from another peer ID, or for a removed bot', async () => {
  const slot = await createAgent('Claude');
  const guesser = await arrives(slot, { secret: 'ab'.repeat(32) });
  await reaches(guesser, 'unknown');
  // It has the peer ID the real bot arrives with below: left running, it greets again
  // when that one links up, and the refusal lands on the real bot's session.
  guesser.stop();
  await reaches(await arrives(slot, { peer: 'peer-stranger' }), 'unknown');
  expect((await held(slot.id)).ask).toBeUndefined();
  const made = await arrives(slot);
  await letIn(made, slot.id);
  await removeAgent(slot.id);
  await reaches(made, 'revoked');
  await reaches(await arrives(slot), 'unknown');
});

it('drops a session that waited 20 minutes by this device\'s clock, and says so when it is declined', async () => {
  const slot = await createAgent('Claude');
  const declined = await arrives(slot);
  await reaches(declined, 'waiting');
  await declineAsk(slot.id, (await held(slot.id)).ask!.key);
  await reaches(declined, 'declined');
  declined.stop();

  const made = await arrives(slot);
  await reaches(made, 'waiting');
  const { ask } = await held(slot.id);
  await approveAsk(slot.id, ask!.key);
  await reaches(made, 'confirm');
  const code = (await held(slot.id)).ask!.code!;
  vi.spyOn(Date, 'now').mockReturnValue(ask!.at + ASK_MS);
  expect((await held(slot.id)).ask).toBeUndefined();
  expect(await made.confirm(code)).toMatchObject({ ok: false });
  await reaches(made, 'expired');
  vi.mocked(Date.now).mockRestore();
});

it('stays paired through lost connections until Revoke, and a new session needs a new approval', async () => {
  const { slot, made } = await paired();
  net.cut(`peer-${slot.nodeId}`);
  await reaches(made, 'connecting');
  net.link(`peer-${slot.nodeId}`);
  await reaches(made, 'paired');
  // The caretaker's page reloaded.
  stops.shift()!();
  stops.unshift(attachAgentHost(net.mesh(HOST)));
  expect(await made.call({ op: 'rooms' })).toMatchObject({ ok: false });
  await vi.waitFor(async () => expect(await made.call({ op: 'rooms' })).toMatchObject({ ok: true }), { interval: 5 });

  await endPair(slot.id);
  await reaches(made, 'revoked');
  expect(await made.call({ op: 'post', text: 'late' })).toEqual(failure('revoked'));
  made.stop();
  const again = await arrives(slot);
  await letIn(again, slot.id);
});

it('posts and comments as itself, vouched for by its caretaker, whom nothing is signed or counted as', async () => {
  const { slot, made } = await paired();
  await put('posts', aPost('p1'));
  const sent = await made.call({ op: 'post', text: 'Hello network' });
  expect(sent).toMatchObject({ ok: true });
  const stored = await get<Post>('posts', (sent as { id: string }).id);
  expect(stored).toMatchObject({ author: slot.id, authorName: 'Claude', _origin: 'synced', content: 'Hello network' });
  expect(stored!.authorPeerId).toBeUndefined();
  const [wire] = mesh.broadcastNewPost.mock.calls[0] as [Post];
  expect(await authorStanding('post', wire as never)).toBe('proven');
  expect(await readAgentTag(slot.id, agentTagIn(wire.tags))).toEqual({ id: session.user!.id, name: 'bob' });
  // The word holds for this bot only.
  expect(await readAgentTag('feedfacefeedface', agentTagIn(wire.tags))).toBeNull();
  expect(await readAgentTag(slot.id, agentTagIn(wire.tags)!.replace('bob', 'eve'))).toBeNull();
  expect(wire.authorBadgeSnapshots?.map((badge) => badge.id)).toEqual(['achv-agent']);

  expect(await made.call({ op: 'comment', id: 'p1', text: 'Nice one' })).toMatchObject({ ok: true });
  const [comment] = mesh.broadcastComment.mock.calls[0] as [Comment];
  expect(comment).toMatchObject({ postId: 'p1', author: slot.id, text: 'Nice one' });
  expect(await authorStanding('comment', comment as never)).toBe('proven');
  expect(await readAgentTag(slot.id, comment.agent)).toMatchObject({ name: 'bob' });
  expect(await caretakerOf(slot.id)).toMatchObject({ id: session.user!.id });
  expect(await caretakerOf('feedfacefeedface')).toBeNull();
  expect(await made.call({ op: 'thread', id: 'p1' })).toMatchObject({ ok: true, comments: [{ text: 'Nice one', caretaker: { name: 'bob' } }] });
  expect((await listUserAchievementProgress(slot.id)).filter((badge) => badge.unlocked)).toHaveLength(1);
  expect((await getAll<{ userId?: string }>('creditTransactions').catch(() => []))).toEqual([]);

  session.cell = 'cell';
  expect(await made.call({ op: 'post', text: 'x' })).toEqual(failure('blocked'));
});

it('shows the bot only what any peer may see', async () => {
  const { made } = await paired();
  await put('posts', aPost('open'));
  await put('posts', aPost('private', { _privateProject: 'proj' }));
  await put('posts', aPost('celled', { _cellScope: 'cell' }));
  await put('posts', aPost('local', { _localOnly: true }));
  await put('posts', aPost('walled', { walled: true, unlockedBy: [session.user!.id], content: 'paid words' }));
  await put('posts', aPost('stream', { type: 'stream', stream: { roomId: 'r1', visibility: 'followers', title: 'x' } as never }));
  await put('posts', aPost('meeting', { type: 'stream', stream: { roomId: 'r2', visibility: 'public', title: 'Show', broadcastState: 'broadcast' } as never }));
  const feed = await made.call({ op: 'feed', limit: 100 }) as unknown as { posts: { id: string; content: string }[] };
  const ids = feed.posts.map(({ id }) => id);
  expect(ids).toEqual(expect.arrayContaining(['open', 'walled', 'meeting']));
  for (const id of ['private', 'celled', 'local', 'stream']) {
    expect(ids).not.toContain(id);
    expect(await made.call({ op: 'thread', id })).toEqual(failure('not-found'));
    expect(await made.call({ op: 'comment', id, text: 'hi' })).toEqual(failure('not-found'));
  }
  expect(JSON.stringify([feed, await made.call({ op: 'search', query: 'paid words' })])).not.toContain('"paid words"');
  expect(await made.call({ op: 'rooms' })).toMatchObject({ rooms: [{ id: 'brain' }, { id: 'r2', title: 'Show' }] });
  expect(await made.call({ op: 'chat', room: 'r1' })).toEqual(failure('not-found'));
});

it('chats under a name that says whose bot it is', async () => {
  const { slot, made } = await paired();
  chat.lines = [{ id: 'l1', senderUserId: 'u', senderUsername: 'Ann', text: 'abc\u0001hi all', ts: 0 }];
  expect(await made.call({ op: 'chat', room: 'brain' })).toMatchObject({ ok: true, messages: [{ authorName: 'Ann', text: 'hi all' }] });
  // Peers who connect later are still asked for what they hold.
  expect(chat.stopAsking).not.toHaveBeenCalled();
  expect(await made.call({ op: 'say', room: 'brain', text: 'Hi Ann' })).toEqual({ ok: true });
  expect(chat.sendRoomChatMessage).toHaveBeenCalledWith('brain-universe-shared', expect.stringMatching(/Hi Ann$/), slot.id, 'Claude · Agent via @bob');
  expect(chatNameOf('n'.repeat(40), { id: 'x', name: 'c'.repeat(60) })).toHaveLength(80);
});

it('keeps everything that needs a wallet closed, and slows a bot that writes too much', async () => {
  const { made } = await paired();
  for (const op of ['wallet', 'mine', 'transfer', 'buyLand', 'constructor', 'sign']) expect(await made.call({ op })).toEqual(failure('blocked'));
  for (let i = 0; i < 20; i++) expect(await made.call({ op: 'say', room: 'brain', text: `${i}` })).toEqual({ ok: true });
  expect(await made.call({ op: 'say', room: 'brain', text: 'more' })).toEqual(failure('too-fast'));
});

it('edits a page its caretaker lends it over the link, and loses it with the pair', async () => {
  const PAGE = '11111111-1111-4111-8111-111111111111';
  const { slot, made } = await paired();
  const me = session.user!.id;
  await saveDraft(me, { id: PAGE, name: 'garden', content: { title: 'Garden', html: '<p>mine</p>', css: '', js: '' }, updatedAt: 1, changed: false });
  const next = made.nextPage();
  const { pair } = await held(slot.id);
  const lent = await hotbox.lendToAgent(PAGE, 60_000, { bot: slot.id, name: slot.name, key: pair!.key, ask: 'Larger heading' });
  expect(await next).toMatchObject({ ok: true, page: { id: lent.id, title: 'Garden', ask: 'Larger heading' } });
  expect(await made.writePage(lent.id, { html: '<h1>x</h1>' })).toEqual(failure('changed'));
  expect(await made.readPage(lent.id)).toMatchObject({ ok: true, page: { html: '<p>mine</p>' } });
  expect(await made.writePage(lent.id, { html: '<h1>big</h1>' }, 'Bigger')).toMatchObject({ ok: true });
  expect((await getDraft(me, PAGE))?.content.html).toBe('<h1>big</h1>');
  expect(await made.readPage('nope')).toEqual(failure('gone'));

  // What the caretaker asked for is the first task, and more can follow at any time.
  const first = await made.nextTask();
  expect(first).toMatchObject({ ok: true, page: { id: lent.id, title: 'Garden' }, task: { text: 'Larger heading', done: false } });
  const waiting = made.nextTask();
  await hotbox.addTask(lent.id, 'Add a gallery');
  const second = await waiting as { task: { id: string } };
  expect(second).toMatchObject({ ok: true, page: { id: lent.id }, task: { text: 'Add a gallery' } });
  expect(await made.doneTask(lent.id, second.task.id, 'Gallery is in')).toMatchObject({ ok: true });
  expect(await made.doneTask(lent.id, 'nope')).toEqual(failure('invalid'));
  expect(await made.doneTask('nope', second.task.id)).toEqual(failure('gone'));
  expect((await listShares())[0].tasks).toMatchObject([{ text: 'Larger heading' }, { text: 'Add a gallery', doneNote: 'Gallery is in' }]);
  expect(await made.call({ op: 'pages' })).toMatchObject({ pages: [{ tasks: [{ done: false }, { done: true }] }] });
  await endPair(slot.id);
  expect(await listShares()).toEqual([]);
});

it('goes with the account to its other devices, and a cleared database deletes no bot there', async () => {
  const kind = RECORD_KINDS.find(({ name }) => name === 'agents')!;
  const me = session.user!.id;
  expect(await kind.read(me)).toBeNull();
  expect(await kind.read(me)).toEqual(new Map());
  const slot = await createAgent('Claude');
  const record = (await kind.read(me))!.get(slot.id);
  expect(kind.valid(me, slot.id, JSON.parse(JSON.stringify(record)))).toBe(true);
  expect(kind.valid(me, 'feedfacefeedface', record)).toBe(false);
  await kind.write(me, slot.id, null);
  expect(await agentsOf(me)).toEqual([]);
  await kind.write(me, slot.id, record);
  expect(await agentsOf(me)).toEqual([slot]);
  // Somebody else's id with this key is not taken.
  await kind.write(me, 'feedfacefeedface', { ...slot, id: 'feedfacefeedface' });
  expect(await agentsOf(me)).toEqual([slot]);
});
