/**
 * FishingHud — what a line in the water shows, shared by the rod holders on
 * a boat (`ShipWheel`) and the Fishing Rod in the hand (`HeldToolHUD`).
 */
/* eslint-disable react-refresh/only-export-components */
import { useEffect, useRef, useState } from 'react';
import { getEarthPoseTime } from '@/lib/brain/earth';
import {
  BITE_WINDOW_S, getFishing, lineLeft, markerAt, sharkComing, subscribeFishing, type FishingState, type NearShark,
} from '@/lib/brain/sea/fishing';
import { isEvolvedRef } from '@/lib/world/evolvedHarvest';

export function useFishing(): FishingState {
  const [f, setF] = useState<FishingState>({ ...getFishing() });
  useEffect(() => subscribeFishing(() => setF({ ...getFishing() })), []);
  return f;
}

/** Where the nearest shark is, for someone with a Lab rod that reaches `range` m. */
export function sharkLine(near: Pick<NearShark, 'metres' | 'toward'>, range: number): string {
  const m = Math.round(near.metres);
  return near.metres <= range ? `Shark ${m} m off · in reach` : `Shark ${m} m ${near.toward ?? 'off'} · get within ${Math.floor(range)} m`;
}

export function fishingLine(f: FishingState): string {
  // Evolved life is never announced or measured, only caught.
  const told = f.near && !isEvolvedRef(f.near.id) ? f.near : null;
  const shark = f.on === 'shark';
  if (f.phase === 'caught') return shark ? 'Shark +1' : 'Fish +1';
  if (f.phase === 'missed') return 'It got away.';
  if (f.phase === 'bite') return shark ? 'Shark bite!' : 'Fish bite!';
  if (f.phase === 'fight' && shark && told && lineLeft(f.fight) > 0) return `Shark · ${Math.ceil(lineLeft(f.fight))} m of line to win`;
  if (f.phase === 'fight') return shark ? 'Shark · reeling' : 'Fish · reeling';
  if (f.phase === 'waiting') {
    if (f.tooFast) return 'Too fast · slow down';
    if (told && f.interest > 0) return `Shark coming · ${Math.ceil(sharkComing(f))} m`;
    if (f.rod && told) return sharkLine(told, f.rod.sharkRange);
    // A look round finds a shark wherever the water is deep enough for one.
    if (f.rod?.forSharks && !f.near && f.looked) return 'No sharks this shallow';
    return 'Waiting for a bite';
  }
  return 'Line ready';
}

const lineOut = (f: FishingState) => f.phase === 'waiting' || f.phase === 'bite' || f.phase === 'fight';

/** What the one fishing button says now, and its spoken label. */
export function castText(f: FishingState): string {
  return f.phase === 'bite' ? 'Hook!' : f.phase === 'fight' ? 'Reel!' : lineOut(f) ? 'Reel in' : 'Cast';
}
export function castLabel(f: FishingState): string {
  return f.phase === 'bite' ? `Hook the fish (${BITE_WINDOW_S} seconds)` : f.phase === 'fight' ? 'Strike' : lineOut(f) ? 'Reel in the line' : 'Cast the line';
}

/** The reeling fight: strike while the marker is inside the gold zone. */
export function FightBar({ fishing, mobile, onStrike }: { fishing: FishingState; mobile: boolean; onStrike: () => void }) {
  const markerRef = useRef<HTMLDivElement>(null);
  const f = fishing.fight;
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = markerRef.current;
      if (el) el.style.left = `${markerAt(getEarthPoseTime()) * 100}%`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  if (fishing.phase !== 'fight' || !f) return null;
  const flash = f.last && getEarthPoseTime() - f.lastAt < 0.6 ? f.last : null;
  return (
    <div
      className="absolute z-[70] right-32 bottom-[calc(env(safe-area-inset-bottom,0px)+8.5rem)] flex flex-col items-center gap-1 select-none"
    >
      <div className="flex gap-3 text-xs text-white" aria-live="polite">
        <span data-testid="fight-hits">{(fishing.on === 'shark' ? '🦈' : '🐟').repeat(f.hits)}{'·'.repeat(Math.max(0, f.need - f.hits))} {f.hits}/{f.need}</span>
        <span className="text-rose-300" data-testid="fight-misses">{'✕'.repeat(f.misses)}{'·'.repeat(Math.max(0, f.maxMisses - f.misses))}</span>
      </div>
      <button
        type="button"
        data-testid="fight-bar"
        aria-label="Strike while the marker is in the gold zone"
        onPointerDown={(e) => { e.preventDefault(); onStrike(); }}
        className="relative h-7 rounded-full border overflow-hidden"
        style={{
          width: `min(${mobile ? 180 : 220}px, calc(100vw - 10rem))`,
          background: 'hsla(265,70%,8%,0.85)',
          borderColor: flash === 'hit' ? 'hsla(140,80%,60%,0.95)' : flash === 'miss' ? 'hsla(0,80%,60%,0.95)' : 'hsla(180,80%,60%,0.55)',
          touchAction: 'none',
        }}
      >
        <div
          className="absolute inset-y-0"
          style={{
            left: `${(f.zoneC - f.zoneW / 2) * 100}%`,
            width: `${f.zoneW * 100}%`,
            background: 'hsla(42,95%,55%,0.75)',
          }}
        />
        <div
          ref={markerRef}
          className="absolute inset-y-0 -translate-x-1/2"
          style={{ width: 4, background: 'white', boxShadow: '0 0 6px white' }}
        />
      </button>
    </div>
  );
}
