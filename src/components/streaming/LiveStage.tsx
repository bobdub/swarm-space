import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Loader2, RefreshCw, Users } from 'lucide-react';
import { AvStage } from '@/components/av/AvStage';
import { Button } from '@/components/ui/button';
import { ROLEPLAY_PATH } from '@/lib/roleplay/roleplayPath';
import { callRoomOf, isGameStream } from '@/lib/streaming/gameStream';
import { cn } from '@/lib/utils';
import type { StreamRoom } from '@/types/streaming';
import type { LiveStageState } from './useLiveStage';

const GameStage = lazy(() => import('./GameStage'));

/** The normal view of a live stream: a shared screen fills it with the sharer's camera in the corner, otherwise the cameras do. A game shows its board. */
export function LiveStage({ room, stage, className }: { room: StreamRoom; stage: LiveStageState; className?: string }) {
  if (isGameStream(room) && stage.isHost) {
    return (
      <div className={cn('flex flex-col items-center justify-center gap-3 bg-black p-3 text-center text-sm text-foreground/80', className)}>
        You are streaming your game.
        <Button asChild size="sm" variant="secondary"><Link to={ROLEPLAY_PATH}>Back to the game</Link></Button>
      </div>
    );
  }
  if (isGameStream(room) && stage.connected) {
    return (
      <div className={className}>
        <Suspense fallback={<div className="h-full bg-[#050819]" />}><GameStage people={stage.people} gameRoom={callRoomOf(room)} /></Suspense>
      </div>
    );
  }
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

/** The streamer sees who came in apart from who only looks on; anyone else sees one number. */
export function Audience({ stage, className }: { stage: LiveStageState; className?: string }) {
  if (!stage.isHost) return <ViewerCount count={stage.viewers} className={className} />;
  const { present, watching } = stage;
  return (
    <span
      role="status"
      aria-label={`${present} ${present === 1 ? 'guest' : 'guests'} present, ${watching} watching`}
      title="Present: guests who joined the room. Watching: people viewing without joining."
      className={cn('inline-flex items-center gap-3 whitespace-nowrap normal-case tracking-normal text-foreground/80', className)}
    >
      <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" aria-hidden="true" /> {present} present</span>
      <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" aria-hidden="true" /> {watching} watching</span>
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
