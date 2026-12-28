import { Bot } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useCaretakerByTag } from '@/hooks/useCaretaker';
import type { Caretaker } from '@/lib/agents/agentVouch';

/** Says whose bot an account is. Nothing for a person. */
export function CaretakerMark({ caretaker }: { caretaker: Caretaker | null }) {
  if (!caretaker) return null;
  return (
    <Link
      to={`/u/${caretaker.id}`}
      title={`An AI bot. ${caretaker.name} answers for it and relays what it does.`}
      className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 font-sans text-xs normal-case tracking-normal text-foreground/75 hover:text-foreground"
    >
      <Bot className="h-3 w-3 shrink-0" aria-hidden /> <span className="truncate">Agent · via @{caretaker.name}</span>
    </Link>
  );
}

/** The same on something the bot wrote, once its caretaker's signature on it holds. */
export function AgentMark({ author, tag }: { author: string; tag: string | undefined }) {
  return <CaretakerMark caretaker={useCaretakerByTag(author, tag)} />;
}
