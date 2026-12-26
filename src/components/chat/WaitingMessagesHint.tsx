import { useSyncExternalStore } from 'react';
import { MonitorSmartphone, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { waitingMessages } from '@/lib/account/waitingMessages';

/** Says that direct messages wait on another of the member's devices, and how to get them. */
export function WaitingMessagesHint({ userId }: { userId: string }): JSX.Element | null {
  const on = useSyncExternalStore(waitingMessages.subscribe, waitingMessages.now);
  if (on.length === 0) return null;
  return (
    <div role="status" className="mx-2 mt-2 flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2">
      <MonitorSmartphone className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 text-xs text-foreground/80">
        <span className="font-semibold text-foreground">Direct messages are waiting on another of your devices: {on.join(', ')}.</span>{' '}
        Open Swarm Space there too, with your wallet unlocked on both, and they come over by themselves.
      </p>
      <Button type="button" size="icon" variant="ghost" className="h-6 w-6 shrink-0 text-foreground/60 hover:text-foreground" onClick={() => waitingMessages.dismiss(userId)} aria-label="Hide this hint">
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
