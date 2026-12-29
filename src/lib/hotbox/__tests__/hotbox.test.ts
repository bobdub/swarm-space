import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { closeSiteDrafts, deleteDraft, getDraft, saveDraft, type SiteDraft } from '@/lib/sites/siteDrafts';
import { registerEditor } from '@/lib/sites/draftChanges';
import { HotBoxBot } from '../hotboxBot';
import { attachHotBoxHost, connectedShares } from '../hotboxHost';
import type { HotBoxInvite } from '../hotboxInvite';
import {
  addTask, approveRequest, createShare, endShare, listShares, listVersions, MAX_TASKS, removeTask, restoreVersion, VERSIONS_KEPT, type HotBoxShare,
} from '../hotboxStore';
import { HOTBOX_CHANNEL, makeBotKeys, post, proveLink, signCall, type HotBoxMesh } from '../hotboxWire';

const session = vi.hoisted(() => ({ user: null as { id: string; publicKey: string; keys: CryptoKeyPair } | null, unlocked: true }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => session.user }));
vi.mock('@/lib/p2p/identityProof', async (original) => ({
  ...(await original<typeof import('@/lib/p2p/identityProof')>()),
  proveAs: async (userId: string, text: string, signedAt: string) => {
    if (!session.unlocked || session.user?.id !== userId) return null;
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.user.keys.privateKey, new TextEncoder().encode(`${text}\n${signedAt}`));
    return { publicKey: session.user.publicKey, signedAt, signature: arrayBufferToBase64(signature) };
  },
}));

/** Browsers linked to the owner's; a message arrives a turn later, as JSON. */
class Net {
  private inboxes = new Map<string, Map<string, (from: string, payload: unknown) => void>>();
  private watchers = new Set<() => void>();
  private links = new Set<string>();
  seen: { from: string; payload: unknown }[] = [];
  link(peer: string) { this.links.add(peer); this.watchers.forEach((fn) => fn()); }
  cut(peer: string) { this.links.delete(peer); this.watchers.forEach((fn) => fn()); }
  mesh(me: string): HotBoxMesh {
    const inbox = new Map<string, (from: string, payload: unknown) => void>();
    this.inboxes.set(me, inbox);
    const peers = () => (me === 'peer-owner' ? [...this.links] : this.links.has(me) ? ['peer-owner'] : []);
    return {
      send: async (channel, to, payload) => {
        if (!peers().includes(to)) return false;
        const wire = JSON.stringify(payload);
        this.seen.push({ from: me, payload: JSON.parse(wire) });
        setTimeout(() => this.inboxes.get(to)?.get(channel)?.(me, JSON.parse(wire)));
        return true;
      },
      onMessage: (channel, fn) => { inbox.set(channel, fn); return () => { inbox.delete(channel); }; },
      getPeerIds: peers,
      onPeersChange: (fn) => { this.watchers.add(fn); fn(); return () => { this.watchers.delete(fn); }; },
    };
  }
}

const PAGE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const draft = (id: string, html = '<p>mine</p>'): SiteDraft => ({
  id, name: 'garden', content: { title: 'Garden', html, css: '', js: '' }, updatedAt: 1, changed: false,
});
const htmlOf = async (id: string) => (await getDraft(session.user!.id, id))?.content.html;

let net: Net;
let stops: Array<() => void>;

const inviteFor = (share: HotBoxShare, over: Partial<HotBoxInvite> = {}): HotBoxInvite => ({
  hostPeerId: 'peer-owner', ownerId: share.owner, shareId: share.id, pageId: share.draftId, expiresAt: share.expiresAt, secret: share.secret, ...over,
});

async function bot(invite: HotBoxInvite, peer = 'peer-bot'): Promise<HotBoxBot> {
  const made = new HotBoxBot(invite, net.mesh(peer));
  await made.start();
  net.link(peer);
  stops.push(() => made.stop());
  return made;
}
const reaches = (made: HotBoxBot, status: string) => vi.waitFor(() => expect(made.status).toBe(status), { interval: 5 });
const asked = () => vi.waitFor(async () => {
  const share = (await listShares()).find((s) => s.request);
  expect(share).toBeTruthy();
  return share!;
}, { interval: 5 });

