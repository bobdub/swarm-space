import { useEffect, useMemo, useState } from 'react';
import type { LogEntry } from '@/lib/roleplay/log';
import { findText, itemText, revisitText } from './entryText';

const isItemNews = (e: LogEntry): e is Extract<LogEntry, { kind: 'item' | 'reward' | 'gift' | 'sent' | 'swap' }> =>
  e.kind === 'item' || e.kind === 'reward' || e.kind === 'gift' || e.kind === 'sent' || e.kind === 'swap';

/** How long a new line of story stays over the board. */
const CAPTION_MS = 20_000;

/** The newest line of the story, find on a square or news of an item, over the board for a while so nobody has to watch the log. */
export function StoryCaption({ log, selfId, watching = false }: {
  log: readonly LogEntry[];
  selfId: string;
  /** For a stream's viewers, who have no log beside the board: dice too, and the last line there was as they came. */
  watching?: boolean;
}) {
  const last = useMemo(() => [...log].reverse().find((e) => e.kind === 'story' || e.kind === 'scene' || e.kind === 'square' || e.kind === 'revisit' || isItemNews(e) || (watching && e.kind === 'roll')), [log, watching]);
  const [goneId, setGoneId] = useState(watching ? undefined : last?.id);
  useEffect(() => {
    if (!last || last.id === goneId) return;
    const timer = window.setTimeout(() => setGoneId(last.id), CAPTION_MS);
    return () => window.clearTimeout(timer);
  }, [last, goneId]);
  const shown = !last || last.id === goneId ? null
    : last.kind === 'square' ? findText(last, selfId)
      : last.kind === 'revisit' ? revisitText(last, selfId)
      : isItemNews(last) ? itemText(last, selfId)
      : last.kind === 'roll' ? `${last.name} rolled ${last.value}`
        : last.kind === 'story' || last.kind === 'scene' ? last.text : null;
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex justify-center">
      {shown && (
        // The padding stays outside the clamp, or the line after the last one shows through it.
        <div className="min-w-0 max-w-xl rounded-xl bg-background/85 px-3 py-1.5">
          <p className="line-clamp-2 whitespace-pre-wrap text-center text-sm [overflow-wrap:anywhere] md:line-clamp-4 md:text-base md:short:line-clamp-2 md:short:text-sm">{shown}</p>
        </div>
      )}
    </div>
  );
}
