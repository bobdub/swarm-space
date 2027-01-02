/**
 * NpcTalkPanel — the ring over a villager being held, and the conversation it
 * opens: who it is, what it is doing now, how well the two know each other,
 * and what they said.
 */
import { useEffect, useReducer, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import { Input } from '@/components/ui/input';
import { useIsMobile } from '@/hooks/use-mobile';
import { useFloatingRect, type FloatingRect, type ResizeCorner } from '@/hooks/useFloatingRect';
import { VOICE_BOOK } from '@/lib/brain/emberIsle/emberVoices';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { getTalker } from '@/lib/brain/npc/talk/talkers';
import { acquaintanceWith } from '@/lib/brain/npc/talk/acquaintance';
import { npcActivity } from '@/lib/brain/npc/talk/activity';
import { lifeWords } from '@/lib/brain/npc/talk/lifeWords';
import { useVillagerLabel } from '@/lib/brain/npc/villagerNames';
import { tipsEarned } from '@/lib/pub/bartenderTip';
import { formatSwarm } from '@/lib/blockchain/infinity/barTab';
import { closeTalk, MAX_SAID, tell } from '@/lib/brain/npc/talk/conversation';
import { TALK_HOLD_MS, useTalk, type TalkState } from '@/lib/brain/npc/talk/talkStore';
import { cn } from '@/lib/utils';

/** Where the window was left, for every villager on this device. */
export const TALK_RECT_KEY = 'swarm:npc-talk-rect:v1';
const MIN_W = 240;
const MIN_H = 220;

const CORNERS: Record<ResizeCorner, { place: string; name: string }> = {
  nw: { place: 'left-0 top-0 cursor-nwse-resize rounded-tl-xl border-l-2 border-t-2', name: 'top left' },
  ne: { place: 'right-0 top-0 cursor-nesw-resize rounded-tr-xl border-r-2 border-t-2', name: 'top right' },
  sw: { place: 'bottom-0 left-0 cursor-nesw-resize rounded-bl-xl border-b-2 border-l-2', name: 'bottom left' },
  se: { place: 'bottom-0 right-0 cursor-nwse-resize rounded-br-xl border-b-2 border-r-2', name: 'bottom right' },
};

/** Top centre, below the Brain's own bars, as it opened before it could be moved. */
function initialRect(vw: number, vh: number): FloatingRect {
  const w = Math.min(352, vw - 24);
  const h = Math.min(320, vh - 16);
  return { x: (vw - w) / 2, y: vw < 640 ? 144 : 64, w, h };
}

export function NpcTalkPanel({ playerId }: { playerId: string }) {
  const talk = useTalk();
  return (
    <>
      {talk.hold && <HoldRing hold={talk.hold} />}
      {talk.npcId && <Conversation key={talk.npcId} npcId={talk.npcId} talk={talk} playerId={playerId} />}
    </>
  );
}

function HoldRing({ hold }: { hold: NonNullable<TalkState['hold']> }) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let frame = 0;
    const step = () => {
      setValue(Math.min(1, (performance.now() - hold.since) / TALK_HOLD_MS));
      frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [hold]);
  return (
    <div data-testid="npc-hold-ring" className="pointer-events-none fixed z-[75] -translate-x-1/2 -translate-y-[130%]" style={{ left: hold.x, top: hold.y }}>
      <HoldProgressRing value={value} size={44} />
    </div>
  );
}

