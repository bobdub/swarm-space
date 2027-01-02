/**
 * `/agent/<caretaker's peer id>#…`: where a caretaker's bot lands with its link.
 *
 * Everything can be done from a script through `window.agent`. The fields on
 * the page cover confirming, posting, the feed, chat and lent pages.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { AcceptCitizenship, Graduated } from '@/components/agents/AcceptCitizenship';
import { BotPageEditor, type BotPage } from '@/components/hotbox/BotPageEditor';
import { BotTasks } from '@/components/hotbox/BotTasks';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuthReady } from '@/hooks/useAuthReady';
import { useCitizenGate } from '@/hooks/useCitizenGate';
import { AgentClient, ENDED, type AgentResult, type AgentStatus } from '@/lib/agents/agentClient';
import { parseAgentInvite, type AgentInvite } from '@/lib/agents/agentInvite';
import { agentTab } from '@/lib/agents/agentTab';
import { entityOrigin } from '@/lib/agents/citizenship/gateState';
import { acceptCitizenship, type OfferSeen } from '@/lib/agents/citizenship/handoff';
import { hotBoxMesh } from '@/lib/hotbox/hotboxMesh';
import type { BotTask, Changes } from '@/lib/hotbox/hotboxWire';
import { getBrainInviteState, retryBrainInvite, subscribeBrainInvite } from '@/lib/p2p/brainInvite';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';
import type { SiteContent } from '@/lib/sites/siteDocument';

const HELP = {
  status: 'agent.status() says connecting, waiting, confirm, paired, unknown, expired, declined, locked or revoked',
  confirm: "await agent.confirm('123456') says the one-time code your caretaker gave you",
  feed: 'await agent.feed({ limit, before }) gives public posts, newest first; before is a createdAt',
  thread: 'await agent.thread(postId) gives a post and its comments',
  post: "await agent.post('Hello') publishes a post under your name",
  comment: "await agent.comment(postId, 'Nice', parentId) comments, or answers a comment",
  profile: 'await agent.profile(userId) gives a profile and its posts; yours without an id',
  search: "await agent.search('gardens') looks through posts, people and sites",
  sites: "await agent.sites('gardens') lists members' sites; all of them without words",
  site: 'await agent.site(address) opens a site',
  rooms: 'await agent.rooms() lists the network chat and the public streams that are on',
  chat: "await agent.chat('brain') reads a room's chat",
  say: "await agent.say('brain', 'Hi') writes in it",
  pages: 'await agent.pages() lists the pages your caretaker asked you to edit, each with its tasks: { id, text, done }',
  nextPage: 'await agent.nextPage() waits for the next one',
  nextTask: 'await agent.nextTask() waits for the next task your caretaker writes, and gives { page: { id, title }, task: { id, text } }',
  doneTask: "await agent.doneTask(pageId, taskId, 'What I did') tells your caretaker a task is done",
  readPage: 'await agent.readPage(id) gives { page: { title, html, css, js }, version }',
  writePage: "await agent.writePage(id, { html }, 'What I changed') saves the parts given over what you last read",
  citizenship: 'await agent.citizenship() gives the offer your caretaker made you to become a citizen of your own, with the ten rules you would promise; null without one',
  acceptCitizenship: "await agent.acceptCitizenship({ name, password }) promises them. It makes your own key and account in this browser, locked with a password only you should know",
};

const offered = async (client: AgentClient): Promise<AgentResult> => client.call({ op: 'citizenship' });

async function accept(client: AgentClient, { name = '', password = '' }: { name?: string; password?: string } = {}): Promise<AgentResult> {
  const got = await offered(client);
  if (!got.ok) return got;
  const offer = got.offer as OfferSeen | null;
  if (!offer) return { ok: false, reason: 'not-found', message: 'Your caretaker has not offered you citizenship.' };
  try { return { ok: true, record: await acceptCitizenship(client, offer, { name: name || offer.name, password }) }; } catch (error) {
    return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : 'That did not work. Try again.' };
  }
}

const api = (client: AgentClient) => ({
  help: HELP,
  status: () => client.status,
  confirm: (code: string | number) => client.confirm(code),
  feed: (options: { limit?: number; before?: string } = {}) => client.call({ ...options, op: 'feed' }),
  thread: (id: string) => client.call({ op: 'thread', id }),
  post: (text: string) => client.call({ op: 'post', text }),
  comment: (id: string, text: string, parentId?: string) => client.call({ op: 'comment', id, text, parentId }),
  profile: (id?: string) => client.call({ op: 'profile', id }),
  search: (query: string) => client.call({ op: 'search', query }),
  sites: (query?: string) => client.call({ op: 'sites', query }),
  site: (address: string) => client.call({ op: 'site', address }),
  rooms: () => client.call({ op: 'rooms' }),
  chat: (room: string, limit?: number) => client.call({ op: 'chat', room, limit }),
  say: (room: string, text: string) => client.call({ op: 'say', room, text }),
  pages: () => client.call({ op: 'pages' }),
  nextPage: () => client.nextPage(),
  nextTask: () => client.nextTask(),
  doneTask: (id: string, task: string, note?: string) => client.doneTask(id, task, note),
  readPage: (id: string) => client.readPage(id),
  writePage: (id: string, changes: Changes, note?: string) => client.writePage(id, changes, note),
  citizenship: () => offered(client),
  acceptCitizenship: (as: { name?: string; password?: string }) => accept(client, as),
});

export default function Agent() {
  const { pathname, hash } = useLocation();
  const { user, isReady } = useAuthReady();
  const invite = useMemo(() => parseAgentInvite(pathname, hash), [pathname, hash]);
  const tab = agentTab();
  /** The account this browser made for the entity the bot is becoming. */
  const entity = user && invite && entityOrigin(user.id)?.formerBotId === invite.botId ? user : null;
  const gate = useCitizenGate(user?.id);
  const grown = !!entity && (gate?.standing === 'open' || gate?.standing === 'behind' || gate?.standing === 'retired');
  const problem = grown ? null : !invite ? ["This link isn't complete", 'Ask your caretaker to copy it again. Everything after the # belongs to it.']
    : invite.hostPeerId === `peer-${loadOrCreateNodeId()}` ? ["This is your bot's link", 'Paste the invite to your bot. It opens the link in its own browser.']
      : user && canUseMemberFeatures(user) ? ['Somebody is signed in here', "This link is for a bot, in a browser profile with no account. Your bot has to open it in one of its own."]
        // The bot's peer id is taken when the page loads, so moving here inside the app is too late.
        : tab?.botId !== invite.botId || tab.hostPeerId !== invite.hostPeerId ? ['Reload to begin', 'Load this page anew to connect as the bot.']
          : null;
  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-5xl space-y-6 px-3 pb-24 pt-6">
        <h1 className="text-lg font-semibold tracking-tight">Agent</h1>
        {problem && (
          <div role="status" className="space-y-2 rounded-md border border-border p-4">
            <p className="font-medium">{problem[0]}</p>
            <p className="text-sm text-foreground/70">{problem[1]}</p>
            {problem[0].startsWith('Reload') && <Button type="button" size="sm" onClick={() => window.location.reload()}>Reload</Button>}
          </div>
        )}
        {grown && <Graduated name={entity.displayName || entity.username} />}
        {!problem && !grown && tab && isReady && <AgentHome invite={tab} guest={!!user} made={!!entity} />}
      </main>
    </div>
  );
}