/** A bot that asked and was approved. */
async function approved(duration = 60_000) {
  const share = await createShare(PAGE, duration);
  const made = await bot(inviteFor(share));
  const answer = made.request('Claude');
  const { request } = await asked();
  expect(await approveRequest(share.id, request!.bot)).toEqual({ ok: true });
  expect(await answer).toEqual({ ok: true });
  return { share, made };
}

beforeEach(async () => {
  localStorage.clear();
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', keys.publicKey));
  session.user = { id: await computeUserId(publicKey), publicKey, keys };
  session.unlocked = true;
  net = new Net();
  stops = [attachHotBoxHost(net.mesh('peer-owner'))];
  await saveDraft(session.user.id, draft(PAGE));
  await saveDraft(session.user.id, draft(OTHER));
});
afterEach(async () => {
  vi.useRealTimers();
  stops.forEach((stop) => stop());
  closeSiteDrafts();
  await new Promise((resolve) => { indexedDB.deleteDatabase('swarm-site-drafts').onsuccess = resolve; });
});

it('lets a bot edit once the owner approved, and only that page', async () => {
  const share = await createShare(PAGE, 60_000);
  const made = await bot(inviteFor(share));
  await reaches(made, 'new');
  expect(await made.read()).toMatchObject({ ok: false, reason: 'not-approved' });

  const answer = made.request('Clau\u202Ede\n');
  const { request } = await asked();
  expect(request!.name).toBe('Clau de');
  await reaches(made, 'waiting');
  expect(await made.read()).toMatchObject({ ok: false, reason: 'not-approved' });
  await approveRequest(share.id, request!.bot);
  expect(await answer).toEqual({ ok: true });
  expect([...connectedShares()]).toEqual([share.id]);

  expect(await made.read()).toMatchObject({ ok: true, page: { title: 'Garden', html: '<p>mine</p>' } });
  const long = `<p>${'"line"\n'.repeat(20_000)}é😀</p>`;
  expect(await made.write({ html: long }, 'Longer')).toMatchObject({ ok: true });
  expect(await getDraft(session.user!.id, PAGE)).toMatchObject({ changed: true, content: { title: 'Garden', html: long } });
  expect(await htmlOf(OTHER)).toBe('<p>mine</p>');
  // The link's secret itself never travels.
  expect(JSON.stringify(net.seen)).not.toContain(share.secret);
});

it('gives the bot the tasks its owner writes while it works, and tells the owner when one is done', async () => {
  const { made, share } = await approved();
  expect(await made.tasks()).toEqual({ ok: true, tasks: [] });
  // The bot waits; the owner writes a task afterwards.
  const next = made.nextTask();
  await addTask(share.id, '  Add a gallery\u202E\n\n\n\nIdea:   darker   colours  ');
  const first = await next;
  expect(first).toMatchObject({ ok: true, task: { text: 'Add a gallery\n\nIdea: darker colours', done: false } });
  if (!first.ok) throw new Error('no task');

  // Each task is handed out once, and the next one comes when it is written.
  const later = made.nextTask();
  await addTask(share.id, 'Second');
  expect(await later).toMatchObject({ ok: true, task: { text: 'Second' } });

  expect(await made.done(first.task.id, 'Gallery\nadded')).toEqual({ ok: true });
  expect(await made.done('no-such-task')).toMatchObject({ ok: false, reason: 'invalid' });
  const [held] = await listShares();
  expect(held.tasks).toMatchObject([{ text: 'Add a gallery\n\nIdea: darker colours', doneNote: 'Gallery added' }, { text: 'Second' }]);
  expect(held.tasks![0].doneAt).toBeTypeOf('number');
  expect(held.tasks![1].doneAt).toBeUndefined();
  expect(await made.tasks()).toMatchObject({ ok: true, tasks: [{ done: true }, { done: false }] });

  await removeTask(share.id, held.tasks![1].id);
  expect(await made.tasks()).toMatchObject({ ok: true, tasks: [{ done: true }] });
  expect(await made.done(held.tasks![1].id)).toMatchObject({ ok: false, reason: 'invalid' });
});

