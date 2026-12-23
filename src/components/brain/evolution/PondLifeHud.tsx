import { usePondInspection } from '@/lib/brain/evolution/pondInspectStore';

/** A small readout beside the village pond: its fish as a stage of evolution. */
export function PondLifeHud() {
  const pond = usePondInspection();
  if (!pond) return null;
  return (
    <div
      className="pointer-events-none fixed left-1/2 top-[9.5rem] z-30 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 rounded-lg border border-accent/25 bg-background/70 px-2 py-1 text-center font-mono text-[9px] leading-3 text-foreground/80"
      role="status"
      aria-label="Life in the pond"
    >
      <div className="text-foreground">Evolution: {pond.stages}</div>
      <div>Pond fish · {pond.species} · generation {pond.generation.toLocaleString()}</div>
      <div>{pond.grown} grown · {pond.fry} fry · {pond.resemblance}</div>
      <div className="text-foreground/60">Next spawning in {pond.nextSpawnMin} min</div>
    </div>
  );
}