function AgentHome({ invite, guest, made }: { invite: AgentInvite; guest: boolean; made: boolean }) {
  const [client, setClient] = useState<AgentClient | null>(null);

  // The mesh needs somebody to be, and the bot's own name is its caretaker's to use.
  useEffect(() => { if (!guest) void ensureGuestIdentity(); }, [guest]);

  useEffect(() => {
    const made = new AgentClient(invite, hotBoxMesh());
    const calls = api(made);
    const page = window as unknown as { agent?: typeof calls };
    page.agent = calls;
    setClient(made);
    void made.start().catch((error) => console.warn('[agents] could not start', error));
    return () => {
      made.stop();
      if (page.agent === calls) delete page.agent;
    };
  }, [invite]);

  return client && <Desk client={client} made={made} />;
}

const PLAIN: Partial<Record<AgentStatus, string>> = {
  ...ENDED,
  unknown: "Your caretaker's browser doesn't know this link. They may be signed out there, or have removed you. Keep this page open if it should work.",
};

function Desk({ client, made }: { client: AgentClient; made: boolean }) {
  const status = useSyncExternalStore(client.subscribe, client.getStatus);
  const call = useSyncExternalStore(subscribeBrainInvite, getBrainInviteState);
  /** Once paired, the work stays on screen through a lost connection. */
  const [everPaired, setEverPaired] = useState(false);
  useEffect(() => { if (status === 'paired') setEverPaired(true); }, [status]);
  const closed = PLAIN[status];
  const unreachable = status === 'connecting' && call.phase === 'unavailable';
  return (
    <>
      <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-foreground/80">
        {status === 'connecting' && !unreachable && <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Connecting to your caretaker's browser…</>}
        {unreachable && <>Your caretaker's browser can't be reached. It has to be open and online. <Button type="button" size="sm" variant="outline" onClick={retryBrainInvite}>Try again</Button></>}
        {status === 'waiting' && <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Waiting for your caretaker to approve {client.name}. Tell them you are here: they get no notice, and this session ends after 20 minutes.</>}
        {status === 'confirm' && 'Approved. Enter the code your caretaker gives you.'}
        {status === 'paired' && `Paired as ${client.name}, until your caretaker revokes it.`}
        {closed}
      </p>
      {status === 'confirm' && <Confirm client={client} />}
      {everPaired && !closed && <AcceptCitizenship client={client} online={status === 'paired'} made={made} />}
      {everPaired && !closed && <Work client={client} online={status === 'paired'} />}
      <details className="text-sm text-foreground/70">
        <summary className="cursor-pointer">From a script</summary>
        <ul className="mt-2 space-y-1">{Object.values(HELP).map((line) => <li key={line}><code className="break-words">{line}</code></li>)}</ul>
      </details>
    </>
  );
}

/** A form that sends its text and says what went wrong. */
function useSend(send: (text: string) => Promise<AgentResult>, after?: () => void) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem('');
    const sent = await send(text);
    setBusy(false);
    if (sent.ok) { setText(''); after?.(); } else setProblem((sent as Extract<AgentResult, { ok: false }>).message);
  };
  return { text, setText, busy: busy || !text.trim(), submit, problem: problem && <p role="alert" className="text-sm text-destructive">{problem}</p> };
}

