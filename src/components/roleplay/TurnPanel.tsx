import { Button } from '@/components/ui/button';

/** The Dragon Master's side of the turns, where players have their die: who rolls now, and a way on without them. */
export function TurnPanel({ live, opening, waitingFor, order, onSkip }: {
  live: boolean;
  /** The opening rolls that decide the order are still on. */
  opening: boolean;
  /** Players everyone is waiting for. */
  waitingFor: readonly string[];
  /** Names, first to roll first. */
  order: readonly string[];
  onSkip: () => void;
}) {
  const status = !live ? 'When you start the game, every player rolls for their turn.'
    : !waitingFor.length ? 'Waiting for players to join.'
      : opening ? `Rolling for the order. Still to roll: ${waitingFor.join(', ')}`
        : `${waitingFor[0]}'s turn to roll`;
  return (
    <section aria-label="Turns" className="shrink-0 space-y-2 px-3 py-3 short:py-2">
      <div className="flex items-center gap-2">
        <p role="status" className="line-clamp-3 min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{status}</p>
        {live && waitingFor.length > 0 && (
          <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={onSkip}>{opening ? "Don't wait" : 'Skip turn'}</Button>
        )}
      </div>
      {order.length > 1 && <p className="line-clamp-2 text-xs text-foreground/70 [overflow-wrap:anywhere]">Order: {order.join(', ')}</p>}
      <p className="text-xs text-foreground/60 short:hidden">You need no roll. Drag any piece where you want it, your own included.</p>
    </section>
  );
}
