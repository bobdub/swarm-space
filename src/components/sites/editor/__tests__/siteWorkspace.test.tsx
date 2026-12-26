import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tellSiteWork } from '@/lib/sites/draftChanges';
import type { SiteContent } from '@/lib/sites/siteDocument';
import type { SiteDraft } from '@/lib/sites/siteDrafts';
import { putMedia } from '@/lib/sites/siteMedia';
import { hashBytes } from '@/lib/sites/siteRecord';
import type { SwarmSite } from '@/lib/sites/siteStore';
import { SiteWorkspace } from '../SiteWorkspace';

const fake = vi.hoisted(() => ({
  drafts: new Map<string, unknown>(),
  sites: [] as unknown[],
  listeners: new Set<() => void>(),
  publish: vi.fn(),
  remove: vi.fn(),
  live: vi.fn(async () => {}),
}));
vi.mock('@/components/sites/SiteStatus', () => ({ SiteStatus: () => null }));
vi.mock('@/lib/sites/openLiveSite', () => ({ openLiveSite: fake.live }));
vi.mock('@/components/sites/SiteFrame', () => ({
  SiteFrame: ({ document }: { document: string }) => <div data-testid="frame">{document}</div>,
}));
vi.mock('@/lib/sites/siteDrafts', () => ({
  listDrafts: async () => [...fake.drafts.values()],
  getDraft: async (_owner: string, id: string) => fake.drafts.get(id),
  saveDraft: async (_owner: string, draft: SiteDraft) => { fake.drafts.set(draft.id, draft); },
  deleteDraft: async (_owner: string, id: string) => { fake.drafts.delete(id); },
}));
vi.mock('@/lib/sites/siteStore', () => ({
  listMySites: async () => fake.sites,
  publishSite: fake.publish,
  removeSite: fake.remove,
  subscribeSites: (cb: () => void) => { fake.listeners.add(cb); return () => fake.listeners.delete(cb); },
}));

const content: SiteContent = { title: 'Cats', html: '<p>v1</p>', css: '', js: '' };
const siteAt = (version: number, html = `<p>v${version}</p>`) => ({
  name: 'cats', address: 'cats~abc', authorId: 'abc', version, updatedAt: version, content: { ...content, html },
}) as SwarmSite;
const draftOf = (parts: Partial<SiteDraft> = {}): SiteDraft => ({
  id: 'd1', name: 'cats', content, updatedAt: 1, changed: false, published: { address: 'cats~abc', updatedAt: 1 }, ...parts,
});
const announce = (sites: SwarmSite[]) => act(async () => { fake.sites = sites; fake.listeners.forEach((cb) => cb()); });
const open = (props: { member?: boolean; address?: string } = {}) =>
  render(<MemoryRouter><SiteWorkspace account="ann" member={props.member ?? true} address={props.address} /></MemoryRouter>);
const field = (label: string) => screen.getByRole('textbox', { name: label }) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const html = () => field('HTML').value;

beforeEach(() => {
  fake.drafts.clear();
  fake.sites = [];
  fake.listeners.clear();
  fake.publish.mockReset();
  fake.live.mockClear();
  fake.remove.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

it('publishes a new site at the address made from its title', async () => {
  fake.publish.mockResolvedValue({ ok: true, site: siteAt(1) });
  open();
  await screen.findByRole('textbox', { name: 'Title' });
  type('Title', 'Cats');
  type('HTML', '<p>v1</p>');
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await screen.findByRole('button', { name: 'Published' });
  expect(fake.publish).toHaveBeenCalledWith({ address: 'cats', content });
  expect(field('Address').value).toBe('cats~abc');
  await waitFor(() => expect([...fake.drafts.values()]).toMatchObject([{ changed: false, published: { address: 'cats~abc', updatedAt: 1 } }]));
  // The live page opens beside the editor, which stays.
  expect(fake.live.mock.calls).toEqual([[siteAt(1), false]]);
});

it("keeps the author's own address when the title changes later", async () => {
  open();
  await screen.findByRole('textbox', { name: 'Title' });
  type('Title', 'Cats');
  type('Address', 'meow');
  type('Title', 'Cats and dogs');
  expect(field('Address').value).toBe('meow');
});

it('says what is wrong and publishes nothing until it is fixed', async () => {
  open();
  await screen.findByRole('textbox', { name: 'Title' });
  type('HTML', '<p>v1</p>');
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/title/);
  type('Title', 'Cats');
  type('Address', 'my cats');
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/hyphens/);
  expect(fake.publish).not.toHaveBeenCalled();
});

it('keeps the draft and shows the reason when the address is taken', async () => {
  fake.publish.mockResolvedValue({ ok: false, reason: 'taken', message: 'Someone else uses that address.' });
  fake.drafts.set('d1', draftOf({ published: undefined }));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
  await screen.findByText('Someone else uses that address.');
  expect(html()).toBe('<p>v1</p>');
  expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
});