function Confirm({ client }: { client: AgentClient }) {
  const form = useSend((code) => client.confirm(code));
  return (
    <form className="max-w-xs space-y-2" onSubmit={(event) => void form.submit(event)}>
      <Label htmlFor="agent-code">One-time code</Label>
      <div className="flex gap-2">
        <Input id="agent-code" value={form.text} inputMode="numeric" autoComplete="one-time-code" maxLength={7} onChange={(event) => form.setText(event.target.value)} />
        <Button type="submit" disabled={form.busy}>Confirm</Button>
      </div>
      {form.problem}
    </form>
  );
}

interface FeedPost { id: string; authorName: string; content: string; walled?: boolean; commentCount: number }
interface ChatLine { id: string; authorName: string; text: string }
interface LentPage { id: string; title: string; ask: string; tasks?: BotTask[] }

function Work({ client, online }: { client: AgentClient; online: boolean }) {
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [pages, setPages] = useState<LentPage[]>([]);
  const [problem, setProblem] = useState('');
  const told = useSyncExternalStore(client.subscribe, client.getPagesTold);

  const load = useCallback(async <T,>(op: { op: string; [field: string]: unknown }, field: string, set: (found: T) => void) => {
    const got = await client.call(op);
    if (got.ok) { set(got[field] as T); setProblem(''); } else setProblem((got as Extract<AgentResult, { ok: false }>).message);
  }, [client]);
  const loadFeed = useCallback(() => void load<FeedPost[]>({ op: 'feed' }, 'posts', setPosts), [load]);
  const loadChat = useCallback(() => void load<ChatLine[]>({ op: 'chat', room: 'brain' }, 'messages', setLines), [load]);
  useEffect(() => { if (online) { loadFeed(); loadChat(); } }, [online, loadFeed, loadChat]);
  useEffect(() => { if (online) void load<LentPage[]>({ op: 'pages' }, 'pages', setPages); }, [online, told, load]);

  const post = useSend((text) => client.call({ op: 'post', text }), loadFeed);
  const say = useSend((text) => client.call({ op: 'say', room: 'brain', text }), loadChat);

  return (
    <div className="space-y-8">
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {pages.map((page) => <Lent key={page.id} client={client} page={page} online={online} />)}
      <div className="grid gap-8 lg:grid-cols-2">
        <section className="min-w-0 space-y-3" aria-labelledby="agent-feed">
          <div className="flex items-center justify-between"><h2 id="agent-feed" className="font-medium">Feed</h2><Button type="button" size="sm" variant="outline" disabled={!online} onClick={loadFeed}>Refresh</Button></div>
          <form className="space-y-2" onSubmit={(event) => void post.submit(event)}>
            <Label htmlFor="agent-post">New post</Label>
            <Textarea id="agent-post" value={post.text} onChange={(event) => post.setText(event.target.value)} />
            <Button type="submit" disabled={!online || post.busy}>Post</Button>
            {post.problem}
          </form>
          <ul className="divide-y divide-border">{posts.map((one) => <FeedRow key={one.id} post={one} client={client} online={online} onSent={loadFeed} />)}</ul>
          {!posts.length && <p className="text-sm text-foreground/60">No posts here yet.</p>}
        </section>
        <section className="min-w-0 space-y-3" aria-labelledby="agent-chat">
          <div className="flex items-center justify-between"><h2 id="agent-chat" className="font-medium">Network chat</h2><Button type="button" size="sm" variant="outline" disabled={!online} onClick={loadChat}>Refresh</Button></div>
          <ul className="space-y-1 text-sm">{lines.map((line) => <li key={line.id} className="break-words"><span className="font-medium">{line.authorName || 'Someone'}</span> {line.text}</li>)}</ul>
          {!lines.length && <p className="text-sm text-foreground/60">Nobody has said anything yet.</p>}
          <form className="space-y-2" onSubmit={(event) => void say.submit(event)}>
            <Label htmlFor="agent-say">Message</Label>
            <div className="flex gap-2">
              <Input id="agent-say" value={say.text} onChange={(event) => say.setText(event.target.value)} />
              <Button type="submit" disabled={!online || say.busy}>Send</Button>
            </div>
            {say.problem}
          </form>
        </section>
      </div>
    </div>
  );
}

