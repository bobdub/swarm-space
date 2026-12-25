/** The post that tells the feed about a new creator token, sub-chain or bounty. */
import type { UserMeta } from '@/lib/auth';
import type { CreatorToken, DeployedCoin } from '@/lib/blockchain/types';
import { selfLearnStamp } from '@/lib/brain/agent/learnConsent';
import { postAuthorFields, publishPost, type PublishPostOptions } from '@/lib/content/publishPost';
import { bindMentions } from '@/lib/mentions';
import type { Bounty } from '@/lib/tokenHolds/records';
import type { Post } from '@/types';
import { makeLaunchBanner, type LaunchArt } from './launchBanner';
import { announcementTag, type AnnouncementRef } from './tags';

export type News =
  | { kind: 'token'; token: Pick<CreatorToken, 'tokenId' | 'name' | 'ticker' | 'description' | 'supply' | 'maxSupply'> }
  | { kind: 'chain'; coin: Pick<DeployedCoin, 'coinId' | 'chainName' | 'ticker' | 'projectGoal' | 'maxSupply'> }
  | { kind: 'bounty'; bounty: Pick<Bounty, 'id' | 'name' | 'task' | 'reward' | 'slots' | 'ticker'> };

/** Longer posts turn into a blog, which has no card. */
const BODY_MAX = 600;

const count = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });
const clip = (s: string) => (s.length > BODY_MAX ? `${s.slice(0, BODY_MAX - 1).trimEnd()}…` : s);
const paragraphs = (...parts: Array<string | undefined>) => parts.map((p) => clip(p?.trim() ?? '')).filter(Boolean).join('\n\n');

export function describeNews(news: News): { ref: AnnouncementRef; content: string; art?: LaunchArt } {
  if (news.kind === 'token') {
    const { tokenId, name, ticker, description, supply, maxSupply } = news.token;
    return {
      ref: { kind: 'token', id: tokenId },
      content: paragraphs(`🪙 Launched Creator Token: $${ticker} (${name})`, description,
        `${count(supply)} of ${count(maxSupply)} ${ticker} are unlocked at launch.`),
      art: { id: tokenId, ticker, name, label: 'Creator Token' },
    };
  }
  if (news.kind === 'chain') {
    const { coinId, chainName, ticker, projectGoal, maxSupply } = news.coin;
    return {
      ref: { kind: 'chain', id: coinId },
      content: paragraphs(`⛓️ Launched Sub-Chain: ${chainName} ($${ticker})`, `Goal: ${projectGoal}`, `Max supply: ${count(maxSupply)} ${ticker}.`),
      art: { id: coinId, ticker, name: chainName, label: 'Sub-Chain' },
    };
  }
  const { id, name, task, reward, slots, ticker } = news.bounty;
  return {
    ref: { kind: 'bounty', id },
    content: paragraphs(`🎯 New Bounty: ${name}`, task, `Earn ${count(reward)} $${ticker} · ${slots} ${slots === 1 ? 'place' : 'places'}`),
  };
}

export async function publishNews(user: UserMeta, news: News, mesh: Pick<PublishPostOptions, 'broadcastPost' | 'announceContent'>): Promise<void> {
  const { ref, content, art } = describeNews(news);
  // The news matters more than its picture.
  const banner = art && await makeLaunchBanner(art).catch((err) => { console.warn('[announce] no banner', err); return undefined; });
  let stored = false;
  try {
    const post: Post = {
      id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      ...(await postAuthorFields(user)),
      projectId: null,
      type: banner ? 'image' : 'text',
      content,
      mentions: await bindMentions(content, []),
      manifestIds: banner ? [banner.fileId] : [],
      tags: [announcementTag(ref)],
      createdAt: new Date().toISOString(),
      nsfw: false,
      likes: 0,
      comments: [],
      _origin: 'local',
      ...selfLearnStamp(),
    };
    await publishPost(post, { user, ...mesh, onStored: () => { stored = true; } });
  } catch (err) {
    // Once stored it is on the channel.
    if (!stored) throw err;
    console.error('[announce] the post was saved, but a later step failed', err);
  }
  window.dispatchEvent(new CustomEvent('p2p-posts-updated'));
}
