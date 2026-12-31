/**
 * RelicScroll — a relic's poem on a scroll, in its author's own words, with
 * the way to its book on Wattpad and to its song once there is one
 * (`lib/brain/emberIsle/emberRelics.ts`). `RelicPrompt` is the button by a
 * relic, for a thumb, and the one that digs up the barkeeper's sword.
 */
import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Music, ScrollText, X } from 'lucide-react';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { EMBER_RELICS, RELIC_AUTHOR, RELIC_REACH_M, metresToRelic, poemLinks, relicOf, type EmberRelic } from '@/lib/brain/emberIsle/emberRelics';
import { closeRelic, getRelics, openRelic, setSwordDug, useRelics } from '@/lib/brain/emberIsle/relicStore';
import { selfFeet } from '@/lib/brain/emberIsle/selfFeet';
import { NO_LOOK } from '@/lib/brain/lookGuard';

const DIG_MS = 2600;
const PAPER = { background: 'linear-gradient(90deg, #d9bd84, #f3e4bd 9%, #f7ebca 50%, #f3e4bd 91%, #d9bd84)', color: '#3a2614' };
const ROLL = { background: 'linear-gradient(180deg, #8a5f33, #e2c48a 40%, #c39a5c 65%, #6d4823)' };
const LINK = 'inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5a3a1c]';
const ROUND = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-[#5a3a1c]/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5a3a1c]';

export function RelicScroll() {
  const { reading } = useRelics();
  const relic = reading ? relicOf(reading) : null;
  return relic && <Scroll key={relic.id} relic={relic} />;
}

function Scroll({ relic }: { relic: EmberRelic }) {
  const [page, setPage] = useState(0);
  const [poems, setPoems] = useState<Readonly<Record<string, readonly string[]>> | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    import('@/lib/brain/emberIsle/relicPoems').then((m) => { if (alive) setPoems(m.RELIC_POEMS); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus();
    return () => { if (before instanceof HTMLElement) before.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => { words.current?.scrollTo?.({ top: 0 }); }, [page]);

  const title = relic.poems[page];
  const { book, url, song } = poemLinks(title);
  const last = relic.poems.length - 1;
  return (
    <div className="pointer-events-none fixed inset-0 z-[92] flex items-center justify-center p-3">
      <div
        ref={box}
        role="dialog"
        aria-label={`${relic.name}: ${title}`}
        data-testid="relic-scroll"
        tabIndex={-1}
        {...NO_LOOK}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') closeRelic();
        }}
        className="pointer-events-auto flex max-h-[min(86dvh,44rem)] w-full max-w-md flex-col outline-none drop-shadow-2xl"
      >
        <div aria-hidden="true" className="-mx-1.5 h-5 shrink-0 rounded-full" style={ROLL} />
        <div className="flex min-h-0 flex-1 flex-col px-5" style={PAPER}>
          <div className="flex shrink-0 items-start justify-between gap-2 pt-3">
            <div className="min-w-0">
              <p className="text-xs opacity-75">{relic.name}</p>
              <h2 className="font-serif text-xl font-bold leading-tight" data-testid="relic-title">{title}</h2>
              <p className="text-xs opacity-75">by {RELIC_AUTHOR}, from {book}</p>
            </div>
            <button type="button" onClick={closeRelic} aria-label="Roll up the scroll" className={`${ROUND} -mr-2`}><X className="h-5 w-5" /></button>
          </div>
          <div ref={words} tabIndex={0} aria-label="The poem" className="my-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain font-serif text-[15px] leading-relaxed outline-none" data-testid="relic-poem">
            {poems?.[title]?.map((stanza, i) => <p key={i} className="whitespace-pre-line">{stanza}</p>)}
            {failed && <p>The words would not load. The link below has them.</p>}
          </div>
          {last > 0 && (
            <div className="flex shrink-0 items-center justify-between text-sm">
              <button type="button" className={`${ROUND} disabled:opacity-30`} disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="The poem before"><ChevronLeft className="h-5 w-5" /></button>
              <span>Poem {page + 1} of {last + 1}</span>
              <button type="button" className={`${ROUND} disabled:opacity-30`} disabled={page === last} onClick={() => setPage(page + 1)} aria-label="The next poem"><ChevronRight className="h-5 w-5" /></button>
            </div>
          )}
          <div className="flex shrink-0 flex-wrap gap-x-2 border-t border-[#5a3a1c]/30 py-1.5 text-sm">
            <a href={url} target="_blank" rel="noopener noreferrer" className={LINK}><BookOpen className="h-4 w-4" aria-hidden="true" />Read it on Wattpad</a>
            {song && <a href={song} target="_blank" rel="noopener noreferrer" className={LINK}><Music className="h-4 w-4" aria-hidden="true" />Hear the song</a>}
          </div>
        </div>
        <div aria-hidden="true" className="-mx-1.5 h-5 shrink-0 rounded-full" style={ROLL} />
      </div>
    </div>
  );
}

/** The nearest relic in reach, buried ones too. */
function relicNear(selfId: string): string | null {
  const me = selfFeet(selfId);
  if (!me) return null;
  let best: string | null = null, far = RELIC_REACH_M;
  for (const r of EMBER_RELICS) {
    const d = metresToRelic(r.id, me.normal, me.elevation);
    if (d < far) { best = r.id; far = d; }
  }
  return best;
}

export function RelicPrompt({ selfId }: { selfId: string }) {
  const { reading, dug } = useRelics();
  const [near, setNear] = useState<string | null>(null);
  useEffect(() => {
    const poll = () => {
      const id = relicNear(selfId);
      setNear(id);
      // Walked away from what was being read.
      const open = getRelics().reading, me = open && selfFeet(selfId);
      if (open && me && metresToRelic(open, me.normal, me.elevation) > RELIC_REACH_M + 6) closeRelic();
    };
    poll();
    const timer = window.setInterval(poll, 250);
    return () => window.clearInterval(timer);
  }, [selfId]);
  const relic = near ? relicOf(near) : null;
  const buried = !!relic?.buried && !dug;
  const dig = () => { setSwordDug(true); openRelic('sword'); };
  const hold = usePressAndHold(dig, { durationMs: DIG_MS, enabled: buried });
  if (!relic || reading) return null;
  if (buried) {
    return <GameAction testId="dig-sword" label="Press and hold: dig up the barkeeper's sword" text="Dig up the sword" hold={hold.bind} progress={hold.progress} onKeyboard={dig} />;
  }
  return (
    <>
      {relic.buried && <GameAction testId="bury-sword" order={1} label="Bury the sword again" text="Bury it again" onRelease={() => setSwordDug(false)} />}
      <GameAction testId="read-relic" order={2} label={`Read about ${relic.name}`} text={relic.name} icon={<ScrollText className="h-4 w-4 shrink-0" aria-hidden="true" />} onRelease={() => openRelic(relic.id)} />
    </>
  );
}
