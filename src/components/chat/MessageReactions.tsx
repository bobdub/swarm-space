import { SmilePlus } from 'lucide-react';
import { ReactionPicker } from '@/components/ReactionPicker';
import type { ReactionTally } from '@/lib/chat/reactions';
import { cn } from '@/lib/utils';

const MAX_NAMES = 12;

/** Sits beside a message's copy button; stays visible on touch screens. */
export function AddReactionButton({ tallies = [], onReact }: { tallies?: readonly ReactionTally[]; onReact: (emoji: string) => void }): JSX.Element {
  return (
    <ReactionPicker
      currentReactions={tallies.filter((t) => t.mine).map((t) => t.emoji)}
      onReactionSelect={onReact}
      trigger={
        <button
          type="button"
          aria-label="Add reaction"
          title="Add reaction"
          className="inline-flex text-foreground/40 transition-opacity hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100"
        >
          <SmilePlus className="h-3.5 w-3.5" />
        </button>
      }
    />
  );
}

/** What people gave a message. Tapping one joins in or takes yours back. */
export function MessageReactions({ tallies, onReact }: { tallies?: readonly ReactionTally[]; onReact: (emoji: string) => void }): JSX.Element | null {
  if (!tallies?.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Reactions">
      {tallies.map(({ emoji, count, mine, names }) => {
        const who = names.slice(0, MAX_NAMES).join(', ') + (names.length > MAX_NAMES ? ` and ${names.length - MAX_NAMES} more` : '');
        return (
          <button
            key={emoji}
            type="button"
            aria-pressed={mine}
            aria-label={`${emoji} ${count}: ${who}`}
            title={who}
            onClick={() => onReact(emoji)}
            className={cn(
              'inline-flex min-h-7 items-center gap-1 rounded-full border px-2 text-xs tabular-nums transition-colors',
              mine ? 'border-primary/60 bg-primary/20 text-foreground' : 'border-foreground/15 bg-foreground/5 text-foreground/80 hover:bg-foreground/10',
            )}
          >
            <span className="text-sm leading-none">{emoji}</span>{count}
          </button>
        );
      })}
    </div>
  );
}
