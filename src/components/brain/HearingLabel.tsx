import type { HearingNote } from '@/lib/brain/hearingNote';
import { cn } from '@/lib/utils';

const TONE: Record<HearingNote['tone'], string> = {
  good: 'text-emerald-400',
  quiet: 'text-foreground/50',
  warn: 'text-amber-400',
};

/** Says beside a person's name whether they can hear you. */
export function HearingLabel({ note, className }: { note: HearingNote | null; className?: string }) {
  if (!note) return null;
  return <span className={cn('text-[10px] leading-tight', TONE[note.tone], className)} title={note.detail}>{note.label}</span>;
}
