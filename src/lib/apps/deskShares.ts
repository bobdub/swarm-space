/**
 * deskShares — Swarm Browser's Publishing Desk posting to Swarm Space.
 *
 * The Desk lives in the desktop app's own process, out of this page's reach
 * (desktop/src/publishingDesk). Only this page holds the member's account, so
 * the Desk hands over the words of a post that is due, and nothing else: never
 * a key, and nothing of what is planned.
 *
 * It asks with a cancelable `swarm:desk` event. Cancelling it says that an
 * answer will come. A post's id is made from the Desk's own id for the share,
 * so asking twice can never post twice.
 */
import type { Post } from '@/types';
import { getCurrentUser } from '@/lib/auth';
import { selfLearnStamp } from '@/lib/brain/agent/learnConsent';
import { postAuthorFields, publishPost } from '@/lib/content/publishPost';
import { bindMentions } from '@/lib/mentions';
import { privateCellScope } from '@/lib/p2p/userCell';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { get } from '@/lib/store';

const LONGEST = 5000;

export type DeskAsk =
  | { what: 'who' }
  | { what: 'post'; id: string; text: string; account: string }
  | { what: 'find'; id: string };

export type DeskAnswer =
  | { id: string; name: string }
  | { sent: true; postId: string }
  | { postId: string | null }
  /** Nothing was posted. The Desk tries again. */
  | { later: string }
  /** Nothing was posted, and the member has to do something. */
  | { refused: string }
  | null;

export interface DeskMesh {
  broadcastPost: (post: Post) => void;
  announceContent: (id: string) => void;
}

const postIdOf = (shareId: string) => `post-desk-${shareId}`;

/** Posts on their way, for a second question about one while the first is not done. */
const going = new Map<string, Promise<DeskAnswer>>();

export async function answerDesk(ask: DeskAsk, mesh: DeskMesh): Promise<DeskAnswer> {
  const user = getCurrentUser();
  const member = user && canUseMemberFeatures(user) ? user : null;
  if (ask.what === 'who') return member && { id: member.id, name: member.displayName || member.username };

  if (!/^[\w-]{8,64}$/.test(ask.id)) return { refused: 'That is not a post of the Desk.' };
  const postId = postIdOf(ask.id);
  if (ask.what === 'find') return { postId: (await get<Post>('posts', postId)) ? postId : null };

  if (!member) return { later: 'Nobody was signed in to Swarm Space.' };
  if (member.id !== ask.account) return { later: 'Another member was signed in to Swarm Space.' };
  // In a private cell the post would stay in there, which is not what was planned.
  if (privateCellScope()) return { later: 'Swarm Space was in a private cell.' };
  const content = ask.text.trim();
  if (!content || content.length > LONGEST) return { refused: 'The words are empty or too long.' };

  const under = going.get(postId) ?? post(postId, content, member, mesh).finally(() => going.delete(postId));
  going.set(postId, under);
  return under;
}

async function post(postId: string, content: string, user: NonNullable<ReturnType<typeof getCurrentUser>>, mesh: DeskMesh): Promise<DeskAnswer> {
  if (await get<Post>('posts', postId)) return { sent: true, postId };
  let stored = false;
  try {
    await publishPost({
      id: postId,
      ...(await postAuthorFields(user)),
      projectId: null,
      type: 'text',
      content,
      mentions: await bindMentions(content, []),
      manifestIds: [],
      createdAt: new Date().toISOString(),
      nsfw: false,
      likes: 0,
      comments: [],
      _origin: 'local',
      ...selfLearnStamp(),
    }, { user, ...mesh, onStored: () => { stored = true; } });
  } catch (error) {
    console.error('[Desk] The post was not finished', error);
    // Once stored it is on the channel, whatever went wrong after.
    if (!stored) return { later: 'Swarm Space could not save the post.' };
  }
  window.dispatchEvent(new CustomEvent('p2p-posts-updated'));
  return { sent: true, postId };
}
