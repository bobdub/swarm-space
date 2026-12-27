import { expect, it } from 'vitest';
import { splitLinks } from '@/lib/blogging/links';
import { peerIdFromInput, recoverySearchFromLink } from '@/lib/backup/recoveryVault';
import { appLinkOf, inSwarmBrowser, isAppLink, webLinkOf } from '../appLink';
import { isExternalWebLink, resolveSwarmPath } from '../swarmLinks';

const WEB = 'https://swarm-space.lovable.app/connect?cell=u%2Fbob%2Fab#peer-a';
const APP = 'swarm://home/connect?cell=u%2Fbob%2Fab#peer-a';

it('a web link and its swarm:// form name the same page', () => {
  expect(appLinkOf(WEB)).toBe(APP);
  expect(webLinkOf(APP)).toBe(WEB);
  expect(resolveSwarmPath(APP, 'http://localhost:3000')).toBe('/connect?cell=u%2Fbob%2Fab#peer-a');
  expect(isExternalWebLink(APP, 'http://localhost:3000')).toBe(false);
});

it('leaves other swarm:// addresses alone', () => {
  for (const text of ['swarm://garden', 'swarm://homestead/x', 'home/wallet']) {
    expect(isAppLink(text)).toBe(false);
    expect(webLinkOf(text)).toBe(text);
  }
  expect(resolveSwarmPath('swarm://garden', 'http://localhost:3000')).toBeNull();
});

it('is understood where people paste a link, and in post text', () => {
  expect(peerIdFromInput('swarm://home/brain/join#peer-a', 'https://swarm.localhost')).toBe('peer-a');
  expect(recoverySearchFromLink(`swarm://home/recover?id=${'a'.repeat(16)}&v=2`, 'https://swarm.localhost'))
    .toBe(recoverySearchFromLink(`https://swarm-space.lovable.app/recover?id=${'a'.repeat(16)}&v=2`, 'https://swarm.localhost'));
  expect(splitLinks(`Join ${APP}.`)[1]).toEqual({ kind: 'url', text: APP, href: APP });
});

it('knows the apps by their address', () => {
  expect(inSwarmBrowser('swarm.localhost')).toBe(true);
  expect(inSwarmBrowser('swarm-space.lovable.app')).toBe(false);
});
