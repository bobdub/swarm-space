import { expect, it } from 'vitest';
import { resolveNetwork, SWARM_NETWORK } from '@/lib/blockchain/networkIdentity';
import { publicOrigin } from '../publicOrigin';
import { resolveSwarmPath } from '../swarmLinks';

it('the apps run SWARM at their own address, and share links that work for everyone', () => {
  expect(resolveNetwork({}, 'swarm.localhost')).toBe(SWARM_NETWORK);
  expect(publicOrigin({ hostname: 'swarm.localhost', origin: 'https://swarm.localhost' })).toBe('https://swarm-space.lovable.app');
  expect(resolveSwarmPath('https://swarm-space.lovable.app/u/bob', 'https://swarm.localhost')).toBe('/u/bob');
  expect(resolveSwarmPath('https://swarm.localhost/u/bob', 'https://swarm-space.lovable.app')).toBe('/u/bob');
});

it('another deployment shares its own address', () => {
  expect(publicOrigin({ hostname: 'localhost', origin: 'http://localhost:8080' })).toBe('http://localhost:8080');
  expect(resolveNetwork({}, 'localhost').chainId).toBe('DEV');
});
