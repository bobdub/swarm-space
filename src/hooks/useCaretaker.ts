import { useEffect, useState } from 'react';
import { caretakerOf, readAgentTag, type Caretaker } from '@/lib/agents/agentVouch';

function useFound(find: () => Promise<Caretaker | null>, key: string): Caretaker | null {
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

/** Who answers for the bot that wrote this, once their signature holds; null for a person. */
export const useCaretakerByTag = (author: string, tag: string | undefined): Caretaker | null =>
  useFound(() => readAgentTag(author, tag), `${author}\n${tag ?? ''}`);

/** Who answers for this account; null for a person, and until it is known. */
export const useCaretakerOf = (userId: string | undefined): Caretaker | null =>
  useFound(async () => (userId ? caretakerOf(userId) : null), userId ?? '');
