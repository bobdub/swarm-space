import { ArrowLeftRight, Loader2, Unplug, Waypoints } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { RoomLinkStatus } from '@/lib/streaming/webrtcSignalingBridge.standalone';

/** What a room member's data link is called on screen. */
export function roomLinkLabel(link: Pick<RoomLinkStatus, 'state' | 'hasCarrier'>): { label: string; detail: string } {
  if (link.state === 'direct') return { label: 'Direct', detail: 'Direct data link, checked both ways. Nobody relays for you two.' };
  if (link.state === 'wait') return { label: 'Stabilizing', detail: 'The direct data link is opening or being measured.' };
  return link.hasCarrier
    ? { label: 'Via peer', detail: 'No direct data link yet. Messages go through another peer while it keeps knocking.' }
    : { label: 'No link', detail: 'No direct data link, and no other peer to carry messages. It keeps knocking.' };
}

/** Small marker for one room member's data link. The call's audio and video have their own connection. */
export function RoomLinkBadge({ link, iconOnly = false, className }: { link: RoomLinkStatus | undefined; iconOnly?: boolean; className?: string }) {
  if (!link) return null;
  const { label, detail } = roomLinkLabel(link);
  const Icon = link.state === 'direct' ? ArrowLeftRight : link.state === 'wait' ? Loader2 : link.hasCarrier ? Waypoints : Unplug;
  const rtt = link.state === 'direct' && link.rttMs !== null ? ` · ${link.rttMs} ms` : '';
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-[10px] leading-none',
        link.state === 'direct' ? 'text-emerald-400' : link.state === 'wait' ? 'text-sky-400' : link.hasCarrier ? 'text-amber-400' : 'text-destructive',
        className,
      )}
      title={`${label}${rtt}: ${detail}`}
      aria-label={iconOnly ? `Link: ${label}` : undefined}
      role={iconOnly ? 'img' : undefined}
    >
      <Icon className={cn('h-2.5 w-2.5', link.state === 'wait' && 'animate-spin')} aria-hidden />
      {!iconOnly && <span>{label}{rtt}</span>}
    </span>
  );
}
