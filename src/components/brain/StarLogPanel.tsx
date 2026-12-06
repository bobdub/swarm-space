import { useMemo } from 'react';
import { toast } from 'sonner';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CONSTELLATIONS, type ConstellationChart } from '@/lib/brain/constellations';
import { getEarthPoseTime } from '@/lib/brain/earth';
import { isUpTonight, nightIndexAt, sightingHint, sightingPath, sightingsForNight } from '@/lib/brain/starHunt';
import { logSighting, useSkyView, useStarHunt, type SightingResult } from '@/lib/brain/starHuntStore';

/** The figure as a tiny chart, drawn like the boards. */
function FigureGlyph({ chart }: { chart: ConstellationChart }) {
  const { points, lines } = useMemo(() => {
    const xs = chart.stars.map((s) => s.x);
    const ys = chart.stars.map((s) => s.y);
    const minX = Math.min(...xs);
    const maxY = Math.max(...ys);
    const span = Math.max(Math.max(...xs) - minX, maxY - Math.min(...ys)) || 1;
    const k = 40 / span;
    const ox = (48 - (Math.max(...xs) - minX) * k) / 2;
    const oy = (48 - (maxY - Math.min(...ys)) * k) / 2;
    const pts = chart.stars.map((s) => ({ x: ox + (s.x - minX) * k, y: oy + (maxY - s.y) * k, r: 0.9 + s.mag * 1.6 }));
    return { points: pts, lines: chart.lines.map(([a, b]) => [pts[a], pts[b]] as const) };
  }, [chart]);
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" className="shrink-0 rounded bg-[#0b1229]" aria-hidden>
      {lines.map(([a, b], i) => (
        <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="rgba(244,196,106,0.45)" strokeWidth="0.8" strokeDasharray="2 1.5" />
      ))}
      {points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.r} fill="#fff6dc" />)}
    </svg>
  );
}

const RESULT_TEXT: Record<Exclude<SightingResult, 'logged'>, string> = {
  already: 'Already in your log tonight. Each figure counts once a night.',
  indoors: 'You can’t see the sky from in here. Step outside.',
  daylight: 'The stars aren’t out. Come back between dusk and dawn.',
  'too-low': 'It’s too close to the horizon to make out. Wait for it to climb higher.',
  'not-in-view': 'That isn’t the figure in the middle of your view. Check its shape on the chart and look again.',
};

/**
 * The star log: every constellation, whether you have logged it, and
 * tonight's hint for it. Outside after dark you put a figure in the middle
 * of your view and tap "I see it" to log it. The log lives on this device.
 */
export function StarLogPanel({ onClose }: { onClose: () => void }) {
  const { log } = useStarHunt();
  const view = useSkyView();
  // The clock, not the sky snapshot, names tonight: the panel can open
  // before the sky has reported.
  const night = nightIndexAt(getEarthPoseTime());
  const sightings = sightingsForNight(night);
  const logged = CONSTELLATIONS.filter((c) => log[c.id]).length;
  const canLook = view.dark && !view.indoors;

  const tryLog = (chart: ConstellationChart) => {
    const result = logSighting(chart.id);
    // A success raises its own toast from the star hunt HUD.
    if (result !== 'logged') toast(RESULT_TEXT[result], { id: 'star-log' });
  };

  return (
    <div
      role="dialog"
      aria-label="Star log"
      className="absolute left-1/2 top-16 z-[75] max-h-[calc(100dvh-5rem)] w-[min(24rem,calc(100vw-1.5rem))] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-xl border border-[#c9a24a]/50 bg-[hsla(225,55%,7%,0.94)] p-3 text-[#f2e6c9] shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between">
        <div>
          <div className="font-serif text-lg font-bold text-[#f4c46a]">★ Star log</div>
          <div className="text-xs text-[#e8dcc0]/70">{logged} of {CONSTELLATIONS.length} constellations logged</div>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close star log" className="h-8 w-8">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <p className="mb-2 rounded-md bg-white/5 px-2 py-1.5 text-xs leading-snug text-[#e8dcc0]/85">
        {view.indoors
          ? 'Step outside after dark, put a figure in the middle of your view and tap “I see it”. The charts in the bar show where each one is tonight.'
          : !view.dark
            ? 'The stars are out from dusk to dawn. Read the charts in the bar to learn the shapes and where to look tonight.'
            : 'Put a figure in the middle of your view, then tap “I see it” next to its name.'}
      </p>
      <ul className="space-y-2">
        {CONSTELLATIONS.map((chart) => {
          const entry = log[chart.id];
          const tonight = entry?.lastNight === night;
          const s = sightings.find((x) => x.chart.id === chart.id);
          const up = s ? isUpTonight(s) : false;
          return (
            <li key={chart.id} className="flex items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] p-2">
              <FigureGlyph chart={chart} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="font-serif font-semibold">{chart.name}</span>
                  <span className={`text-[11px] ${entry ? 'text-[#ffd35a]' : 'text-[#e8dcc0]/50'}`}>
                    {entry ? `★ Logged${entry.count > 1 ? ` ×${entry.count}` : ''}${tonight ? ' · tonight' : ''}` : '☆ Not yet'}
                  </span>
                </div>
                {s && (
                  <div className={`text-[11px] leading-tight ${up ? 'text-[#e8dcc0]/80' : 'text-[#e8dcc0]/50'}`}>
                    {sightingHint(s)}. {sightingPath(s)}.
                  </div>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canLook || tonight}
                onClick={() => tryLog(chart)}
                className="h-8 shrink-0 border-[#c9a24a]/50 bg-transparent px-2 text-xs text-[#f4c46a] hover:bg-[#c9a24a]/15"
              >
                {tonight ? 'Logged' : 'I see it'}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