it('keeps tasks from a bot that was not approved, and ends them with the share', async () => {
  const share = await createShare(PAGE, 60_000);
  await addTask(share.id, 'Secret plan');
  const made = await bot(inviteFor(share));
  await reaches(made, 'new');
  expect(await made.tasks()).toMatchObject({ ok: false, reason: 'not-approved' });
  expect(await made.done((await listShares())[0].tasks![0].id)).toMatchObject({ ok: false, reason: 'not-approved' });
  expect((await listShares())[0].tasks![0].doneAt).toBeUndefined();

  await expect(addTask(share.id, ' \n ')).rejects.toThrow('Write what the bot should do.');
  for (let i = 1; i < MAX_TASKS; i++) await addTask(share.id, `Task ${i}`);
  await expect(addTask(share.id, 'One too many')).rejects.toThrow('Remove one first');
  await endShare(share.id);
  await expect(addTask(share.id, 'Late')).rejects.toThrow('This share is over');
});

it('refuses what is not a page, and does not let a change overwrite newer work', async () => {
  const { made } = await approved();
  await made.read();
  expect(await made.write({ title: 'x'.repeat(200) })).toMatchObject({ reason: 'invalid' });
  expect(await made.write({ html: 'x'.repeat(300 * 1024) })).toMatchObject({ reason: 'invalid' });
  expect(await made.write({ name: 'other' } as never)).toMatchObject({ reason: 'invalid' });

  // The owner is typing: what is still in their editor counts too.
  stops.push(registerEditor(async () => { await saveDraft(session.user!.id, draft(PAGE, '<p>typed</p>')); }));
  expect(await made.write({ html: '<p>bot</p>' })).toMatchObject({ ok: false, reason: 'changed' });
  expect(await htmlOf(PAGE)).toBe('<p>typed</p>');
});

it('cuts the bot off the moment the share is revoked, keeping what it saved', async () => {
  const { made, share } = await approved();
  await made.read();
  await made.write({ html: '<p>one</p>' });
  await endShare(share.id);
  expect(await made.write({ html: '<p>two</p>' })).toMatchObject({ ok: false });
  await reaches(made, 'revoked');
  expect(await htmlOf(PAGE)).toBe('<p>one</p>');
  expect((await listVersions(PAGE)).map((v) => [v.by, v.content.html])).toEqual([['bot', '<p>one</p>'], ['you', '<p>mine</p>']]);

  // The old link opens nothing, with the old key or a new one.
  const again = await bot(inviteFor(share), 'peer-again');
  await reaches(again, 'unknown');
  expect(await again.request('Claude')).toMatchObject({ ok: false, reason: 'gone' });
});

it('ends a share by itself when its time is up', async () => {
  const { made, share } = await approved(1_500);
  await made.read();
  expect(await made.write({ html: '<p>in time</p>' })).toMatchObject({ ok: true });
  await reaches(made, 'expired');
  expect(await made.write({ html: '<p>late</p>' })).toMatchObject({ ok: false, reason: 'expired' });
  expect(await listShares()).toEqual([]);
  // Turning the clock back brings nothing back.
  vi.spyOn(Date, 'now').mockReturnValue(share.createdAt);
  expect(await listShares()).toEqual([]);
  vi.restoreAllMocks();
});

it('lets the same bot come back without asking, but nobody else', async () => {
  const { made, share } = await approved();
  net.cut('peer-bot');
  await reaches(made, 'connecting');
  expect([...connectedShares()]).toEqual([]);
  net.link('peer-bot');
  await reaches(made, 'approved');
  made.stop();
  net.cut('peer-bot');

  // The same browser profile, reloaded and under another peer id.
  const back = await bot(inviteFor(share), 'peer-bot-2');
  await reaches(back, 'approved');
  expect(await back.read()).toMatchObject({ ok: true });

  // Somebody else with the link.
  localStorage.clear();
  const thief = await bot(inviteFor(share), 'peer-thief');
  await reaches(thief, 'taken');
  expect(await thief.request('Claude')).toMatchObject({ ok: false, reason: 'taken' });
  expect(await thief.read()).toMatchObject({ ok: false, reason: 'not-approved' });
});

