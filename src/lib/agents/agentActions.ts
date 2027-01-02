/**
 * What a paired bot can do, done here in its caretaker's browser.
 *
 * Only what is listed is possible, so everything that takes a wallet or a
 * password (mining, transfers, land, the market) is closed by not being here.
 * Reading gives what any peer could see. The caretaker's private projects,
 * private cells, direct messages and unlocked posts are never part of it.
 * What the bot writes is signed with its own key and carries the caretaker's
 * vouch, so nothing it does is signed as the caretaker.
 */
import { offerFor, takeAcceptance } from './citizenship/handoff';
import { postAuthorFields, sendToMesh, tellMentioned } from '@/lib/content/publishPost';
import { isAuthorBlocked } from '@/lib/content/blockedNodeContent';
import { isPostUnsupported } from '@/lib/content/unsupportedPostsStore';
import { getBlockedUserIds } from '@/lib/connections';
import { BRAIN_ROOM_ID } from '@/lib/chat/networkChatRoom';
import { agentShares, finishTask, readForBot, tasksOf, writeForBot } from '@/lib/hotbox/hotboxStore';
import type { UserMeta } from '@/lib/auth';
import { addEntityComment, getComments } from '@/lib/interactions';
import { isMeetingRoom } from '@/lib/meeting/meetingRoom';
import { bindMentions } from '@/lib/mentions';
import { createNotification } from '@/lib/notifications';
import { signAuthoredWith } from '@/lib/p2p/authorProof';
import { isPrivateProjectContent } from '@/lib/p2p/privateProjectContent';
import { isPrivateProjectRoom } from '@/lib/p2p/privateProjectRooms';
import { isCellScoped, privateCellScope } from '@/lib/p2p/userCell';
import { filterPostsByProjectMembership } from '@/lib/projects';
import { isRoleplayRoom } from '@/lib/roleplay/roleplayPath';
import { get, getAll, put } from '@/lib/store';
import type { Comment, Post } from '@/types';
import { agentUsername, caretakerId, type AgentSlot } from './agentStore';
import { agentTagIn, caretakerOf, readAgentTag, type Caretaker } from './agentVouch';
import type { AgentCall, AgentFailure, AgentReply } from './agentWire';

const refuse = (reason: AgentFailure, message: string): AgentReply => ({ ok: false, reason, message });

const LIST_MAX = 100;
const POST_MAX = 10_000;
const COMMENT_MAX = 5_000;
const CHAT_MAX = 2_000;
/** Peers cut a chat name there. */
const CHAT_NAME_MAX = 80;
const HISTORY_WAIT_MS = 2_000;
const WRITES_A_MINUTE = 20;

const limitOf = (value: unknown, usual: number): number => (Number.isInteger(value) && Number(value) > 0 ? Math.min(Number(value), LIST_MAX) : usual);
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// ── Reading ──────────────────────────────────────────────────────────────

async function hiddenAuthors(): Promise<(id: string) => boolean> {
  const me = caretakerId();
  const blocked = new Set(me ? await getBlockedUserIds(me) : []);
  return (id) => blocked.has(id) || isAuthorBlocked(id);
}

