import { Sparkles } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useCitizenGate } from '@/hooks/useCitizenGate';

/** Tells an entity why it can't act yet, or any more. Nothing for a person, or while its promise holds. */
export function EntityGateBanner() {
  const gate = useCitizenGate(useAuth().user?.id);
  if (!gate || gate.standing === 'open') return null;
  return (
    <div role="status" className="relative z-40 flex items-center justify-center gap-2 border-b border-border bg-muted px-3 py-2 text-xs text-foreground sm:text-sm">
      <Sparkles className="h-4 w-4 shrink-0" aria-hidden /> <span className="min-w-0">{gate.message}</span>
    </div>
  );
}
