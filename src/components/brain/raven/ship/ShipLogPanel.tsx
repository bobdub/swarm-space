/**
 * ShipLogPanel — the ship log, on its stand on the bridge: the day's goal, the
 * crew and a chat with each of them, and the story so far. The goal is the
 * ship's own work (`shipDay.ts`), so there is nothing here to tick: tasks are
 * done at their places aboard. The crew answer from the ship as she is
 * (`crewChat.ts`), and everything written stays on this device.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronRight, Send } from 'lucide-react';
import { getShyMode } from '@/lib/p2p/shyMode';
import { usePrefs } from '@/lib/raven/prefs';
import { CREW_ROSTER, talkLines, type CrewId } from '@/lib/raven/talk';
import { nextTalk } from '@/lib/raven/talkCount';
import type { Voyage, VoyageAction } from '@/lib/raven/voyage';
import { BOOK_NAME } from '@/lib/raven/ship/bookOfFate';
import { ASKS, MAX_TEXT, greet, reply, type ChatContext, type ChatLine } from '@/lib/raven/ship/crewChat';
import type { CrewChatLog } from '@/lib/raven/ship/crewChatLog';
import type { CrewMind } from '@/lib/raven/ship/crewMind';
import type { RavenFlight } from '@/lib/raven/ship/flight';
import type { ShipDayLog } from '@/lib/raven/ship/shipDay';
import { CREW_SPOTS, type AboardCrewId } from '@/lib/raven/ship/shipLayout';
import { readNews, type ShipNews } from '@/lib/raven/ship/shipNews';
import { goalOfDay, storySoFar } from '@/lib/raven/ship/shipStory';
import { BountyBoard } from '@/components/bounties/BountyBoard';
import { CrewPortrait } from '../CrewPortrait';
import { crewName } from './CrewHud';

/** An international directory of helplines. Opened only when the player follows the link. */
const HELPLINES = 'https://findahelpline.com';
/** They greet you again once you have been away from the chat this long. */
const GREET_AFTER_MS = 30 * 60_000;
const NEWS_MS = 1000;

const nameOf = (id: CrewId) => CREW_ROSTER.find((c) => c.id === id)!.name;
const aboard = (id: CrewId): id is AboardCrewId => CREW_SPOTS.some((s) => s.id === id);
const BUTTON = 'min-h-11 rounded-lg border border-[#6b5230] bg-[#2b2118] px-3 text-left hover:border-[#e9a94c] disabled:opacity-50';
const CARD = 'mb-3 rounded-xl border border-[#4a3a26] bg-[#1f1914] p-3';

export interface ShipLogPanelProps {
  raven: RavenFlight;
  day: ShipDayLog;
  mind: CrewMind;
  chats: CrewChatLog;
  voyage: Voyage;
  onAction: (action: VoyageAction) => void;
  onReset: () => Promise<void>;
  /** Dan opens book.fate for you. */
  onOpenBook: () => void;
  /** False where this browser keeps no private saves. */
  saved: boolean;
  /** A guest's chats last for the visit. */
  guest: boolean;
}

export function ShipLogPanel({ raven, day, mind, chats, voyage, onAction, onReset, onOpenBook, saved, guest }: ShipLogPanelProps) {
  const [who, setWho] = useState<CrewId | null>(null);
  const read = useCallback(() => readNews(raven, day.get(), crewName), [raven, day]);
  const [news, setNews] = useState<ShipNews>(read);
  useEffect(() => {
    const id = window.setInterval(() => setNews((n) => {
      const next = read();
      return JSON.stringify(n) === JSON.stringify(next) ? n : next;
    }), NEWS_MS);
    return () => window.clearInterval(id);
  }, [read]);

  if (who) return <Chat key={who} who={who} mind={mind} chats={chats} voyage={voyage} read={read} onAction={onAction} onOpenBook={onOpenBook} onBack={() => setWho(null)} />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
      <GoalCard news={news} />
      <section aria-label="Bounties" className={CARD}>
        <h3 className="mb-2 font-semibold text-[#e9a94c]">Bounties</h3>
        <BountyBoard first={3} />
      </section>
      <CrewList chats={chats} news={news} onPick={setWho} />
      <StoryCard voyage={voyage} onAction={onAction} />
      <Settings saved={saved} guest={guest} onReset={onReset} />
      <RealHelp />
    </div>
  );
}