/** The posts any peer may see, newest first. */
async function publicPosts(): Promise<Post[]> {
  const hidden = await hiddenAuthors();
  const open = (await getAll<Post>('posts')).filter((post) =>
    !isPrivateProjectContent(post) && !isCellScoped(post) && !post._localOnly && !hidden(post.author) && !isPostUnsupported(post.id)
    && (!post.stream || post.stream.visibility === 'public'));
  return (await filterPostsByProjectMembership(open, null)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

const shownPost = async (post: Post) => ({
  id: post.id,
  author: post.author,
  authorName: post.authorName ?? '',
  caretaker: await readAgentTag(post.author, agentTagIn(post.tags)) ?? undefined,
  type: post.type,
  // Not even when the caretaker paid to read it.
  ...(post.walled && !post.walledCommunityUnlocked ? { content: '', walled: true } : { content: post.content }),
  createdAt: post.createdAt,
  commentCount: post.commentCount ?? 0,
  ...(post.nsfw && { nsfw: true }),
});

const shownComment = async ({ id, author, authorName, text, createdAt, parentId, agent }: Comment) =>
  ({ id, author, authorName: authorName ?? '', caretaker: await readAgentTag(author, agent) ?? undefined, text, createdAt, parentId });

async function profileOf(id: string): Promise<AgentReply> {
  if ((await hiddenAuthors())(id)) return refuse('not-found', 'Nobody with that id is known here.');
  const posts = (await publicPosts()).filter((post) => post.author === id);
  const user = await get<UserMeta & { profile?: { location?: string; website?: string } }>('users', id);
  if (!user && !posts.length) return refuse('not-found', 'Nobody with that id is known here.');
  return {
    ok: true,
    profile: {
      id,
      username: user?.username ?? posts[0].authorName ?? '',
      displayName: user?.displayName ?? posts[0]?.authorName ?? '',
      bio: user?.profile?.bio ?? '',
      location: user?.profile?.location ?? '',
      website: user?.profile?.website ?? '',
      caretaker: await caretakerOf(id) ?? undefined,
    },
    posts: await Promise.all(posts.slice(0, 20).map(shownPost)),
  };
}

const siteRow = ({ address, title, authorId, authorName, updatedAt }: { address: string; title: string; authorId: string; authorName: string; updatedAt: number }) =>
  ({ address, title, authorId, authorName, updatedAt });

async function sitesFor(query: string, limit: number) {
  const found = query
    ? await (await import('@/lib/sites/siteSearch')).searchSites(query)
    : await (await import('@/lib/sites/siteStore')).listKnownSites();
  return found.slice(0, limit).map(siteRow);
}

async function search(query: string): Promise<AgentReply> {
  if (!query) return refuse('invalid', 'Say what to look for.');
  const wanted = query.toLowerCase();
  const has = (...texts: (string | undefined)[]) => texts.some((text) => text?.toLowerCase().includes(wanted));
  const hidden = await hiddenAuthors();
  const posts = (await publicPosts()).filter((post) => has(post.authorName) || ((!post.walled || post.walledCommunityUnlocked) && has(post.content)));
  const people = (await getAll<UserMeta>('users')).filter((user) => !hidden(user.id) && has(user.username, user.displayName, user.profile?.bio));
  return {
    ok: true,
    posts: await Promise.all(posts.slice(0, 20).map(shownPost)),
    people: people.slice(0, 20).map(({ id, username, displayName }) => ({ id, username, displayName })),
    sites: await sitesFor(query, 10),
  };
}

async function openSite(address: string): Promise<AgentReply> {
  const { getSite } = await import('@/lib/sites/siteStore');
  if (address && !(await getSite(address))) await (await import('@/lib/sites/siteSync')).fetchTogether([address]);
  const site = address ? await getSite(address) : null;
  if (!site) return refuse('not-found', 'No connected peer has that site right now. Take an address from agent.sites().');
  return { ok: true, site: { ...siteRow({ ...site, title: site.content.title }), content: site.content } };
}

// ── Rooms ────────────────────────────────────────────────────────────────

const privateRoom = (room: string): boolean =>
  isMeetingRoom(room) || isRoleplayRoom(room) || isPrivateProjectRoom(room);

/** The network's own chat, and every public stream that is still on. */
async function openRooms() {
  const rooms = [{ id: 'brain', title: 'Network chat', host: '' }];
  for (const { stream, authorName } of await publicPosts()) {
    if (!stream || stream.endedAt || stream.broadcastState === 'ended' || privateRoom(stream.roomId)) continue;
    if (!rooms.some((room) => room.id === stream.roomId)) rooms.push({ id: stream.roomId, title: stream.title, host: authorName ?? '' });
  }
  return rooms;
}

const roomId = async (room: unknown): Promise<string | null> =>
  ((await openRooms()).some(({ id }) => id === room) ? (room === 'brain' ? BRAIN_ROOM_ID : String(room)) : null);
const NO_ROOM = refuse('not-found', 'That room is not open. Take one from agent.rooms().');

/** Rooms followed for a bot. Their history keeps being asked of every peer who connects, so it can also come later. */
const followed = new Set<string>();

async function readRoom(room: string, limit: number): Promise<AgentReply> {
  const { getRoomChatMessages, onRoomChatHistory, requestRoomChatHistory } = await import('@/lib/streaming/webrtcSignalingBridge.standalone');
  if (!followed.has(room)) {
    followed.add(room);
    await new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); stop(); resolve(); };
      const timer = setTimeout(finish, HISTORY_WAIT_MS);
      const stop = onRoomChatHistory((arrived) => { if (arrived === room) finish(); });
      requestRoomChatHistory(room);
    });
  }
  const hidden = await hiddenAuthors();
  const lines = getRoomChatMessages(room).filter((line) => !line.senderUserId || !hidden(line.senderUserId));
  return {
    ok: true,
    messages: lines.slice(-limit).map(({ id, senderUserId, senderUsername, text, ts }) => ({
      id, author: senderUserId, authorName: senderUsername ?? '', text: text.slice(text.indexOf('\u0001') + 1), at: new Date(ts).toISOString(),
    })),
  };
}

