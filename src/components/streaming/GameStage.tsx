import { useMemo, useState } from 'react';
import { Loader2, Mic, MicOff } from 'lucide-react';
import type { AvPerson } from '@/components/av/avPeople';
import { useIsCameraHidden } from '@/components/av/closedShares';
import { HideCameraButton } from '@/components/av/HideCameraButton';
import { TileVideo } from '@/components/av/TileVideo';
import { HologramBoard, type BoardPiece } from '@/components/roleplay/HologramBoard';
import { SharedScreen } from '@/components/roleplay/SharedScreen';
import { StoryCaption } from '@/components/roleplay/StoryCaption';
import { StyleBadge } from '@/components/roleplay/StyleBadge';
import { healthOf } from '@/lib/roleplay/savedGame';
import { useWatchedTable } from '@/hooks/useWatchedTable';
import { cn } from '@/lib/utils';

const noMoves = () => undefined;

/** A streamed Roleplay game for its viewers: the board to turn and look at, the players along its top, and the story. */
export default function GameStage({ people, gameRoom }: { people: AvPerson[]; gameRoom: string }) {
  const { players, game, log, dm } = useWatchedTable(gameRoom);
  const isCameraHidden = useIsCameraHidden();
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const [screenId, setScreenId] = useState<string | null>(null);
  const inCall = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const pieces = useMemo<BoardPiece[]>(() => [...players].map(([id, p]) => ({
    id, name: p.character.name, style: p.character.style, place: game?.places[id] ?? p.spawn,
    isSelf: false, isDm: id === dm, danger: game?.dangers[id] ?? null, health: id === dm ? null : healthOf(game?.shares[id]),
  })), [players, game, dm]);
  const sharer = screenId ? inCall.get(screenId) : undefined;

  if (players.size === 0) {
    return (
      <div role="status" className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-foreground/70">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" /> Finding the game…
      </div>
    );
  }
  return (
    // Its own layer: the names over the pieces must not climb over the page's bars.
    <div className="relative isolate flex h-full flex-col bg-[#050819]">
      <ul aria-label="Players" className="flex shrink-0 gap-1.5 overflow-x-auto p-1.5">
        {[...players].map(([id, { character }]) => {
          const person = inCall.get(id);
          const hidden = isCameraHidden(id);
          return (
            <li key={id} className={cn('flex shrink-0 items-center gap-1.5 rounded-lg border bg-card/90 p-1 text-xs', id === dm ? 'border-gold/70' : 'border-border')}>
              <button type="button" aria-label={`Find ${character.name}`} onClick={() => setFocus({ id })} className="flex min-h-9 items-center gap-1.5 text-left">
                <StyleBadge style={character.style} />
                <span>
                  <span className="block max-w-24 truncate font-medium">{character.name}</span>
                  <span className="flex items-center gap-1 text-foreground/70">
                    {person && !person.muted
                      ? <Mic aria-label="Mic on" className="h-3 w-3 text-accent" /> : <MicOff aria-label="Mic off" className="h-3 w-3" />}
                    {id === dm && 'Dragon-Master'}
                  </span>
                </span>
              </button>
              {person?.camera && (
                <span className="relative h-10 w-14 overflow-hidden rounded bg-black">
                  {!hidden && <TileVideo stream={person.camera} muted className="h-full w-full object-cover" />}
                  <HideCameraButton peerId={id} name={character.name} hidden={hidden} />
                </span>
              )}
              {person?.screen && (
                <button type="button" aria-label={`Enlarge ${character.name}'s screen`} title="Enlarge" onClick={() => setScreenId(id)} className="h-10 w-16 overflow-hidden rounded border border-primary/70 bg-black">
                  <TileVideo stream={person.screen} muted screenOf={id} screenView="preview" className="h-full w-full object-contain" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="relative min-h-0 flex-1">
        <HologramBoard pieces={pieces} opened={game?.opened ?? ''} canMove={false} onMove={noMoves} focus={focus} />
        <StoryCaption log={log} selfId="" watching />
      </div>
      {sharer?.screen && (
        <SharedScreen person={sharer} name={players.get(sharer.id)?.character.name ?? sharer.name} onClose={() => setScreenId(null)} />
      )}
    </div>
  );
}