it('declining ends the invite', async () => {
  const share = await createShare(PAGE, 60_000);
  const made = await bot(inviteFor(share));
  const answer = made.request('Claude');
  await asked();
  await reaches(made, 'waiting');
  await endShare(share.id);
  expect(await answer).toMatchObject({ ok: false, reason: 'declined' });
});

it('answers nobody without the secret, or with a signature that is not the bot\'s', async () => {
  const { share, made } = await approved();
  const guess = await bot(inviteFor(share, { secret: '0'.repeat(64) }), 'peer-guess');
  await reaches(guess, 'unknown');

  // Somebody who holds the link and claims the approved bot's public key, but not its private key.
  const mesh = net.mesh('peer-liar');
  const got: string[] = [];
  mesh.onMessage(HOTBOX_CHANNEL, (_from, raw) => got.push((raw as { text: string }).text));
  net.link('peer-liar');
  await post(mesh, 'peer-owner', { t: 'hello', share: share.id, bot: made.publicKey, proof: await proveLink(share.secret, share.id, made.publicKey) });
  await vi.waitFor(() => expect(got).toHaveLength(1));
  const { nonce } = JSON.parse(got[0]) as { nonce: string };
  const call = { id: 'x', n: 1, body: JSON.stringify({ op: 'read' }) };
  await post(mesh, 'peer-owner', { t: 'call', ...call, sig: await signCall({ ...(await makeBotKeys()) }, share.id, nonce, call) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(got).toHaveLength(1);
});

it('takes each signed call once', async () => {
  const { made } = await approved();
  await made.read();
  await made.write({ html: '<p>one</p>' });
  const call = net.seen.filter((m) => m.from === 'peer-bot').at(-1)!.payload;
  await made.write({ html: '<p>mine</p>' });
  net.mesh('peer-bot');
  await net.mesh('peer-bot').send(HOTBOX_CHANNEL, 'peer-owner', call);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await htmlOf(PAGE)).toBe('<p>mine</p>');
});

it('needs the owner\'s key to approve, and only answers for the account whose page it is', async () => {
  const share = await createShare(PAGE, 60_000);
  const made = await bot(inviteFor(share));
  void made.request('Claude');
  const { request } = await asked();
  session.unlocked = false;
  expect(await approveRequest(share.id, request!.bot)).toMatchObject({ ok: false, message: expect.stringContaining('Unlock') });
  session.unlocked = true;
  await approveRequest(share.id, request!.bot);
  await reaches(made, 'approved');

  const owner = session.user;
  session.user = null;
  expect(await made.read()).toMatchObject({ ok: false, reason: 'gone' });
  session.user = owner;
  expect(await made.read()).toMatchObject({ ok: true });
});

it('puts earlier versions back, and a busy bot cannot push out what the owner wrote', async () => {
  const { made } = await approved();
  await made.read();
  for (let i = 0; i < VERSIONS_KEPT.bot + 5; i++) await made.write({ html: `<p>${i}</p>` });
  const versions = await listVersions(PAGE);
  expect(versions).toHaveLength(VERSIONS_KEPT.bot + 1);
  const mine = versions.find((v) => v.by === 'you')!;
  expect(mine.content.html).toBe('<p>mine</p>');
  expect(await restoreVersion(PAGE, mine.seq)).toBe(true);
  expect(await htmlOf(PAGE)).toBe('<p>mine</p>');
  expect((await listVersions(PAGE))[1].content.html).toBe(`<p>${VERSIONS_KEPT.bot + 4}</p>`);
  expect(await made.write({ html: '<p>over it</p>' })).toMatchObject({ reason: 'changed' });
});

it('goes with its page', async () => {
  const { made } = await approved();
  await made.read();
  await made.write({ html: '<p>one</p>' });
  await deleteDraft(session.user!.id, PAGE);
  await reaches(made, 'revoked');
  expect(await listShares()).toEqual([]);
  expect(await listVersions(PAGE)).toEqual([]);
});