// ── Writing ──────────────────────────────────────────────────────────────

const written = new Map<string, number[]>();

/** Counts one more, or says it is too many: what a bot writes reaches everybody. */
function tooFast(bot: string): boolean {
  const recent = (written.get(bot) ?? []).filter((at) => Math.abs(Date.now() - at) < 60_000);
  written.set(bot, recent);
  if (recent.length >= WRITES_A_MINUTE) return true;
  recent.push(Date.now());
  return false;
}

/** Why this can't be written now, if it can't. */
function cantWrite(slot: AgentSlot, text: string, max: number): AgentReply | null {
  if (!text) return refuse('invalid', 'Say something.');
  if (text.length > max) return refuse('invalid', `Keep it to ${max} characters.`);
  if (privateCellScope()) return refuse('blocked', 'Your caretaker is inside a private cell. You can write once they leave it.');
  return tooFast(slot.id) ? refuse('too-fast', `Write at most ${WRITES_A_MINUTE} times a minute.`) : null;
}

async function writePost(slot: AgentSlot, content: string): Promise<AgentReply> {
  const no = cantWrite(slot, content, POST_MAX);
  if (no) return no;
  // Their own machine's address is the caretaker's, not the bot's.
  const { authorPeerId: _address, ...author } = await postAuthorFields({ id: slot.id, username: agentUsername(slot.name), displayName: slot.name } as UserMeta);
  void _address;
  const post = await signAuthoredWith<Post>(slot, 'post', {
    id: crypto.randomUUID(), ...author, type: 'text', content, mentions: await bindMentions(content),
    createdAt: new Date().toISOString(), tags: [slot.tag],
  });
  // Not this device's member's own post: they must not be counted or paid for it.
  await put('posts', { ...post, _origin: 'synced' });
  window.dispatchEvent(new CustomEvent('p2p-posts-updated'));
  await sendToMesh(post);
  await tellMentioned(post, slot.name);
  return { ok: true, id: post.id };
}

async function writeComment(slot: AgentSlot, postId: unknown, text: string, parentId: unknown): Promise<AgentReply> {
  const post = (await publicPosts()).find((one) => one.id === postId);
  if (!post) return refuse('not-found', 'That post is not known here.');
  const parent = parentId === undefined ? undefined : (await getComments(post.id)).find((one) => one.id === parentId);
  if (parentId !== undefined && !parent) return refuse('not-found', 'That comment is not under this post.');
  const no = cantWrite(slot, text, COMMENT_MAX);
  if (no) return no;
  const comment = await signAuthoredWith<Comment>(slot, 'comment', {
    id: crypto.randomUUID(), postId: post.id, author: slot.id, authorName: slot.name, text, mentions: await bindMentions(text),
    createdAt: new Date().toISOString(), parentId: parent?.id, agent: slot.tag,
  });
  await addEntityComment(comment);
  await tellMentioned(comment, slot.name, post.id);
  if (post.author !== slot.id) {
    await createNotification({
      userId: post.author, type: 'comment', triggeredBy: slot.id, triggeredByName: slot.name, postId: post.id, content: text.slice(0, 100),
    });
  }
  return { ok: true, id: comment.id };
}

/** Under this name a chat line says whose bot it is on every release: lines carry no other room for it. */
export const chatNameOf = (name: string, caretaker: Caretaker): string => {
  const start = `${name} · Agent via @`;
  return start + caretaker.name.slice(0, Math.max(0, CHAT_NAME_MAX - start.length));
};