it('does not lose what was typed while publishing', async () => {
  let finish: (result: unknown) => void = () => undefined;
  fake.publish.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  fake.drafts.set('d1', draftOf({ published: undefined }));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
  type('HTML', '<p>more</p>');
  await act(async () => finish({ ok: true, site: siteAt(1) }));
  expect(html()).toBe('<p>more</p>');
  expect(screen.getByRole('button', { name: 'Publish changes' })).toBeTruthy();
});

it('opens a published site that has no draft on this device', async () => {
  fake.sites = [siteAt(3)];
  open({ address: 'cats~abc' });
  await screen.findByRole('button', { name: 'Published' });
  expect(html()).toBe('<p>v3</p>');
});

it("says so when the address isn't one of the author's sites", async () => {
  open({ address: 'dogs~xyz' });
  await screen.findByText(/isn't one of your published sites/);
});

it('takes a newer version from another device, but never over unpublished changes', async () => {
  fake.sites = [siteAt(1)];
  fake.drafts.set('d1', draftOf());
  open();
  await screen.findByRole('button', { name: 'Published' });
  await announce([siteAt(2)]);
  await waitFor(() => expect(html()).toBe('<p>v2</p>'));

  type('HTML', '<p>mine</p>');
  await announce([siteAt(3)]);
  await screen.findByText(/newer version from another device/);
  expect(html()).toBe('<p>mine</p>');
  fireEvent.click(screen.getByRole('button', { name: 'Use the newer version' }));
  expect(html()).toBe('<p>v3</p>');
});

it('keeps the page as a draft after taking the site down', async () => {
  fake.remove.mockResolvedValue({ ok: true });
  fake.sites = [siteAt(1)];
  fake.drafts.set('d1', draftOf());
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Take down' }));
  expect(fake.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Take down' }));
  await screen.findByRole('button', { name: 'Publish' });
  expect(fake.remove).toHaveBeenCalledWith('cats~abc');
  expect(html()).toBe('<p>v1</p>');
});

it('lets a guest write and preview, and asks for an account to publish', async () => {
  open({ member: false });
  await screen.findByRole('textbox', { name: 'Title' });
  type('HTML', '<p>hello</p>');
  await waitFor(() => expect(screen.getByTestId('frame').textContent).toContain('<p>hello</p>'));
  const link = screen.getByRole('link', { name: 'Create an account to publish' });
  const redirect = new URL(link.getAttribute('href')!, 'http://x').searchParams.get('redirect');
  expect(redirect).toMatch(/^\/sites\/edit\?draft=.+/);
  expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
});

it('starts paused when this page hung the preview last time', async () => {
  fake.drafts.set('d1', draftOf({ published: undefined }));
  localStorage.setItem('swarm-site-preview-starting', 'd1');
  open();
  await screen.findByText(/stopped responding last time/);
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(screen.queryByTestId('frame')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
  await screen.findByTestId('frame');
});

it('marks every new run of the preview until it has settled', async () => {
  const marker = () => localStorage.getItem('swarm-site-preview-starting');
  fake.drafts.set('d1', draftOf({ published: undefined }));
  open();
  await screen.findByTestId('frame');
  expect(marker()).toBe('d1');
  type('HTML', '<p>again</p>');
  await waitFor(() => expect(screen.getByTestId('frame').textContent).toContain('again'));
  expect(marker()).toBe('d1');
  await waitFor(() => expect(marker()).toBeNull());
});

it('sees that another device published the same version number later', async () => {
  fake.sites = [siteAt(1)];
  fake.drafts.set('d1', draftOf());
  open();
  await screen.findByRole('button', { name: 'Published' });
  await announce([{ ...siteAt(1, '<p>other device</p>'), updatedAt: 2 }]);
  await waitFor(() => expect(field('HTML').value).toBe('<p>other device</p>'));
});

it('helps with a page that has only a title: names the site, shows the title and says what is missing', async () => {
  open();
  await screen.findByRole('textbox', { name: 'Title' });
  type('HTML', '<title> Hello World </title>');
  expect(field('Title').value).toBe('Hello World');
  expect(field('Address').value).toBe('hello-world');
  expect(screen.getByText(/no text or pictures of its own/)).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('frame').textContent).toContain('<h1>Hello World</h1>'));

  type('Title', 'Mine');
  type('HTML', '<title>Other</title><p>Hi</p>');
  expect(field('Title').value).toBe('Mine');
  expect(screen.queryByText(/no text or pictures of its own/)).toBeNull();
});

it('keeps following the title in the HTML while it is being retyped', async () => {
  open();
  await screen.findByRole('textbox', { name: 'Title' });
  type('HTML', '<title>Original</title>');
  type('HTML', '<title></title>');
  expect(field('Title').value).toBe('Original');
  type('HTML', '<title>R</titl');
  type('HTML', '<title>Replacement</title>');
  expect(field('Title').value).toBe('Replacement');
  expect(field('Address').value).toBe('replacement');
});

it('follows the HTML title of a newer version too', async () => {
  const titled = (version: number, title: string) => ({ ...siteAt(version), content: { ...content, title, html: `<title>${title}</title>` } });
  fake.sites = [titled(1, 'Original')];
  open();
  fireEvent.click(await screen.findByRole('button', { name: /Original/ }));
  await announce([titled(2, 'Updated')]);
  await waitFor(() => expect(field('Title').value).toBe('Updated'));
  type('HTML', '<title></title>');
  type('HTML', '<title>Third</title>');
  expect(field('Title').value).toBe('Third');
});

it('adds a page, edits it apart from the first, and publishes both', async () => {
  fake.publish.mockResolvedValue({ ok: false, reason: 'failed', message: 'stop here' });
  fake.drafts.set('d1', draftOf({ published: undefined }));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Add page' }));
  type('Page title', 'About');
  type('Page address', 'About Us');
  type('HTML', '<p>about</p>');
  fireEvent.click(screen.getByRole('button', { name: 'First page' }));
  expect(html()).toBe('<p>v1</p>');
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(fake.publish).toHaveBeenCalledWith({
    address: 'cats', content: { ...content, pages: [{ path: 'about-us', title: 'About', html: '<p>about</p>' }] },
  }));
  fireEvent.click(screen.getByRole('button', { name: '/about-us' }));
  expect(html()).toBe('<p>about</p>');
  fireEvent.click(screen.getByRole('button', { name: 'Remove this page' }));
  expect(html()).toBe('<p>v1</p>');
  expect(screen.queryByRole('button', { name: '/about-us' })).toBeNull();
});

