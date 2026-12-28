/**
 * A caretaker's signed word that a bot is theirs. It travels on everything the
 * bot writes, so any peer can check who answers for it with nothing to look up.
 *
 * On a post it is one tag, because every release's post signature covers tags
 * and a new signed field would make older devices refuse the post. On a
 * comment it is a field outside the signature: it proves itself.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { isIdentityProof, proveAs, provenBy, stableText, type IdentityProof } from '@/lib/p2p/identityProof';

const PREFIX = 'agent:v1:';
const TAG_MAX = 1_500;
const NAME_MAX = 60;
const MAX_READ = 500;

export interface Caretaker { id: string; name: string }

const vouchText = (bot: string, { id, name }: Caretaker) =>
  `${networkScoped('swarm-agent-vouch')}:v1\n${stableText({ bot, caretaker: id, name })}`;

/** The tag that names `caretaker` as answering for `bot`, or null while their key is locked. */
export async function makeAgentTag(bot: string, caretaker: Caretaker): Promise<string | null> {
  const named = { id: caretaker.id, name: caretaker.name.slice(0, NAME_MAX) };
  const proof = await proveAs(named.id, vouchText(bot, named), new Date().toISOString());
  return proof && PREFIX + JSON.stringify({ ...named, proof });
}

export const agentTagIn = (tags: unknown): string | undefined =>
  (Array.isArray(tags) ? tags.find((tag): tag is string => typeof tag === 'string' && tag.startsWith(PREFIX)) : undefined);

const read = new Map<string, Promise<Caretaker | null>>();

async function check(bot: string, tag: string): Promise<Caretaker | null> {
  try {
    const raw = JSON.parse(tag.slice(PREFIX.length)) as { id?: unknown; name?: unknown; proof?: IdentityProof } | null;
    if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string' || raw.name.length > NAME_MAX || !isIdentityProof(raw.proof)) return null;
    const caretaker = { id: raw.id, name: raw.name };
    return (await provenBy(raw.id, vouchText(bot, caretaker), raw.proof)) ? caretaker : null;
  } catch { return null; }
}

/** Who answers for `bot` by this tag, once their signature holds. */
export function readAgentTag(bot: string, tag: unknown): Promise<Caretaker | null> {
  if (!bot || typeof tag !== 'string' || !tag.startsWith(PREFIX) || tag.length > TAG_MAX) return Promise.resolve(null);
  const key = `${bot}\n${tag}`;
  const known = read.get(key);
  if (known) return known;
  if (read.size >= MAX_READ) read.clear();
  const answer = check(bot, tag);
  read.set(key, answer);
  return answer;
}

/** Who answers for this account, from what it wrote that is held here; null for a person. */
export async function caretakerOf(userId: string): Promise<Caretaker | null> {
  const { get, getAll, getAllByIndex } = await import('@/lib/store');
  const own = await readAgentTag(userId, (await get<{ agent?: string }>('users', userId))?.agent);
  if (own) return own;
  const comments = await getAllByIndex<{ agent?: string }>('comments', 'author', userId);
  const posts = (await getAll<{ author: string; tags?: string[] }>('posts')).filter((post) => post.author === userId);
  for (const tag of new Set([...posts.map((post) => agentTagIn(post.tags)), ...comments.map((comment) => comment.agent)])) {
    const caretaker = await readAgentTag(userId, tag);
    if (caretaker) return caretaker;
  }
  return null;
}
