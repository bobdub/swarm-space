import { Heart, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HARMFUL_DANGER, MAX_HEALTH } from '@/lib/roleplay/savedGame';
import { cn } from '@/lib/utils';

/** Every player's health. Only the Dragon Master changes it, and only here. */
export function HealthPanel({ players, onSet }: {
  players: ReadonlyArray<{ id: string; name: string; health: number; isSelf: boolean }>;
  /** Set for the Dragon Master while a game is on. */
  onSet?: (playerId: string, health: number) => void;
}) {
  return (
    <div className="h-full overflow-y-auto p-3">
      <ul aria-label="Player health">
        {players.length === 0 && <li className="text-sm text-foreground/60">No players yet.</li>}
        {players.map((p) => (
          <li key={p.id} className="flex min-h-11 items-center gap-1 text-sm">
            <span className="min-w-0 flex-1 truncate">{p.name}{p.isSelf && <span className="text-foreground/60"> (you)</span>}</span>
            {onSet && (
              <Button size="icon" variant="ghost" aria-label={`Lower ${p.name}'s health`} disabled={p.health === 0} onClick={() => onSet(p.id, p.health - 1)}>
                <Minus className="h-4 w-4" />
              </Button>
            )}
            <output aria-label={`${p.name}'s health`} className={cn('flex min-w-12 items-center justify-center gap-1 tabular-nums', p.health ? 'text-foreground' : 'text-destructive')}>
              <Heart aria-hidden className="h-4 w-4 fill-current text-destructive" /> {p.health}
            </output>
            {onSet && (
              <Button size="icon" variant="ghost" aria-label={`Raise ${p.name}'s health`} disabled={p.health === MAX_HEALTH} onClick={() => onSet(p.id, p.health + 1)}>
                <Plus className="h-4 w-4" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-foreground/60">
        A danger above {HARMFUL_DANGER} takes one health. {onSet ? 'You can lower or raise anyone’s health here.' : 'The Dragon Master can lower or raise it.'}
      </p>
    </div>
  );
}