it('shows a file that comes in from a peer while the editor is open', async () => {
  const bytes = new TextEncoder().encode('a picture');
  const media = [{ name: 'cat.png', type: 'image/png', hash: await hashBytes(bytes), size: bytes.length }];
  fake.drafts.set('d1', draftOf({ content: { ...content, html: '<img src="media/cat.png">', media } }));
  open();
  await waitFor(() => expect(screen.getByTestId('frame').textContent).toContain('<img'));
  expect(screen.getByTestId('frame').textContent).not.toContain('data:image/png');
  await putMedia(bytes);
  await announce([]);
  await waitFor(() => expect(screen.getByTestId('frame').textContent).toContain('data:image/png'));
});

it('leaves further pages and files out of a hosted page, and keeps them in the draft', async () => {
  const pages = [{ path: 'about', title: 'About', html: '<p>about</p>' }];
  fake.publish.mockResolvedValue({ ok: false, reason: 'failed', message: 'stop here' });
  fake.drafts.set('d1', draftOf({ published: undefined, content: { ...content, pages }, hosted: { rules: 'function start() {}' } }));
  open();
  await screen.findByRole('textbox', { name: 'Title' });
  expect(screen.queryByRole('button', { name: 'Add page' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add files' })).toBeNull();
  type('HTML', '<p>game</p>');
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(fake.publish).toHaveBeenCalled());
  expect(Object.keys(fake.publish.mock.calls[0][0].content).sort()).toEqual(['css', 'html', 'js', 'title']);
  fireEvent.click(screen.getByRole('radio', { name: /full distribution/ }));
  expect(screen.getByRole('button', { name: '/about' })).toBeInTheDocument();
  expect(html()).toBe('<p>game</p>');
});

it('goes on with a new page when the open one is deleted on another device', async () => {
  fake.drafts.set('d1', draftOf({ published: undefined, changed: true }));
  open();
  await waitFor(() => expect(html()).toBe('<p>v1</p>'));
  fake.drafts.clear();
  await act(async () => tellSiteWork({ kind: 'draft', owner: 'ann', id: 'd1' }));
  await waitFor(() => expect(html()).toBe(''));
  type('HTML', '<p>next</p>');
  expect(html()).toBe('<p>next</p>');
});

it('takes a newer version unasked as an edit made when it was published, not now', async () => {
  fake.drafts.set('d1', draftOf());
  fake.sites = [siteAt(1)];
  open();
  await waitFor(() => expect(html()).toBe('<p>v1</p>'));
  await announce([siteAt(2)]);
  await waitFor(() => expect(fake.drafts.get('d1')).toMatchObject({ updatedAt: 2, content: { html: '<p>v2</p>' } }));
});

it('lists a site once when each device had made a draft of it', async () => {
  fake.drafts.set('d1', draftOf({ content: { ...content, title: 'Copy' } }));
  fake.drafts.set('d2', draftOf({ id: 'd2', content: { ...content, title: 'Changed' }, changed: true }));
  fake.sites = [siteAt(1)];
  open({ address: 'cats' });
  await waitFor(() => expect(screen.getByRole('button', { name: /Changed/ }).getAttribute('aria-pressed')).toBe('true'));
  expect(screen.queryByRole('button', { name: /Copy · / })).toBeNull();
});
