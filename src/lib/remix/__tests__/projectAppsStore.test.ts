/** Who may put apps in a project's App Store, and that every device agrees. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import {
  _resetProjectAppsForTest, acceptProjectApps, appFrameDocument, appSandbox, attachProjectAppsGossip, canAddApps, listAppEditors,
  listProjectApps, normalizeAppUrl, projectAppsBundle, removeProjectApp, saveProjectApp, setAppEditor,
  type ProjectAppsBundle,
} from '../projectAppsStore';

interface Player { id: string; publicKey: string; key: string }
const auth = vi.hoisted(() => ({ user: null as { id: string; publicKey: string } | null, key: null as string | null }));
vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => auth.user,
  getCachedPrivateKey: async () => auth.key,
}));

async function newPlayer(): Promise<Player> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  return { id: await computeUserId(publicKey), publicKey, key: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)) };
}

const wire = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const app = (name: string) => ({ name, description: '', url: 'https://example.com/', mode: 'embed' as const });

let owner: Player, friend: Player, stranger: Player;
let project: { id: string; owner: string };
const as = (p: Player) => { auth.user = p; auth.key = p.key; };
/** Sit down at a device holding only what these bundles brought. */
async function device(p: Player, ...bundles: ProjectAppsBundle[]) {
  _resetProjectAppsForTest();
  as(p);
  for (const b of bundles) await acceptProjectApps(wire(b), project.owner);
}
const names = () => listProjectApps(project.id, project.owner).map((a) => a.name);
const held = () => wire(projectAppsBundle(project.id));

beforeEach(async () => {
  [owner, friend, stranger] = await Promise.all([newPlayer(), newPlayer(), newPlayer()]);
  project = { id: 'p1', owner: owner.id };
  _resetProjectAppsForTest();
  as(owner);
});