function Known({ label, value }: { label: string; value: number }) {
  const percent = Math.round(value * 100);
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-[10px] text-muted-foreground">{label}</div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 overflow-hidden rounded-full bg-foreground/15">
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** SWARM the villager has earned in tips at the bar, 0 until the ledger has been read. */
function useTips(name: string | undefined): number {
  const [tips, setTips] = useState(0);
  useEffect(() => {
    if (!name) return;
    let alive = true;
    void (async () => {
      try {
        const { getSwarmChain } = await import('@/lib/blockchain/chain');
        const chain = getSwarmChain();
        await chain.whenReady();
        if (alive) setTips(tipsEarned(chain).get(name) ?? 0);
      } catch (err) {
        console.warn('[npc-talk] tips could not be read', err);
      }
    })();
    return () => { alive = false; };
  }, [name]);
  return tips;
}

function Conversation({ npcId, talk, playerId }: { npcId: string; talk: TalkState; playerId: string }) {
  const [said, setSaid] = useState('');
  const [, again] = useReducer((n: number) => n + 1, 0);
  const isMobile = useIsMobile();
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // What it is doing moves on with the shared clock.
  useEffect(() => {
    const timer = setInterval(again, 2000);
    return () => clearInterval(timer);
  }, []);
  // On a phone the keyboard would cover the villager before anything is said.
  useEffect(() => { if (!isMobile) input.current?.focus(); }, [isMobile]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [talk.lines, talk.mood]);

  const npc = getTalker(npcId);
  const tips = useTips(npc?.name);
  const name = useVillagerLabel(npc?.name ?? '');
  const { style, beginMove, beginResizeFrom } = useFloatingRect({ storageKey: TALK_RECT_KEY, minW: MIN_W, minH: MIN_H, initial: initialRect });
  if (!npc) return null;
  const { doing } = npcActivity(npc, getEarthPoseTime());
  const known = acquaintanceWith(npc);
  const life = lifeWords(npc, getEarthPoseTime());
  const send = () => { if (tell(said, playerId)) setSaid(''); };

  return (
    <div
      role="dialog"
      aria-label={`Talking to ${name}`}
      data-testid="npc-talk"
      {...NO_LOOK}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeTalk(); } }}
      style={style}
      className="fixed z-[74] flex flex-col gap-2 rounded-xl border border-accent/40 bg-background/90 p-3 text-sm text-foreground shadow-xl"
    >
      <div
        onPointerDown={beginMove}
        data-testid="npc-talk-handle"
        className="flex shrink-0 cursor-move touch-none select-none items-start justify-between gap-2"
      >
        <div className="min-w-0">
          <div className="font-semibold">{name}</div>
          <div className="truncate text-xs text-muted-foreground" data-testid="npc-doing">{doing[0].toUpperCase() + doing.slice(1)}</div>
          {life && <div className="text-[11px] text-muted-foreground" data-testid="npc-life">{life}</div>}
          {tips > 0 && <div className="text-[11px] text-muted-foreground">{formatSwarm(tips)} in tips, put in the village chest</div>}
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={closeTalk} aria-label="Stop talking" className="h-7 w-7 shrink-0">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex shrink-0 gap-3">
        <Known label={`${name} knows you`} value={known.npc} />
        <Known label={`You know ${name}`} value={known.player} />
      </div>
      <div aria-live="polite" className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]">
        {talk.lines.map((line) => (
          <p key={line.id} className={line.from === 'npc' ? 'whitespace-pre-line rounded-lg bg-secondary/60 px-2 py-1' : 'ml-6 rounded-lg bg-primary/20 px-2 py-1 text-right'}>
            {line.text}
            {line.chapter && (
              <a href={VOICE_BOOK.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 block text-[11px] text-muted-foreground underline-offset-2 hover:underline">
                {VOICE_BOOK.title}, “{line.chapter}”, by {VOICE_BOOK.author}
              </a>
            )}
          </p>
        ))}
        {talk.mood === 'thinking' && <p className="px-2 text-muted-foreground" aria-label={`${name} is thinking`}>…</p>}
        {talk.mood === 'quiet' && <p className="px-2 text-xs italic text-muted-foreground">{name} has nothing to say to that.</p>}
        <div ref={end} />
      </div>
      {!talk.near && <p className="shrink-0 text-xs text-muted-foreground">{name} has walked on. Catch up to keep talking.</p>}
      <form className="flex shrink-0 gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <Input
          ref={input}
          value={said}
          maxLength={MAX_SAID}
          onChange={(e) => setSaid(e.target.value)}
          placeholder={`Say something to ${name}`}
          aria-label={`Say something to ${name}`}
          autoComplete="off"
          className="h-9"
        />
        <Button type="submit" size="icon" className="h-9 w-9 shrink-0" aria-label="Say it" disabled={!said.trim() || !talk.near || talk.mood === 'thinking'}>
          <Send className="h-4 w-4" />
        </Button>
      </form>
      {(Object.keys(CORNERS) as ResizeCorner[]).map((corner) => (
        <div
          key={corner}
          onPointerDown={beginResizeFrom(corner)}
          data-testid={`npc-talk-resize-${corner}`}
          className={cn('absolute z-20 h-4 w-4 touch-none border-accent/70', CORNERS[corner].place)}
          aria-label={`Resize window from the ${CORNERS[corner].name}`}
        />
      ))}
    </div>
  );
}

export default NpcTalkPanel;
