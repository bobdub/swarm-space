import { expect, it } from 'vitest';
import { linkedSite } from '../siteLinks';

it('reads only links to members\' sites', () => {
  const id = 'a'.repeat(16);
  expect(linkedSite('swarm://garden')).toBe('garden');
  expect(linkedSite(`SWARM://Garden~${id}/`)).toBe(`garden~${id}`);
  for (const other of ['garden', 'about', 'https://example.com', 'javascript:alert(1)', 'swarm://home', 'swarm://home/wallet',
    'swarm://../wallet', 'swarm://garden?x=1', `swarm://garden~${id}~${id}`, '/wallet', 'swarm://']) {
    expect(linkedSite(other), other).toBeNull();
  }
});
