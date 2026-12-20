import { useCellInspection } from '@/lib/brain/evolution/inspectStore';

/**
 * A small readout for the nearest living cell while you are beside a
 * nursery: what it is, its generation and energy, its lineage, whether it
 * resembles a known form, and how much it is magnified. Shown only there.
 */
export function CellLifeHud() {
  const cell = useCellInspection();
  if (!cell) return null;
  const box = 'pointer-events-none fixed left-1/2 top-14 z-30 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 rounded-lg border border-accent/25 bg-background/70 px-2 py-1 text-center font-mono text-[9px] leading-3 text-foreground/80';
  if (cell.state !== 'live') {
    return (
      <div className={box} role="status">
        {cell.state === 'resting'
          ? 'Cell life is resting on this device (call, hidden tab or a busy device). It carries on unseen.'
          : 'Cell life is catching up to now…'}
      </div>
    );
  }
  return (
    <div className={box} role="status" aria-label="Nearest living cell">
      <div className="text-foreground">
        {cell.species} · generation {cell.generation.toLocaleString()}
      </div>
      <div>
        energy {Math.round(cell.energy * 100)}%{cell.dormant ? ' · dormant' : ''} · lineage {cell.lineage}
      </div>
      <div>{cell.resemblance}</div>
      <div className="text-foreground/60">
        {cell.cells} cells · {cell.lineages} {cell.lineages === 1 ? 'lineage' : 'lineages'} · shown ×{cell.magnification.toLocaleString()}
      </div>
    </div>
  );
}

export default CellLifeHud;