describe('project App Store', () => {
  it('lets the owner add, and shows it on another device after a reload', async () => {
    expect(await saveProjectApp(project, app('Site'))).toEqual({ ok: true });
    const bundle = held();
    await device(friend, bundle);
    expect(names()).toEqual(['Site']);
    _resetProjectAppsForTest(false);
    expect(names()).toEqual(['Site']);
  });

  it('refuses anyone without permission, here and on other devices', async () => {
    as(stranger);
    expect((await saveProjectApp(project, app('Spam'))).ok).toBe(false);
    // A changed client that thinks it owns the project still convinces nobody.
    expect((await saveProjectApp({ id: 'p1', owner: stranger.id }, app('Spam'))).ok).toBe(true);
    const forged = held();
    await device(friend, forged);
    expect(names()).toEqual([]);
    expect((await setAppEditor(project, friend.id, true)).ok).toBe(false);
  });

  it('gives and takes away permission; earlier apps stay, later and backdated ones do not', async () => {
    await setAppEditor(project, friend.id, true, 1000);
    const granted = held();
    expect(listAppEditors(project.id, project.owner)).toEqual([friend.id]);

    await device(friend, granted);
    expect(await saveProjectApp(project, app('Mine'), undefined, 2000)).toEqual({ ok: true });
    const withApp = held();

    await device(owner, withApp);
    await setAppEditor(project, friend.id, false, 3000);
    expect(names()).toEqual(['Mine']);
    const revoked = held();

    // The friend's own device never hears of it and signs with an old date.
    await device(friend, withApp);
    await saveProjectApp(project, app('Backdated'), undefined, 2500);
    const late = held();
    expect(names()).toHaveLength(2);

    for (const order of [[late, revoked], [revoked, late], [revoked, withApp, late]]) {
      await device(stranger, ...order);
      expect(names()).toEqual(['Mine']);
    }
    await device(friend, revoked);
    expect(canAddApps(project.id, project.owner, friend.id)).toBe(false);
    expect((await saveProjectApp(project, app('More'))).ok).toBe(false);

    as(owner);
    await setAppEditor(project, friend.id, true);
    as(friend);
    expect(await saveProjectApp(project, app('Again'))).toEqual({ ok: true });
    expect(names()).toEqual(['Mine', 'Again']);
  });

  it('goes back to the kept version when an edit was made after permission ended', async () => {
    await setAppEditor(project, friend.id, true, 1000);
    as(friend);
    await saveProjectApp(project, app('Good'), undefined, 2000);
    const good = held();
    as(owner);
    await setAppEditor(project, friend.id, false, 3000);
    const revoked = held();

    await device(friend, good);
    await saveProjectApp(project, app('Swapped'), listProjectApps(project.id, project.owner)[0], 4000);
    const swapped = held();
    await device(stranger, swapped);
    expect(names()).toEqual(['Swapped']);
    await acceptProjectApps(revoked, project.owner);
    expect(names()).toEqual(['Good']);
  });

  it('lets the owner remove any app for good, and others only their own', async () => {
    await saveProjectApp(project, app('Owner app'));
    await setAppEditor(project, friend.id, true);
    as(friend);
    await saveProjectApp(project, app('Friend app'));
    const before = held();
    const [ownerApp, friendApp] = ['Owner app', 'Friend app'].map((n) => listProjectApps(project.id, project.owner).find((a) => a.name === n)!);
    expect((await removeProjectApp(project, ownerApp)).ok).toBe(false);
    expect((await saveProjectApp(project, app('Hijack'), ownerApp)).ok).toBe(false);
    as(owner);
    expect(await removeProjectApp(project, friendApp)).toEqual({ ok: true });
    expect(names()).toEqual(['Owner app']);
    await acceptProjectApps(before, project.owner);
    expect(names()).toEqual(['Owner app']);
  });

  it('refuses changed records and passes on only what was new', async () => {
    await saveProjectApp(project, app('Site'));
    const bundle = held();
    const tampered = wire(bundle);
    tampered.apps[0].url = 'https://evil.example/';
    await device(friend, tampered);
    expect(names()).toEqual([]);
    const passed = vi.fn();
    attachProjectAppsGossip(passed);
    expect(await acceptProjectApps(bundle, project.owner)).toBe(true);
    expect(await acceptProjectApps(bundle, project.owner)).toBe(false);
    expect(passed).toHaveBeenCalledTimes(1);
  });

  it('says so when the account is locked', async () => {
    auth.key = null;
    expect(await saveProjectApp(project, app('Site'))).toMatchObject({ ok: false, reason: expect.stringMatching(/Unlock/) });
  });
});

describe('addresses', () => {
  it('takes https sites only', () => {
    expect(normalizeAppUrl(' example.com/game ')).toBe('https://example.com/game');
    for (const bad of ['', 'http://example.com', 'javascript:alert(1)', 'data:text/html,x', 'https://localhost', 'https://a:b@example.com']) {
      expect(normalizeAppUrl(bad)).toBeNull();
    }
  });

  it('holds an embed to its own site, whatever it redirects to', () => {
    const doc = new DOMParser().parseFromString(appFrameDocument('https://example.com/?a="><b>&c=1', 'A "quoted" <app>', 'https://bobdub.github.io'), 'text/html');
    expect(doc.querySelector('meta[http-equiv]')!.getAttribute('content')).toMatch(/frame-src https:\/\/example\.com https:\/\/www\.example\.com$/);
    expect(doc.querySelectorAll('body *')).toHaveLength(1);
    expect(doc.querySelector('iframe')!.title).toBe('A "quoted" <app>');
    expect(appFrameDocument('https://www.swarm.example/', 'x', 'https://swarm.example')).toContain('frame-src https://www.swarm.example"');
  });

  it('never gives a page on our own host our origin', () => {
    expect(appSandbox('https://bobdub.github.io/other/', 'https://bobdub.github.io')).not.toContain('allow-same-origin');
    expect(appSandbox('https://example.com/', 'https://bobdub.github.io')).toContain('allow-same-origin');
    expect(appSandbox('https://example.com/', 'https://bobdub.github.io')).not.toContain('top-navigation');
  });
});
