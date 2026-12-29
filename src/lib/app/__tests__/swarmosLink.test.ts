import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCurrentUser } from '@/lib/auth';
import { offerSwarmosLink, tellSwarmos } from '../swarmosLink';

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }));

const at = (origin: string) => vi.stubGlobal('location', { ...window.location, origin });
const answers = (status: number, body: string) => vi.fn(async () => new Response(body, { status }));
let asked: ReturnType<typeof answers>;
const use = (fetcher: typeof asked) => { asked = fetcher; vi.stubGlobal('fetch', fetcher); };
const posts = () => (asked.mock.calls as unknown as [string, RequestInit][]).filter(([, init]) => init.method === 'POST');

beforeEach(() => at('https://swarm.localhost'));
afterEach(() => vi.unstubAllGlobals());

it('never sends anything from an address that a host answers', async () => {
  use(answers(200, '{"swarmos":true}'));
  for (const origin of ['https://swarm-space.lovable.app', 'http://localhost:8080', 'http://swarm.localhost']) {
    at(origin);
    await tellSwarmos('bob', 'swarm-pass-1');
  }
  expect(asked).not.toHaveBeenCalled();
});

it('says no password to an app that does not know the question, or is not on SwarmOS', async () => {
  for (const [status, body] of [[200, '<!doctype html>'], [200, '{"swarmos":false}'], [404, '']] as const) {
    use(answers(status, body));
    await tellSwarmos('bob', 'swarm-pass-1');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([]);
  }
});

it('says who signed in on SwarmOS', async () => {
  use(answers(200, '{"swarmos":true}'));
  await tellSwarmos('bob', 'swarm-pass-2', 'swarm-pass-1');
  expect(posts().map(([url, init]) => [url, JSON.parse(String(init.body))])).toEqual([
    ['/?swarmos-link', { name: 'bob', password: 'swarm-pass-2', before: 'swarm-pass-1' }],
  ]);
});

it('offers it to a member who is signed in already, and to no guest', async () => {
  use(answers(200, '{"swarmos":true}'));
  vi.mocked(getCurrentUser).mockReturnValue({ id: 'g', username: 'guest', _guest: true } as never);
  await offerSwarmosLink();
  expect(asked).not.toHaveBeenCalled();
  vi.mocked(getCurrentUser).mockReturnValue({ id: 'b', username: 'bob' } as never);
  await offerSwarmosLink();
  expect(JSON.parse(String(posts()[0][1].body))).toEqual({ name: 'bob', password: '', before: '' });
});