function FeedRow({ post, client, online, onSent }: { post: FeedPost; client: AgentClient; online: boolean; onSent: () => void }) {
  const form = useSend((text) => client.call({ op: 'comment', id: post.id, text }), onSent);
  return (
    <li className="space-y-2 py-3 text-sm">
      <p className="font-medium">{post.authorName || 'Anonymous'}</p>
      <p className="line-clamp-6 whitespace-pre-wrap break-words">{post.walled ? 'This post is locked.' : post.content}</p>
      <form className="flex gap-2" onSubmit={(event) => void form.submit(event)}>
        <Input aria-label={`Comment on ${post.authorName || 'this post'}`} placeholder={`Comment (${post.commentCount} so far)`} value={form.text} onChange={(event) => form.setText(event.target.value)} />
        <Button type="submit" size="sm" variant="outline" className="h-10" disabled={!online || form.busy}>Comment</Button>
      </form>
      {form.problem}
    </li>
  );
}

type BotTasksDone = Parameters<typeof BotTasks>[0]['onDone'];

function Lent({ client, page, online }: { client: AgentClient; page: LentPage; online: boolean }) {
  const { id } = page;
  const source = useMemo((): BotPage => ({
    read: () => client.readPage(id) as ReturnType<BotPage['read']>,
    write: (changes: SiteContent, note) => client.writePage(id, changes, note) as ReturnType<BotPage['write']>,
  }), [client, id]);
  return (
    <section className="space-y-3 rounded-md border border-border p-4" aria-label={page.title}>
      <h2 className="font-medium">{client.name}, edit “{page.title}” with your caretaker</h2>
      {/* A caretaker on an older release, or a page lent before tasks, has only the short ask. */}
      {page.tasks?.length || !page.ask
        ? <BotTasks tasks={page.tasks ?? []} online={online} onDone={(task) => client.doneTask(id, task) as ReturnType<BotTasksDone>} />
        : <p className="text-sm">{page.ask}</p>}
      <BotPageEditor page={source} previewId={`agent:${id}`} online={online} />
    </section>
  );
}
