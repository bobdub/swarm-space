/** The Dragon-Master's post about a finished game, on their own channel. */
import type { UserMeta } from '@/lib/auth';
import { selfLearnStamp } from '@/lib/brain/agent/learnConsent';
import { postAuthorFields, publishPost, type PublishPostOptions } from '@/lib/content/publishPost';
import { bindMentions } from '@/lib/mentions';
import type { Post } from '@/types';

export async function publishGamePost(
  user: UserMeta,
  content: string,
  mesh: Pick<PublishPostOptions, 'broadcastPost' | 'announceContent'>,
): Promise<void> {
  let stored = false;
  try {
    const post: Post = {
      id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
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
    };
    await publishPost(post, { user, ...mesh, onStored: () => { stored = true; } });
  } catch (error) {
    console.error('[Roleplay] Failed to post the game', error);
    // Once stored it is on the channel: trying again would post it twice.
    if (!stored) throw error;
  }
  window.dispatchEvent(new CustomEvent('p2p-posts-updated'));
}