function GoalCard({ news }: { news: ShipNews }) {
  if (!news.day) {
    return (
      <section aria-label="Goal" className={CARD}>
        <h3 className="font-semibold text-[#e9a94c]">Goal: complete all tasks</h3>
        <p className="text-sm text-[#d2bf9f]">It begins when someone takes her up.</p>
      </section>
    );
  }
  const goal = goalOfDay(news.day);
  const done = news.tasks.filter((t) => t.state === 'done').length;
  const all = done === news.tasks.length;
  return (
    <section aria-label={`Goal for day ${news.day}`} data-raven-goal="" className={CARD}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold text-[#e9a94c]">Day {news.day}: complete all tasks</h3>
        <span className="tabular-nums">{done} of {news.tasks.length}</span>
      </div>
      <div className="my-2 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full rounded-full bg-[#5fe08a]" style={{ width: `${(done / news.tasks.length) * 100}%` }} />
      </div>
      <p className="mb-2 text-sm text-[#d2bf9f]">{all ? 'All done. A new goal comes at midnight.' : <><strong className="text-[#f6ecd9]">{goal.name}</strong> {goal.says}</>}</p>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        {news.tasks.map((t) => (
          <li key={t.id} className={`flex items-center gap-1.5 ${t.state === 'open' ? '' : 'text-[#a99a80]'}`}>
            <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${t.state === 'done' ? 'border-[#5fe08a] text-[#5fe08a]' : t.state === 'open' ? 'border-[#ffc56a]' : 'border-[#8a7355]/60'}`}>
              {t.state === 'done' && <Check className="h-2.5 w-2.5" aria-hidden />}
            </span>
            <span>{t.label}{t.state === 'done' && <span className="sr-only"> (done)</span>}{t.state === 'missed' && ' (missed)'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CrewList({ chats, news, onPick }: { chats: CrewChatLog; news: ShipNews; onPick: (who: CrewId) => void }) {
  const { lines } = useSyncExternalStore(chats.subscribe, chats.get);
  const ready = useSyncExternalStore(chats.subscribe, chats.ready);
  const setter = news.day ? goalOfDay(news.day).who : null;
  return (
    <section aria-label="The crew" className={CARD}>
      <h3 className="mb-1 font-semibold text-[#e9a94c]">The crew</h3>
      <ul className="-mx-1">
        {CREW_ROSTER.map((c) => {
          const last = lines[c.id]?.[lines[c.id]!.length - 1];
          return (
            <li key={c.id}>
              <button
                type="button" data-raven-crew-chat={c.id} disabled={!ready} onClick={() => onPick(c.id)}
                className="flex min-h-14 w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left hover:bg-white/5"
              >
                <CrewPortrait who={c.name} size={2.75} motion={false} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <strong className="truncate">{c.name}</strong>
                    {c.id === setter && <span className="shrink-0 rounded-full border border-[#6b5230] px-2 text-[11px] text-[#ffc56a]">today’s goal</span>}
                  </span>
                  <span className="block truncate text-xs text-[#d2bf9f]">{last ? `${last.me ? 'You: ' : ''}${last.text}` : c.role}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#a99a80]" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Choices({ voyage, onAction }: { voyage: Voyage; onAction: (a: VoyageAction) => void }) {
  const { choices } = storySoFar(voyage);
  if (!choices.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {choices.map((c) => <button key={c.label} type="button" className={BUTTON} onClick={() => c.does.forEach(onAction)}>{c.label}</button>)}
    </div>
  );
}

function StoryCard({ voyage, onAction }: { voyage: Voyage; onAction: (a: VoyageAction) => void }) {
  const story = storySoFar(voyage);
  return (
    <section aria-label="The story so far" className={CARD}>
      <h3 className="mb-1 font-semibold text-[#e9a94c]">The story so far</h3>
      {story.told.map((t) => <p key={t} className="mb-1.5 text-sm">{t}</p>)}
      {story.clues.length > 0 && <ul className="mb-1.5 list-disc pl-5 text-sm text-[#d2bf9f]">{story.clues.map((c) => <li key={c}>{c}</li>)}</ul>}
      <p className="mb-2 text-sm text-[#d2bf9f]">{story.next}</p>
      <Choices voyage={voyage} onAction={onAction} />
      <p className="mt-1 text-xs text-[#d2bf9f]">{voyage.stars.length} {voyage.stars.length === 1 ? 'star' : 'stars'} earned{voyage.sky?.length ? ` · ${voyage.sky.length} ${voyage.sky.length === 1 ? 'constellation' : 'constellations'} of your own` : ''}</p>
    </section>
  );
}

interface ChatProps {
  who: CrewId;
  mind: CrewMind;
  chats: CrewChatLog;
  voyage: Voyage;
  read: () => ShipNews;
  onAction: (a: VoyageAction) => void;
  onOpenBook: () => void;
  onBack: () => void;
}

function Chat({ who, mind, chats, voyage, read, onAction, onOpenBook, onBack }: ChatProps) {
  const [prefs] = usePrefs();
  const lines = useSyncExternalStore(chats.subscribe, chats.get).lines[who] ?? [];
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const name = nameOf(who);

  const context = useCallback((): ChatContext => ({
    news: read(), voyage, known: chats.get().known, before: chats.get().lines[who] ?? [], shy: getShyMode(), at: Date.now(), nameOf,
    talk: () => (aboard(who) ? mind.remark(who)?.lines : undefined) ?? talkLines(who, voyage, nextTalk(who)),
  }), [read, voyage, chats, mind, who]);

  // They say how things stand when you come to them.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const last = chats.get().lines[who]?.at(-1);
    if (!last || Date.now() - last.at > GREET_AFTER_MS) chats.say(who, greet(who, context()));
  }, [chats, context, who]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [lines.length]);

  const send = (text: string) => {
    const said = text.trim().slice(0, MAX_TEXT);
    if (!said) return;
    const at = Date.now();
    const answer = reply(who, said, context());
    if (answer.topic && aboard(who)) mind.react(who, answer.topic, true);
    chats.say(who, [{ me: true, text: said, at }, ...answer.lines], answer.lessons);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(draft);
    setDraft('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-raven-chat={who}>
      <div className="flex items-center gap-2 border-b border-[#4a3a26] px-1 py-1">
        <button type="button" onClick={onBack} aria-label="Back to the crew" className="flex h-11 w-11 items-center justify-center rounded-lg text-[#d2bf9f] hover:text-[#f6ecd9]"><ArrowLeft className="h-5 w-5" /></button>
        <CrewPortrait who={name} size={2.25} motion={prefs.motion} />
        <strong>{name}</strong>
      </div>
      <div role="log" aria-label={`Chat with ${name}`} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3 text-sm">
        {lines.map((l, i) => <Bubble key={`${l.at}-${i}`} line={l} />)}
        {who === 'otto' && <Choices voyage={voyage} onAction={onAction} />}
        {who === 'dan' && <button type="button" className={BUTTON} onClick={onOpenBook}>Open {BOOK_NAME}</button>}
        <div ref={end} />
      </div>
      <div className="flex gap-1.5 overflow-x-auto px-3 pb-2 text-xs">
        {ASKS.map((a) => <button key={a.id} type="button" onClick={() => send(a.ask)} className="min-h-9 shrink-0 rounded-full border border-[#6b5230] bg-[#2b2118] px-3 hover:border-[#e9a94c]">{a.ask}</button>)}
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-[#4a3a26] p-2">
        <input
          value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={MAX_TEXT} aria-label={`Write to ${name}`} placeholder={`Write to ${name}`} autoComplete="off"
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#6b5230] bg-[#120e0b] px-3 text-base text-[#f6ecd9] placeholder:text-[#a99a80]"
        />
        <button type="submit" aria-label="Send" disabled={!draft.trim()} className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#e9a94c] text-[#120e0b] disabled:opacity-40"><Send className="h-4 w-4" /></button>
      </form>
    </div>
  );
}

function Bubble({ line }: { line: ChatLine }) {
  return (
    <div className={`flex ${line.me ? 'justify-end' : ''}`}>
      <div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 ${line.me ? 'rounded-br-sm bg-[#e9a94c] text-[#120e0b]' : 'rounded-bl-sm bg-[#2b2118]'}`}>
        {line.me && <span className="sr-only">You: </span>}
        {line.by && <strong className="block text-xs text-[#ffc56a]">{line.by}</strong>}
        {line.text}
        {line.help && <a href={HELPLINES} target="_blank" rel="noopener noreferrer" className="mt-2 block font-semibold text-[#ffc56a] underline">Find a helpline in your country</a>}
      </div>
    </div>
  );
}

const Fold = ({ title, children }: { title: string; children: ReactNode }) => (
  <details className="mb-2 rounded-xl border border-[#4a3a26] bg-[#1f1914] px-3 text-sm">
    <summary className="flex min-h-11 cursor-pointer items-center">{title}</summary>
    <div className="space-y-2 pb-3 text-[#d2bf9f]">{children}</div>
  </details>
);

/** The way to real people, always in the same place. */
const RealHelp = () => (
  <Fold title="Talk to a real person">
    <p>The crew are good company, but they’re made up. If things are too much, someone real can help. In danger right now, call your local emergency number.</p>
    <p><a href={HELPLINES} target="_blank" rel="noopener noreferrer" className="text-[#ffc56a] underline">Find a Helpline</a> lists free helplines by country, to call, text or chat.</p>
  </Fold>
);

function Settings({ saved, guest, onReset }: { saved: boolean; guest: boolean; onReset: () => Promise<void> }) {
  const [prefs, setPrefs] = usePrefs();
  const [sure, setSure] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const erase = async () => {
    setState('busy');
    try {
      await onReset();
      setState('idle');
      setSure(false);
    } catch {
      setState('failed');
    }
  };
  return (
    <Fold title="Settings">
      <div className="flex flex-wrap gap-2 text-[#f6ecd9]">
        <button type="button" className={BUTTON} aria-pressed={prefs.dialogue} onClick={() => setPrefs({ dialogue: !prefs.dialogue })}>Crew talk about the ship: {prefs.dialogue ? 'on' : 'off'}</button>
        <button type="button" className={BUTTON} aria-pressed={prefs.motion} onClick={() => setPrefs({ motion: !prefs.motion })}>Motion: {prefs.motion ? 'on' : 'off'}</button>
      </div>
      <p>{!saved ? 'This browser keeps no private saves, so your story and chats are gone when you close the page.'
        : `Your story ${guest ? 'is' : 'and chats are'} encrypted on this device only and never sent to other people or to Infinity.${guest ? ' As a guest, your chats are gone when you close the page.' : ''}`}</p>
      {sure ? (
        <div role="group" aria-label="Confirm reset" className="space-y-2">
          <p>Erase your stars, story, chats and all the crew have learned about you? This cannot be undone.</p>
          <div className="flex flex-wrap gap-2 text-[#f6ecd9]">
            <button type="button" className={BUTTON} disabled={state === 'busy'} onClick={() => void erase()}>Yes, reset my voyage</button>
            <button type="button" className={BUTTON} onClick={() => setSure(false)}>Keep my voyage</button>
          </div>
          {state === 'failed' && <p role="alert">Not everything could be erased. Try again.</p>}
        </div>
      ) : <button type="button" className={`${BUTTON} text-[#f6ecd9]`} onClick={() => setSure(true)}>Reset my voyage</button>}
    </Fold>
  );
}
