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
import { SitePreview } from '@/components/sites/editor/SitePreview';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuthReady } from '@/hooks/useAuthReady';
import { HotBoxBot, type BotStatus } from '@/lib/hotbox/hotboxBot';
import { parseHotBoxInvite, type HotBoxInvite } from '@/lib/hotbox/hotboxInvite';
import { hotBoxMesh } from '@/lib/hotbox/hotboxMesh';
import type { Changes } from '@/lib/hotbox/hotboxWire';
import { getBrainInviteState, retryBrainInvite, subscribeBrainInvite } from '@/lib/p2p/brainInvite';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';
import { SITE_TITLE_MAX, type SiteContent } from '@/lib/sites/siteDocument';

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
      {everApproved && !closed && <Work bot={bot} online={status === 'approved'} />}
      <details className="text-sm text-foreground/70">
        <summary className="cursor-pointer">From a script</summary>
        <ul className="mt-2 space-y-1">{Object.values(HELP).map((line) => <li key={line}><code className="break-words">{line}</code></li>)}</ul>
      </details>
    </>
  );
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

const FIELDS = [['html', 'HTML'], ['css', 'CSS'], ['js', 'JavaScript']] as const;

function Work({ bot, online }: { bot: HotBoxBot; online: boolean }) {
  const [page, setPage] = useState<SiteContent | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [word, setWord] = useState<{ text: string; bad?: boolean } | null>(null);

  const read = useCallback(async () => {
    setBusy(true);
    const got = await bot.read();
    setBusy(false);
    if (got.ok) { setPage(got.page); setWord(null); } else setWord({ text: got.message, bad: true });
  }, [bot]);
  useEffect(() => { void read(); }, [read]);

  if (!page) {
    return (
      <div className="flex items-center gap-2 text-sm">
        {word ? <><span role="alert">{word.text}</span><Button type="button" size="sm" variant="outline" onClick={() => void read()}>Read again</Button></> : 'Reading the page…'}
      </div>
    );
  }
  const save = async () => {
    setBusy(true);
    const saved = await bot.write(page, note);
    setBusy(false);
    if (saved.ok) { setNote(''); setWord({ text: "Saved to the owner's draft." }); } else setWord({ text: saved.message, bad: true });
  };
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="space-y-1">
        <Label htmlFor="hotbox-title">Title</Label>
        <Input id="hotbox-title" value={page.title} maxLength={SITE_TITLE_MAX} onChange={(event) => setPage({ ...page, title: event.target.value })} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          {FIELDS.map(([part, label]) => (
            <div key={part} className="space-y-1">
              <Label htmlFor={`hotbox-${part}`}>{label}</Label>
              <Textarea
                id={`hotbox-${part}`}
                value={page[part]}
                spellCheck={false}
                wrap="off"
                className="h-40 resize-y font-mono text-[13px] leading-relaxed"
                onChange={(event) => setPage({ ...page, [part]: event.target.value })}
              />
            </div>
          ))}
        </div>
        <div className="h-[55dvh] min-w-0 lg:h-auto lg:min-h-[24rem]"><SitePreview draftId={`hotbox:${bot.invite.shareId}`} content={page} /></div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="hotbox-note">What you changed</Label>
        <Input id="hotbox-note" value={note} maxLength={140} placeholder="Made the heading larger" onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy || !online}>Save to the page</Button>
        <Button type="button" variant="outline" disabled={busy || !online} onClick={() => void read()}>Read again</Button>
        {word && <p role={word.bad ? 'alert' : 'status'} className={word.bad ? 'text-sm text-destructive' : 'text-sm text-foreground/70'}>{word.text}</p>}
      </div>
    </form>
  );
}