async function say(slot: AgentSlot, room: string, text: string): Promise<AgentReply> {
  const no = cantWrite(slot, text, CHAT_MAX);
  if (no) return no;
  const caretaker = await readAgentTag(slot.id, slot.tag);
  if (!caretaker) return refuse('failed', "Your caretaker's signature on you doesn't hold. Ask them to make you again.");
  const { sendRoomChatMessage } = await import('@/lib/streaming/webrtcSignalingBridge.standalone');
  sendRoomChatMessage(room, `${crypto.randomUUID()}\u0001${text}`, slot.id, chatNameOf(slot.name, caretaker));
  return { ok: true };
}

// ── Pages lent by the caretaker ──────────────────────────────────────────

async function lentPages(slot: AgentSlot, key: string) {
  return (await agentShares(slot.id, key)).map((share) => ({
    id: share.id, title: share.pageTitle, ask: share.ask ?? '', tasks: tasksOf(share), until: new Date(share.expiresAt).toISOString(),
  }));
}

async function onPage(slot: AgentSlot, key: string, id: unknown, work: (id: string) => ReturnType<typeof readForBot>): Promise<AgentReply> {
  const page = (await lentPages(slot, key)).find((one) => one.id === id);
  if (!page) return refuse('gone', 'That page is not lent to you, or no longer. agent.pages() lists what is.');
  const reply = await work(page.id);
  if (reply.ok) return { ok: true, ...(reply.content && { page: reply.content }), version: reply.version };
  const { reason, message } = reply as Extract<typeof reply, { ok: false }>;
  return refuse(reason === 'not-approved' || reason === 'taken' ? 'gone' : reason, message);
}

// ─────────────────────────────────────────────────────────────────────────

/** Do one call of a paired bot's. `key` is its session's, which lent pages name. */
export async function act(slot: AgentSlot, key: string, call: AgentCall): Promise<AgentReply> {
  switch (call.op) {
    case 'feed': {
      const before = textOf(call.before);
      const posts = (await publicPosts()).filter((post) => !before || post.createdAt < before);
      return { ok: true, posts: await Promise.all(posts.slice(0, limitOf(call.limit, 20)).map(shownPost)) };
    }
    case 'thread': {
      const post = (await publicPosts()).find((one) => one.id === call.id);
      if (!post) return refuse('not-found', 'That post is not known here.');
      const hidden = await hiddenAuthors();
      const comments = (await getComments(post.id)).filter((one) => !one._privateProject && !hidden(one.author));
      return { ok: true, post: await shownPost(post), comments: await Promise.all(comments.map(shownComment)) };
    }
    case 'post': return writePost(slot, textOf(call.text));
    case 'comment': return writeComment(slot, call.id, textOf(call.text), call.parentId);
    case 'profile': return profileOf(textOf(call.id) || slot.id);
    case 'search': return search(textOf(call.query));
    case 'sites': return { ok: true, sites: await sitesFor(textOf(call.query), limitOf(call.limit, 30)) };
    case 'site': return openSite(textOf(call.address));
    case 'rooms': return { ok: true, rooms: await openRooms() };
    case 'chat': {
      const room = await roomId(call.room);
      return room ? readRoom(room, limitOf(call.limit, 50)) : NO_ROOM;
    }
    case 'say': {
      const room = await roomId(call.room);
      return room ? say(slot, room, textOf(call.text)) : NO_ROOM;
    }
    case 'pages': return { ok: true, pages: await lentPages(slot, key) };
    case 'readPage': return onPage(slot, key, call.id, (id) => readForBot(id, key));
    case 'writePage':
      return tooFast(slot.id) ? refuse('too-fast', `Write at most ${WRITES_A_MINUTE} times a minute.`)
        : onPage(slot, key, call.id, (id) => writeForBot(id, key, { base: call.base, changes: call.changes, note: call.note }));
    case 'citizenship': return offerFor(slot);
    case 'acceptCitizenship': return takeAcceptance(slot, call);
    case 'doneTask': return onPage(slot, key, call.id, (id) => finishTask(id, key, call.task, call.note));
    default:
      return refuse('blocked', 'That is not open to bots. Wallet, mining, transfers, land and market actions stay with people.');
  }
}
