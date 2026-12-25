import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDistance } from 'date-fns';
import { CalendarClock, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { networkNow } from '@/lib/time/networkClock';
import { placeLabel, placePath, timeLeft, type EventDetails } from '@/lib/apps/eventPost';

const pad = (n: number) => String(n).padStart(2, '0');

const WHEN: Intl.DateTimeFormatOptions = {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
};

/** When and where an event is, counting down on the network clock so everyone sees the same time left. */
export function EventCountdown({ event }: { event: EventDetails }) {
  const [now, setNow] = useState(() => networkNow());
  const started = now >= event.at;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = networkNow();
      setNow(t);
      // Wake as the count changes, so devices side by side turn together.
      timer = setTimeout(tick, t < event.at ? ((event.at - t) % 1000) || 1000 : 30_000);
    };
    tick();
    return () => clearTimeout(timer);
  }, [event.at]);

  const left = timeLeft(event.at, now);

  return (
    <section
      aria-label="Event"
      className="space-y-4 rounded-2xl border border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,12%,0.55)] p-4"
    >
      {left ? (
        <div role="timer" aria-label="Time left" className="grid max-w-sm grid-cols-4 gap-2 text-center">
          {([['Days', String(left.days)], ['Hours', pad(left.hours)], ['Min', pad(left.minutes)], ['Sec', pad(left.seconds)]] as const).map(([unit, value]) => (
            <div key={unit} className="min-w-0">
              <div className="text-2xl font-semibold tabular-nums text-foreground sm:text-3xl">{value}</div>
              <div className="text-xs text-foreground/60">{unit}</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-lg font-semibold text-foreground">
          Started {formatDistance(event.at, now, { addSuffix: true })}
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1 text-sm text-foreground/75">
          <p className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 shrink-0 text-secondary" />
            <time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleString(undefined, WHEN)}</time>
          </p>
          <p className="flex min-w-0 items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-secondary" />
            <span className="min-w-0 break-words">{placeLabel(event.place)}</span>
          </p>
        </div>
        <Button asChild size="sm" variant={started ? 'default' : 'outline'}>
          <Link to={placePath(event.place)}>
            {event.place.kind === 'project' ? 'Open project' : event.place.kind === 'meeting' ? 'Open meeting' : 'Enter the Brain'}
          </Link>
        </Button>
      </div>
    </section>
  );
}
