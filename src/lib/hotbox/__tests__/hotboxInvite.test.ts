import { expect, it } from 'vitest';
import { canonicalInviteHref, resolveInviteLocation } from '@/lib/p2p/brainInvite';
import { hotBoxInstructions, hotBoxOrigin, hotBoxUrl, parseHotBoxInvite, type HotBoxInvite } from '../hotboxInvite';

const invite: HotBoxInvite = {
  hostPeerId: 'peer-abc123', ownerId: 'a1b2c3d4e5f60718', shareId: '11111111-1111-4111-8111-111111111111',
  pageId: '22222222-2222-4222-8222-222222222222', expiresAt: 1_800_000_000_000, secret: 'ab'.repeat(32),
};

it('makes a link that says where to go in the path and keeps the rest from the server', () => {
  const url = new URL(hotBoxUrl('https://swarm-space.lovable.app', invite));
  expect(url.origin + url.pathname + url.search).toBe('https://swarm-space.lovable.app/hotbox/peer-abc123');
  expect(parseHotBoxInvite(url.pathname, url.hash)).toEqual(invite);
  expect(resolveInviteLocation(url.pathname, url.hash)).toEqual({ path: '/hotbox/peer-abc123', peerId: 'peer-abc123' });
  expect(canonicalInviteHref(url.pathname, url.hash)).toBeNull();
});

it('refuses a link with anything missing or misshapen', () => {
  const { pathname, hash } = new URL(hotBoxUrl('https://x.test', invite));
  expect(parseHotBoxInvite(pathname, '')).toBeNull();
  expect(parseHotBoxInvite(pathname, hash.replace(/key=\w+/, 'key=short'))).toBeNull();
  expect(parseHotBoxInvite(pathname, hash.replace(/until=\d+/, 'until=soon'))).toBeNull();
  expect(parseHotBoxInvite('/hotbox/someone', hash)).toBeNull();
});

it('always enters the official network at its own address', () => {
  expect(hotBoxOrigin({ hostname: 'www.swarm-space.network', origin: 'https://www.swarm-space.network' })).toBe('https://swarm-space.lovable.app');
  expect(hotBoxOrigin({ hostname: 'localhost', origin: 'http://localhost:8080' })).toBe('http://localhost:8080');
});

it('tells the bot its link and its end time', () => {
  const text = hotBoxInstructions('https://x.test/hotbox/peer-a#k', invite.expiresAt);
  expect(text).toContain('https://x.test/hotbox/peer-a#k');
  expect(text).toContain('2027-01-15T08:00:00.000Z');
});
