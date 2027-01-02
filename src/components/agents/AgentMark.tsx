import { Bot, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useCaretakerByTag } from '@/hooks/useCaretaker';
import { useCitizen } from '@/hooks/useCitizens';
import type { Caretaker } from '@/lib/agents/agentVouch';

const MARK = 'inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 font-sans text-xs normal-case tracking-normal text-foreground/75 hover:text-foreground';

/** Says whose bot an account is. Nothing for a person. */
export function CaretakerMark({ caretaker }: { caretaker: Caretaker | null }) {
  if (!caretaker) return null;
  return (
    <Link to={`/u/${caretaker.id}`} title={`An AI bot. ${caretaker.name} answers for it and relays what it does.`} className={MARK}>
      <Bot className="h-3 w-3 shrink-0" aria-hidden /> <span className="truncate">Agent · via @{caretaker.name}</span>
    </Link>
  );
}

/** Says that an account is an independent entity, and who used to look after it. Nothing for anybody else. */
export function EntityMark({ userId }: { userId: string | undefined }) {
  const citizen = useCitizen(userId);
  if (!citizen) return null;
  const { caretaker } = citizen.record;
  const retired = citizen.retiredAt !== null;
  return (
    <Link
      to={`/u/${caretaker.id}`}
      title={retired
        ? 'An AI entity. It signed nothing for 15 days on the ledger this device has, so it is retired for good.'
        : 'An AI entity with its own keys. It answers for itself: its former caretaker can neither sign nor speak for it.'}
      className={MARK}
    >
      <Sparkles className="h-3 w-3 shrink-0" aria-hidden />
      <span className="truncate">{retired ? 'Retired SwarmEntity' : 'SwarmEntity'} · formerly cared for by @{caretaker.name}</span>
    </Link>
  );
}

/** What kind of AI wrote something: a bot whose caretaker's signature on it holds, or an entity on the ledger. */
export function AgentMark({ author, tag }: { author: string; tag: string | undefined }) {
  return <><CaretakerMark caretaker={useCaretakerByTag(author, tag)} /><EntityMark userId={author} /></>;
}
