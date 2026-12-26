/**
 * HotBox Share invites: one link that lets one coding bot ask for one page.
 *
 * `/hotbox/<owner's peer id>` is the way there. The page, the end time, the
 * owner's id and the invite's secret stand after the `#`, which browsers never
 * send to the server that hosts the app.
 */
import { OFFICIAL_HOSTS } from '@/lib/blockchain/networkIdentity';

export interface HotBoxInvite {
  /** Whose browser to connect to. */
  hostPeerId: string;
  /** The owner's account id: only a grant signed by its key counts. */
  ownerId: string;
  shareId: string;
  pageId: string;
  expiresAt: number;
  /** Proves to the owner's browser that the bot holds the link. Never sent itself. */
  secret: string;
}

export const HOTBOX_ENTRY = 'https://swarm-space.lovable.app';
const PATH = '/hotbox';

const MINUTE = 60_000;
export const HOTBOX_DURATIONS = [
  { ms: 15 * MINUTE, label: '15 minutes' },
  { ms: 60 * MINUTE, label: '1 hour' },
  { ms: 4 * 60 * MINUTE, label: '4 hours' },
  { ms: 24 * 60 * MINUTE, label: '1 day' },
  { ms: 7 * 24 * 60 * MINUTE, label: '7 days' },
] as const;
export const HOTBOX_DEFAULT_MS = HOTBOX_DURATIONS[1].ms;
export const HOTBOX_MAX_MS = HOTBOX_DURATIONS[HOTBOX_DURATIONS.length - 1].ms;

const PEER_ID = /^peer-[a-zA-Z0-9_-]{1,120}$/;
const UUID = /^[0-9a-f-]{36}$/;
const OWNER_ID = /^[0-9a-f]{16}$/;
export const HOTBOX_SECRET = /^[0-9a-f]{64}$/;

/** The owner's peer id from a HotBox path, or null when it isn't one. */
export function parseHotBoxPath(pathname: string): string | null {
  const id = /^\/hotbox\/([^/]+)\/?$/.exec(pathname)?.[1];
  return id && PEER_ID.test(id) ? id : null;
}

/** Another deployment is its own network, so its invites stay on its own address. */
export function hotBoxOrigin({ hostname, origin } = window.location as { hostname: string; origin: string }): string {
  return OFFICIAL_HOSTS.includes(hostname) ? HOTBOX_ENTRY : origin;
}

export function hotBoxUrl(origin: string, { hostPeerId, ownerId, shareId, pageId, expiresAt, secret }: HotBoxInvite): string {
  const rest = new URLSearchParams({ page: pageId, until: String(expiresAt), owner: ownerId, share: shareId, key: secret });
  return `${origin}${PATH}/${hostPeerId}#${rest}`;
}

export function parseHotBoxInvite(pathname: string, hash: string): HotBoxInvite | null {
  const hostPeerId = parseHotBoxPath(pathname);
  if (!hostPeerId) return null;
  const rest = new URLSearchParams(hash.replace(/^#/, ''));
  const [pageId, until, ownerId, shareId, secret] = ['page', 'until', 'owner', 'share', 'key'].map((k) => rest.get(k) ?? '');
  const expiresAt = Number(until);
  if (!UUID.test(pageId) || !UUID.test(shareId) || !OWNER_ID.test(ownerId) || !HOTBOX_SECRET.test(secret)) return null;
  return Number.isSafeInteger(expiresAt) && expiresAt > 0 ? { hostPeerId, ownerId, shareId, pageId, expiresAt, secret } : null;
}

/** What the owner pastes to their bot: the link and how to use it. */
export function hotBoxInstructions(url: string, expiresAt: number): string {
  return `You can edit one page of my SWARM site through this HotBox Share:
${url}

It works until ${new Date(expiresAt).toISOString()} or until I revoke it.

1. Open the link in a real browser, such as Chromium driven by Playwright. It connects straight to my browser, so fetching the link with curl won't work. Keep the tab open, and keep the same browser profile if you want to come back later without asking again.
2. Run this in the page and wait. It resolves once I approve or decline:
   await hotbox.request('Your name')
3. Read the page:
   const { page, version } = await hotbox.read()   // page has title, html, css and js
4. Save the parts you changed, with a short note:
   await hotbox.write({ html: '…' }, 'What I changed')

Every call resolves to { ok: true, … } or { ok: false, reason, message }. If a write says "changed", I edited the page meanwhile: read it again and redo your change. hotbox.status() says where things stand. The same steps are also buttons and fields on the page.

Limits: this page only, title, HTML, CSS and JavaScript together up to 256 KB, and nothing loaded from the internet. You save to my draft. I publish it myself.`;
}
