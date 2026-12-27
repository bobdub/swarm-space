import { Eye, Loader2, RefreshCw } from 'lucide-react';
import { AvStage } from '@/components/av/AvStage';
import { cn } from '@/lib/utils';
import type { LiveStageState } from './useLiveStage';

/** The normal view of a live stream: a shared screen fills it with the sharer's camera in the corner, otherwise the cameras do. */
export function LiveStage({ stage, className }: { stage: LiveStageState; className?: string }) {
  if (stage.people.length > 0) {
    return (
      <div className={cn('relative', className)}>
        <AvStage people={stage.people} closable className="h-full w-full" />
      </div>
    );
  }
  return (
    <div role="status" className={cn('flex flex-col items-center justify-center gap-2 bg-black p-3 text-center text-xs text-foreground/70', className)}>
      <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
      {stage.connected ? 'Connected. Waiting for the streamer…' : 'Connecting to the stream…'}
    </div>
  );
}

export function ViewerCount({ count, className }: { count: number; className?: string }) {
  const label = `${count} ${count === 1 ? 'viewer' : 'viewers'} connected`;
  return (
    <span className={cn('inline-flex items-center gap-1 text-foreground/70', className)} title={label} aria-label={label}>
      <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {count}
    </span>
  );
}

export function ResyncButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Resync the stream"
      title="Resync the stream"
      className="grid h-7 w-7 place-items-center rounded-full text-foreground/70 hover:bg-muted hover:text-foreground"
    >
      <RefreshCw className="h-3.5 w-3.5" />
    </button>
  );
}
