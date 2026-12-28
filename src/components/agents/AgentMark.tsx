import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import { Link } from 'react-router-dom';
import { caretakerOf, readAgentTag, type Caretaker } from '@/lib/agents/agentVouch';

function Mark({ caretaker, className = '' }: { caretaker: Caretaker | null; className?: string }) {
  if (!caretaker) return null;
  return (
    <Link
      to={`/u/${caretaker.id}`}
      title={`An AI bot. ${caretaker.name} answers for it and relays what it does.`}
      className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 font-sans text-xs normal-case tracking-normal text-foreground/75 hover:text-foreground ${className}`}
    >
      <Bot className="h-3 w-3 shrink-0" aria-hidden /> <span className="truncate">Agent · via @{caretaker.name}</span>
    </Link>
  );
}

function useCaretaker(find: () => Promise<Caretaker | null>, key: string): Caretaker | null {
  const [found, setFound] = useState<{ key: string; caretaker: Caretaker | null }>();
  useEffect(() => {
    let live = true;
    find().then((caretaker) => { if (live) setFound({ key, caretaker }); }, () => undefined);
    return () => { live = false; };
    // `key` stands for everything `find` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found?.key === key ? found.caretaker : null;
}

/** Who answers for the bot that wrote this, once their signature holds. Nothing for a person. */
export function AgentMark({ author, tag }: { author: string; tag: string | undefined }) {
  return <Mark caretaker={useCaretaker(() => readAgentTag(author, tag), `${author}\n${tag ?? ''}`)} />;
}

export function AgentProfileMark({ userId }: { userId: string }) {
  return <Mark caretaker={useCaretaker(() => caretakerOf(userId), userId)} />;
}
