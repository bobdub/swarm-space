import { useState } from 'react';
import { MicOff, MonitorUp } from 'lucide-react';
import { TileVideo } from '@/components/brain/BrainVideoGrid';
import { cn } from '@/lib/utils';

export interface AvPerson {
  /** Mesh peer id. */
  id: string;
  name: string;
  isSelf: boolean;
  muted: boolean;
  camera: MediaStream | null;
  screen: MediaStream | null;
}

/**
 * Everyone in the meeting. With no screen shared, an even grid; with one, the
 * screen fills the stage with the sharer's camera in its bottom-right corner
 * and everybody else in a row underneath. Plays no sound.
 */
export function MeetingStage({ people }: { people: AvPerson[] }) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const sharers = people.filter((p) => p.screen);
  const sharer = sharers.find((p) => p.id === pickedId) ?? sharers.find((p) => !p.isSelf) ?? sharers[0];

  if (!sharer?.screen) {
    const columns = people.length <= 1 ? 'grid-cols-1'
      : people.length <= 4 ? 'grid-cols-1 min-[480px]:grid-cols-2'
      : people.length <= 9 ? 'grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-3 lg:grid-cols-4';
    return (
      <div className={cn('grid h-full min-h-0 auto-rows-[minmax(6.5rem,1fr)] gap-2 overflow-y-auto', columns)}>
        {people.map((p) => <PersonTile key={p.id} person={p} />)}
      </div>
    );
  }

  const others = people.filter((p) => p.id !== sharer.id);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-black" data-testid="shared-screen">
        <TileVideo
          stream={sharer.screen}
          muted
          screenOf={sharer.isSelf ? undefined : sharer.id}
          screenView="full"
          className="h-full w-full object-contain"
        />
        <span className="absolute left-2 top-2 flex max-w-[70%] items-center gap-1.5 rounded-md bg-black/70 px-2 py-1 text-xs text-white">
          <MonitorUp className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{sharer.isSelf ? 'Your screen' : `${sharer.name}'s screen`}</span>
        </span>
        <PersonTile
          person={sharer}
          className="absolute bottom-3 right-3 aspect-video w-[28%] min-w-28 max-w-60 shadow-xl ring-1 ring-white/30"
        />
      </div>
      {others.length > 0 && (
        <div className="flex h-24 shrink-0 gap-2 overflow-x-auto">
          {others.map((p) => (
            <div key={p.id} className="relative aspect-video h-full shrink-0">
              <PersonTile person={p} className="h-full w-full" />
              {p.screen && (
                <button
                  type="button"
                  onClick={() => setPickedId(p.id)}
                  className="absolute right-1 top-1 flex items-center gap-1 rounded-md bg-black/75 px-2 py-1 text-xs text-white hover:bg-black"
                >
                  <MonitorUp className="h-3.5 w-3.5" /> View screen
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PersonTile({ person, className }: { person: AvPerson; className?: string }) {
  return (
    <div className={cn('relative min-h-0 min-w-0 overflow-hidden rounded-xl bg-card', className)}>
      {person.camera ? (
        <TileVideo stream={person.camera} muted className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 grid place-items-center">
          <span aria-hidden className="grid h-12 max-h-[60%] w-12 place-items-center rounded-full bg-primary/25 text-xl font-semibold text-foreground">
            {Array.from(person.name.trim())[0]?.toUpperCase() ?? '?'}
          </span>
        </div>
      )}
      <span className="absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-0.75rem)] items-center gap-1.5 rounded-md bg-black/70 px-2 py-0.5 text-xs text-white">
        {person.muted && <MicOff aria-label="Muted" className="h-3 w-3 shrink-0" />}
        <span className="truncate">{person.name}{person.isSelf && ' (you)'}</span>
      </span>
    </div>
  );
}
