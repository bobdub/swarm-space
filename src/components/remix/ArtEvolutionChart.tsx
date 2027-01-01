/**
 * ArtEvolutionChart — how Infinity's pictures change, one small chart for each
 * measure over the same row of pictures. Pointing at one reads all four.
 */
import { useState } from 'react';
import type { ArtTurn } from '@/lib/brain/art/artStudio';
import { getLabMaterial } from '@/lib/remix/labMaterials';

const W = 260, H = 64, PAD = 8;

const percent = (v: number) => `${Math.round(v * 100)}%`;
const MEASURES: { id: string; label: string; of: (t: ArtTurn) => number; say: (v: number) => string; least: number }[] = [
  { id: 'ink', label: 'Painted', of: (t) => t.ink, say: percent, least: 0.2 },
  { id: 'colors', label: 'Different colors', of: (t) => t.colors, say: (v) => v.toFixed(1), least: 4 },
  { id: 'symmetry', label: 'Symmetry', of: (t) => t.symmetry, say: percent, least: 1 },
  { id: 'q', label: 'Field Q-score', of: (t) => t.q ?? 0, say: (v) => v.toFixed(4), least: 0.02 },
];

const names = (t: ArtTurn) => t.materials.map((m) => getLabMaterial(m).label).join(', ');

export function ArtEvolutionChart({ log }: { log: ArtTurn[] }) {
  const own = log.filter((t) => t.source === 'self').slice(-100);
  const [at, setAt] = useState<number | null>(null);
  if (own.length < 2) {
    return <p className="text-xs text-muted-foreground">The chart starts with Infinity's second picture.</p>;
  }
  const x = (i: number) => PAD + (i / (own.length - 1)) * (W - PAD * 2);
  const point = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round((((e.clientX - box.left) / box.width) * W - PAD) / ((W - PAD * 2) / (own.length - 1)));
    setAt(Math.max(0, Math.min(own.length - 1, i)));
  };
  const shown = own[at ?? own.length - 1] ?? own[own.length - 1];

  return (
    <div className="flex flex-col gap-3" data-testid="art-evolution">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Picture {shown.turn}: {names(shown)}
        {shown.learned ? ' · taught Infinity itself' : shown.outcome ? ` · ${shown.outcome === 'kept' ? 'kept' : 'thrown away'}` : ' · waiting'}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {MEASURES.map((m) => {
          const top = Math.max(m.least, ...own.map(m.of));
          const y = (v: number) => H - PAD - (v / top) * (H - PAD * 2);
          return (
            <figure key={m.id} className="rounded-md border border-border/40 bg-background/40 p-2">
              <figcaption className="flex items-baseline justify-between text-[11px] text-muted-foreground">
                <span>{m.label}</span>
                <span className="font-semibold tabular-nums text-foreground">{m.say(m.of(shown))}</span>
              </figcaption>
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="mt-1 w-full touch-pan-y text-primary"
                role="img"
                aria-label={`${m.label} for pictures ${own[0].turn} to ${own[own.length - 1].turn}, from 0 to ${m.say(top)}`}
                onPointerMove={point}
                onPointerDown={point}
                onPointerLeave={() => setAt(null)}
              >
                <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} className="stroke-border" strokeWidth={1} />
                {at !== null && own[at] && <line x1={x(at)} x2={x(at)} y1={PAD} y2={H - PAD} className="stroke-muted-foreground" strokeWidth={1} />}
                <polyline points={own.map((t, i) => `${x(i)},${y(m.of(t))}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {own.map((t, i) => (t.learned || i === (at ?? own.length - 1)) && (
                  <circle key={t.turn} cx={x(i)} cy={y(m.of(t))} r={4} fill={t.learned ? 'hsl(var(--background))' : 'currentColor'} stroke={t.learned ? 'currentColor' : 'hsl(var(--background))'} strokeWidth={2} />
                ))}
              </svg>
              <div className="flex justify-between text-[10px] tabular-nums text-muted-foreground"><span>{own[0].turn}</span><span>{own[own.length - 1].turn}</span></div>
            </figure>
          );
        })}
      </div>
      {own.some((t) => t.learned) && <p className="text-[11px] text-muted-foreground">An open dot is a picture that taught Infinity itself.</p>}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">The numbers, with your pictures</summary>
        <div className="mt-2 max-h-60 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <thead><tr>{['Picture', 'By', 'Painted', 'Colors', 'Symmetry', 'Q', 'Materials'].map((h) => <th key={h} className="pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {[...log].reverse().map((t, i) => (
                <tr key={i} className="border-t border-border/40">
                  <td className="pr-3">{t.source === 'self' ? t.turn : '–'}</td>
                  <td className="pr-3">{t.source === 'self' ? 'Infinity' : 'You'}</td>
                  <td className="pr-3">{percent(t.ink)}</td>
                  <td className="pr-3">{t.colors.toFixed(1)}</td>
                  <td className="pr-3">{percent(t.symmetry)}</td>
                  <td className="pr-3">{t.q === null ? '–' : t.q.toFixed(4)}</td>
                  <td>{names(t)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
