import type { ComponentProps } from 'react';
import { MonitorPlay } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { shareLabel } from './AvStage';
import type { AvPerson } from './avPeople';
import { reopenShare, useShownPeople } from './closedShares';

/** Opens the screen shares this person closed. Only there while one of them still runs. */
export function WatchAgainButton({ people, ...button }: { people: AvPerson[] } & ComponentProps<typeof Button>) {
  const closed = useShownPeople(people).filter((p) => p.closedScreen);
  if (closed.length === 0) return null;
  const label = closed.length > 1 ? `Watch ${closed.length} shared screens` : `Watch ${shareLabel(closed[0])}`;
  return (
    <Button type="button" {...button} onClick={() => closed.forEach((p) => reopenShare(p.closedScreen!))} aria-label={label} title={label}>
      <MonitorPlay className="h-4 w-4" />
    </Button>
  );
}
