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
    <div className={box} role="status" aria-label={cell.onLand ? 'Nearest land walker' : 'Nearest living cell'}>
      {cell.onLand && <div className="text-accent">{cell.firstSpecies ? 'First life to walk on land' : 'Descended from the first life on land'}</div>}
      <div className="text-foreground">
        {cell.species} · generation {cell.generation.toLocaleString()}
      </div>
      {cell.look && <div>{cell.look}</div>}
      <div>
        energy {Math.round(cell.energy * 100)}%{cell.dormant ? (cell.onLand ? ' · not breeding (crowded)' : ' · dormant') : ''} · lineage {cell.lineage}
      </div>
      <div>{cell.resemblance}</div>
      {cell.onLand && (
        <div>
          {cell.speciesHere} species here · {cell.speciesLost.toLocaleString()} gone extinct
          {cell.season ? <span className="text-accent"> · {cell.season}</span> : null}
        </div>
      )}
      <div className="text-foreground/60">
        {cell.cells} {cell.onLand ? 'walkers' : 'cells'} · {cell.lineages} {cell.lineages === 1 ? 'lineage' : 'lineages'} · shown ×{cell.magnification.toLocaleString()}
      </div>
    </div>
  );
}

export default CellLifeHud;
