/**
 * AvStage — the one grid for a call's cameras and screen shares, used in the
 * Brain, on every page while Brain-synced, and in meeting rooms. Layout only:
 * the caller gives it a box to fill. Every stream is drawn once.
 *
 * Nobody sharing: one tile each. Someone sharing: their share fills the main
 * slot with their camera small in its bottom-right corner, and everyone else
 * sits in a strip above. With several shares the others wait in the strip as
 * thumbnails; tapping one makes it the large one. `closable` puts an
 * X on someone else's share, for a stage with no window bar of its own. A
 * button on the tile of whoever's share is closed opens it again. Every other
 * person's camera has a button that hides it, for this viewer only.
 *
 * It makes no sound: PersistentAudioLayer plays every voice.
 */
import { useState } from 'react';
import { Mic, MicOff, MonitorUp, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { HideCameraButton } from './HideCameraButton';
import { TileVideo } from './TileVideo';
import { mainSharer, type AvPerson } from './avPeople';
import { closeShare, reopenShare, useShownPeople, type ShownPerson } from './closedShares';

interface AvStageProps {
  people: AvPerson[];
  /** Quality asked of the large share. The strip's thumbnails always ask for `preview`. */
  shareView?: 'full' | 'preview';
  closable?: boolean;
  className?: string;
}

export function AvStage({ people: everyone, shareView = 'full', closable = false, className }: AvStageProps) {
  const people = useShownPeople(everyone);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const sharer = mainSharer(people, pickedId);
  const reopen = (p: ShownPerson) => { setPickedId(p.id); reopenShare(p.closedScreen!); };

  if (!sharer) {
    const columns = Math.ceil(Math.sqrt(people.length));
    return (
      <div
        data-testid="av-grid"
        className={cn('grid min-h-0 gap-1 bg-black p-1', className)}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: 'minmax(0, 1fr)' }}
      >
        {people.map((p) => <PersonTile key={p.id} person={p} onReopen={reopen} />)}
      </div>
    );
  }

  const others = people.filter((p) => p.id !== sharer.id);
  return (
    <div className={cn('flex min-h-0 flex-col gap-1 bg-black p-1', className)}>
      {others.length > 0 && (
        <div data-testid="av-strip" className="flex h-14 shrink-0 gap-1 overflow-x-auto">
          {others.map((p) => (
            <div key={p.id} className="flex shrink-0 gap-1">
              {p.screen && (
                <button
                  type="button"
                  onClick={() => setPickedId(p.id)}
                  aria-label={`Watch ${shareLabel(p)}`}
                  title={`Watch ${shareLabel(p)}`}
                  className="relative w-24 overflow-hidden rounded border border-primary/60"
                >
                  <TileVideo stream={p.screen} muted screenOf={p.isSelf ? undefined : p.id} screenView="preview" className="h-full w-full object-contain" />
                  <TileLabel icon={<MonitorUp className="h-3 w-3 shrink-0 text-primary" />} text={shareLabel(p)} />
                </button>
              )}
              <PersonTile person={p} onReopen={reopen} className="w-20" />
            </div>
          ))}
        </div>
      )}
      <div data-testid="av-main" className="relative min-h-0 flex-1 overflow-hidden rounded">
        <TileVideo
          key={sharer.id}
          stream={sharer.screen!}
          muted
          screenOf={sharer.isSelf ? undefined : sharer.id}
          screenView={shareView}
          className="h-full w-full object-contain"
        />
        {closable && !sharer.isSelf && (
          <button
            type="button"
            onClick={() => closeShare(sharer.screen!)}
            aria-label={`Close ${shareLabel(sharer)}`}
            title={`Close ${shareLabel(sharer)}`}
            className="absolute right-1 top-1 grid h-9 w-9 place-items-center rounded-full border border-white/40 bg-black/75 text-white hover:bg-black"
          >
            <X className="h-5 w-5" />
          </button>
        )}
        {sharer.camera && (
          <div data-testid="av-sharer-camera" className="absolute bottom-1 right-1 aspect-[4/3] w-1/4 min-w-[72px] max-w-[200px] shadow-lg">
            <PersonTile person={sharer} className="h-full w-full ring-1 ring-border" />
          </div>
        )}
        {sharer.cameraHidden && (
          <HideCameraButton peerId={sharer.id} name={sharer.name} hidden className="bottom-0 left-auto right-0 top-auto grid place-items-center" />
        )}
      </div>
    </div>
  );
}

export function shareLabel(p: AvPerson): string {
  return p.isSelf ? 'Your screen' : `${p.name}'s screen`;
}

/** A camera, or the person's initial while it is off. */
function PersonTile({ person, onReopen, className }: {
  person: ShownPerson;
  onReopen?: (person: ShownPerson) => void;
  className?: string;
}) {
  return (
    <div className={cn('relative min-h-0 min-w-0 overflow-hidden rounded bg-muted', className)}>
      {person.camera ? (
        <TileVideo stream={person.camera} muted className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center pb-3 text-lg font-semibold text-muted-foreground" aria-hidden="true">
          {(Array.from(person.name)[0] ?? '?').toUpperCase()}
        </div>
      )}
      {!person.isSelf && (person.camera || person.cameraHidden) && (
        <HideCameraButton peerId={person.id} name={person.name} hidden={!!person.cameraHidden} />
      )}
      {person.closedScreen && onReopen && (
        <button
          type="button"
          onClick={() => onReopen(person)}
          aria-label={`Watch ${shareLabel(person)}`}
          title={`Watch ${shareLabel(person)}`}
          className="absolute right-0.5 top-0.5 grid h-8 w-8 place-items-center rounded-full border border-primary/60 bg-black/75 text-primary hover:bg-black"
        >
          <MonitorUp className="h-4 w-4" />
        </button>
      )}
      <TileLabel
        icon={person.muted
          ? <MicOff className="h-3 w-3 shrink-0 text-destructive" aria-label="Muted" />
          : <Mic className="h-3 w-3 shrink-0 text-emerald-400" aria-label="Mic on" />}
        text={person.name}
      />
    </div>
  );
}

function TileLabel({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/80 to-transparent px-1 py-0.5 text-[10px] text-white">
      {icon}
      <span className="truncate">{text}</span>
    </div>
  );
}
