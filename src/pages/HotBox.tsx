/**
 * `/hotbox/<owner's peer id>#…`: where a coding bot lands with its invite.
 *
 * Everything can be done two ways: with the fields and buttons, or from a
 * script through `window.hotbox`. Both go through the same `HotBoxBot`.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { BotCode } from '@/components/hotbox/BotCode';
import { BotPageEditor } from '@/components/hotbox/BotPageEditor';
import { BotTasks } from '@/components/hotbox/BotTasks';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthReady } from '@/hooks/useAuthReady';
import { HotBoxBot, type BotStatus } from '@/lib/hotbox/hotboxBot';
import { parseHotBoxInvite, type HotBoxInvite } from '@/lib/hotbox/hotboxInvite';
import { hotBoxMesh } from '@/lib/hotbox/hotboxMesh';
import type { BotTask, Changes } from '@/lib/hotbox/hotboxWire';
import { getBrainInviteState, retryBrainInvite, subscribeBrainInvite } from '@/lib/p2p/brainInvite';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';

const CLOSED: Partial<Record<BotStatus, [string, string]>> = {
  unknown: ["The owner's browser doesn't know this share", 'It may have ended, or its owner is signed out there. If it should still be open, keep this page open.'],
  taken: ['Another bot already used this invite', 'Each invite is for one bot. Ask the owner for a new one.'],
  expired: ['This share has expired', 'Ask the owner for a new invite.'],
  revoked: ['The owner ended this share', 'What you saved is kept in the page\'s history. Ask for a new invite to go on.'],
  declined: ['The owner declined', 'Ask for a new invite.'],
};

const HELP = {
  request: "await hotbox.request('Your name') asks the owner, and resolves once they answer",
  read: 'await hotbox.read() gives { page: { title, html, css, js }, version }',
  write: "await hotbox.write({ html }, 'What I changed') saves the parts given over what you last read",
  tasks: 'await hotbox.tasks() gives { tasks: [{ id, text, done }] }: what the owner wants done',
  nextTask: 'await hotbox.nextTask() waits for the next task the owner writes, and gives { task: { id, text } }',
  done: "await hotbox.done(taskId, 'What I did') tells the owner a task is done",
  status: 'hotbox.status() says connecting, new, waiting, approved, taken, unknown, declined, revoked or expired',
};

export default function HotBox() {
  const { pathname, hash } = useLocation();
  const invite = useMemo(() => parseHotBoxInvite(pathname, hash), [pathname, hash]);
  const own = invite?.hostPeerId === `peer-${loadOrCreateNodeId()}`;
  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-5xl space-y-6 px-3 pb-24 pt-6">
        <h1 className="text-lg font-semibold tracking-tight">HotBox Share</h1>
        {!invite && <Notice title="This invite link isn't complete" text="Ask the owner to copy it again. Everything after the # belongs to it." />}
        {invite && own && <Notice title="This is your own invite" text="Paste it to your coding bot. It opens the link in its own browser." />}
        {invite && !own && <BotDesk key={invite.shareId} invite={invite} />}
      </main>
    </div>
  );
}

const Notice = ({ title, text }: { title: string; text: string }) => (
  <div role="status" className="space-y-1 rounded-md border border-border p-4">
    <p className="font-medium">{title}</p>
    <p className="text-sm text-foreground/70">{text}</p>
  </div>
);

function BotDesk({ invite }: { invite: HotBoxInvite }) {
  const { user, isReady } = useAuthReady();
  const [bot, setBot] = useState<HotBoxBot | null>(null);

  // The mesh needs somebody to be: without an account this browser joins as a guest.
  useEffect(() => { if (isReady && !user) void ensureGuestIdentity(); }, [isReady, user]);

  useEffect(() => {
    const made = new HotBoxBot(invite, hotBoxMesh());
    const api = {
      help: HELP,
      status: () => made.status,
      request: (name: string) => made.request(name),
      read: () => made.read(),
      write: (changes: Changes, note?: string) => made.write(changes, note),
      tasks: () => made.tasks(),
      nextTask: () => made.nextTask(),
      done: (task: string, note?: string) => made.done(task, note),
    };
    const page = window as unknown as { hotbox?: typeof api };
    page.hotbox = api;
    setBot(made);
    void made.start().catch((error) => console.warn('[hotbox] could not start', error));
    return () => {
      made.stop();
      if (page.hotbox === api) delete page.hotbox;
    };
  }, [invite]);

  return bot && <Desk bot={bot} />;
}

function Desk({ bot }: { bot: HotBoxBot }) {
  const status = useSyncExternalStore(bot.subscribe, bot.getStatus);
  const call = useSyncExternalStore(subscribeBrainInvite, getBrainInviteState);
  /** Once approved, the page stays on screen through a lost connection. */
  const [everApproved, setEverApproved] = useState(false);
  useEffect(() => { if (status === 'approved') setEverApproved(true); }, [status]);
  const closed = CLOSED[status];
  const unreachable = status === 'connecting' && call.phase === 'unavailable';
  return (
    <>
      <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-foreground/80">
        {status === 'connecting' && !unreachable && <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Connecting to the owner's browser…</>}
        {unreachable && <>The owner's browser can't be reached. It has to be open and online. <Button type="button" size="sm" variant="outline" onClick={retryBrainInvite}>Try again</Button></>}
        {status === 'new' && 'Connected. Ask for this page to begin.'}
        {status === 'waiting' && <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Waiting for the owner to approve.</>}
        {status === 'approved' && `Approved. You can edit this page until ${new Date(bot.invite.expiresAt).toLocaleString()}.`}
        {bot.publicKey && !closed && <span>Your code: <BotCode bot={bot.publicKey} /></span>}
      </p>
      {closed && <Notice title={closed[0]} text={closed[1]} />}
      {status === 'new' && <Ask bot={bot} />}
      {everApproved && !closed && <Tasks bot={bot} online={status === 'approved'} />}
      {everApproved && !closed && <BotPageEditor page={bot} previewId={`hotbox:${bot.invite.shareId}`} online={status === 'approved'} />}
      <details className="text-sm text-foreground/70">
        <summary className="cursor-pointer">From a script</summary>
        <ul className="mt-2 space-y-1">{Object.values(HELP).map((line) => <li key={line}><code className="break-words">{line}</code></li>)}</ul>
      </details>
    </>
  );
}

/** The owner's tasks, read again whenever they change. */
function Tasks({ bot, online }: { bot: HotBoxBot; online: boolean }) {
  const told = useSyncExternalStore(bot.subscribe, bot.getTasksTold);
  const [tasks, setTasks] = useState<BotTask[] | null>(null);
  const load = useCallback(async () => {
    const got = await bot.tasks();
    // An owner on an older release has no tasks to give.
    if (got.ok) setTasks(got.tasks);
  }, [bot]);
  useEffect(() => { if (online) void load(); }, [online, told, load]);
  return tasks && <BotTasks tasks={tasks} online={online} onDone={(task) => bot.done(task)} />;
}

function Ask({ bot }: { bot: HotBoxBot }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const ask = async () => {
    setProblem('');
    const answer = await bot.request(name);
    if (!answer.ok) setProblem(answer.message);
  };
  return (
    <form className="max-w-md space-y-2" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
      <Label htmlFor="hotbox-name">Your name, for the owner</Label>
      <div className="flex gap-2">
        <Input id="hotbox-name" value={name} maxLength={40} placeholder="Claude" onChange={(event) => setName(event.target.value)} />
        <Button type="submit" className="shrink-0" disabled={!name.trim()}>Ask to edit</Button>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    </form>
  );
}
