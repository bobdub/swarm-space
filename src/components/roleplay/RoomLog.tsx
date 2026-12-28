import { useEffect, useRef } from 'react';
import { totalOf, type LogEntry } from '@/lib/roleplay/log';
import { dangerText } from '@/lib/roleplay/savedGame';
import { ARROWS } from '@/lib/roleplay/squares';
import { amountText, sumsText } from '@/lib/roleplay/vaultPool';
import { findText, healthText, itemText, revisitText } from './entryText';

const DEEDS = { start: 'started the game', end: 'ended the game', save: 'saved the game', resume: 'continued a saved game', sealed: 'sealed the save in a coin on the chain' } as const;

/** Everyone's rolls and finds, and the Dragon-Master's story, oldest first. */
export function RoomLog({ log, selfId }: { log: readonly LogEntry[]; selfId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (box.current && follow.current) box.current.scrollTop = box.current.scrollHeight;
  }, [log]);

  return (
    <div
      ref={box}
      role="log"
      aria-label="Room log"
      tabIndex={0}
      className="h-full space-y-2 overflow-y-auto overflow-x-hidden break-words p-3 text-sm"
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {log.length === 0 && <p className="text-foreground/60">Rolls and the story appear here.</p>}
      {log.map((e) => {
        const who = e.from === selfId ? 'You' : e.name;
        if (e.kind === 'roll') {
          return (
            <p key={e.id}>
              <span className="font-medium">{who}</span> rolled{' '}
              <span className={`font-semibold tabular-nums ${e.value === e.sides ? 'text-gold' : 'text-accent'}`}>{e.value}</span>
              {e.toward && <span aria-label={`toward ${e.toward}`}> {ARROWS[e.toward]}</span>}
              {(e.ability || e.item) && (
                <span className="text-foreground/70">
                  {e.ability && <> +{e.ability.plus} <span className="capitalize">{e.ability.skill}</span></>}
                  {e.item && ` +${e.item.plus} ${e.item.name}`} = <span className="font-semibold tabular-nums text-foreground">{totalOf(e)}</span>
                </span>
              )}
              {e.sides !== 20 && <span className="text-foreground/60"> on d{e.sides}</span>}
            </p>
          );
        }
        if (e.kind === 'opening') {
          return <p key={e.id}><span className="font-medium">{who}</span> rolled <span className="font-semibold tabular-nums text-accent">{e.value}</span> for the turn order</p>;
        }
        if (e.kind === 'order') {
          return <p key={e.id} className="text-gold">Turn order: {e.order.map((o) => `${o.who} (${o.value})`).join(', ')}</p>;
        }
        if (e.kind === 'item' || e.kind === 'boost' || e.kind === 'reward' || e.kind === 'gift' || e.kind === 'sent' || e.kind === 'swap') return <p key={e.id} className="text-gold">{itemText(e, selfId)}</p>;
        if (e.kind === 'health') return <p key={e.id} className={e.by < 0 ? 'text-destructive' : 'text-accent'}>♥ {healthText(e, selfId)}</p>;
        if (e.kind === 'left') return <p key={e.id} className="text-gold">{who} left. The game is saved for everyone.</p>;
        if (e.kind === 'story') {
          return (
            <blockquote key={e.id} className="whitespace-pre-wrap break-words rounded-lg bg-gold/10 px-3 py-2">
              {e.text}
              <footer className="mt-1 text-xs text-foreground/60">{e.name}</footer>
            </blockquote>
          );
        }
        if (e.kind === 'scene') {
          return (
            <blockquote key={e.id} className="whitespace-pre-wrap break-words rounded-lg bg-destructive/15 px-3 py-2">
              <p className="mb-1 text-xs font-medium">⚠️ {dangerText(e.level)} for {e.who}</p>
              {e.text}
              <footer className="mt-1 text-xs text-foreground/60">{e.name}</footer>
            </blockquote>
          );
        }
        if (e.kind === 'square') {
          return (
            <p key={e.id} className={e.found === 'danger' ? 'font-medium' : e.found === 'empty' ? 'text-foreground/60' : 'text-gold'}>
              {e.found === 'danger' && '⚠️ '}{findText(e, selfId)}
            </p>
          );
        }
        if (e.kind === 'revisit') return <p key={e.id} className="text-foreground/60">{revisitText(e, selfId)}</p>;
        if (e.kind === 'ruling') {
          return <p key={e.id}><span className="font-medium">{who}</span> {e.moved ? `let ${e.who} move` : `kept ${e.who} in place`}</p>;
        }
        if (e.kind === 'vault') {
          return (
            <div key={e.id} className="rounded-lg bg-gold/10 px-3 py-2">
              <p className="font-medium">The vault is closed</p>
              {e.won.map((w, i) => <p key={i}>{w.who} got {amountText(w.amount, w.ticker)}</p>)}
              {!e.won.length && <p>Nobody got anything from it.</p>}
              <p className="text-foreground/70">{e.back.length ? `Back to ${e.name}: ${sumsText(e.back)}` : 'Nothing was left to give back.'}</p>
            </div>
          );
        }
        return <p key={e.id} className="text-gold">{who} {DEEDS[e.kind]}</p>;
      })}
    </div>
  );
}
