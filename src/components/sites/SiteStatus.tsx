import { useSyncExternalStore } from 'react';
import { CloudOff, Hourglass, Users } from 'lucide-react';
import { siteSpread, subscribeSiteSpread, type SiteSpread } from '@/lib/sites/siteSync';
import { cn } from '@/lib/utils';

function describe({ here, holders, peers }: SiteSpread) {
  const online = `On ${holders} connected ${holders === 1 ? 'peer' : 'peers'}`;
  if (here === 'none') {
    return holders
      ? { Icon: Users, label: online, detail: 'Not on this device yet. It can be fetched from the peers who have it.' }
      : { Icon: Hourglass, label: 'Page not here yet', detail: 'Only its record has arrived. The page follows when someone who has it connects.' };
  }
  if (here === 'older') return { Icon: CloudOff, label: 'Saved copy', detail: "An older version, saved on this device. The newest one hasn't arrived yet." };
  if (!peers) return { Icon: CloudOff, label: 'Saved copy', detail: 'Saved on this device. Nobody is connected to check for a newer version.' };
  return holders
    ? { Icon: Users, label: online, detail: 'On this device too. Peers who have the page pass it on when its author is offline.' }
    : { Icon: Hourglass, label: 'No connected peer has it yet', detail: 'On this device. Peers who are connected are sent it.' };
}

/** Where a site's newest page is right now: with connected peers, or only as a copy on this device. */
export function SiteStatus({ address, className }: { address: string; className?: string }) {
  // As text, so that the same answer is the same value.
  const spread = useSyncExternalStore(subscribeSiteSpread, () => JSON.stringify(siteSpread(address)));
  const { Icon, label, detail } = describe(JSON.parse(spread) as SiteSpread);
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 text-xs text-foreground/60', className)} title={detail}>
      <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
    </span>
  );
}
