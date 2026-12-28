import { Mic, MicOff } from 'lucide-react';
import type { AvPerson } from '@/components/av/avPeople';
import { useIsCameraHidden } from '@/components/av/closedShares';
import { HideCameraButton } from '@/components/av/HideCameraButton';
import { TileVideo } from '@/components/av/TileVideo';
import { Button } from '@/components/ui/button';
import type { Item } from '@/lib/roleplay/items';
import { SKILLS, type Character } from '@/lib/roleplay/character';
import { cn } from '@/lib/utils';
import { StyleBadge } from './StyleBadge';

export interface RailPlayer {
  person: AvPerson;
  /** Null while the call has reached them but their character has not arrived. */
  character: Character | null;
  isDm: boolean;
  /** What they carry. */
  items?: readonly Item[];
  /** Their place in the turn order, and whether it is their turn. */
  turn?: { place: number; now: boolean };
}

/**
 * Everyone at the table, on the gameboard: a column over its side on wide
 * screens, a strip along its top on phones. Each player's camera and shared screen sit right beside
 * their character's badge. Voices are played by PersistentAudioLayer.
 */
export function PlayerRail({ players, openId, onOpen, onHandDm, onWatch }: {
  players: RailPlayer[];
  openId: string | null;
  onOpen: (id: string) => void;
  /** Set only for the Dragon-Master. */
  onHandDm?: (id: string) => void;
  onWatch: (id: string) => void;
}) {
  const isCameraHidden = useIsCameraHidden();
  return (
    <ul
      aria-label="Players"
      className="z-10 flex shrink-0 items-start gap-2 overflow-x-auto p-2 md:pointer-events-none md:absolute md:inset-y-0 md:left-0 md:w-56 md:flex-col md:overflow-x-hidden md:overflow-y-auto"
    >
      {players.map(({ person: p, character, isDm, turn, items }) => {
        const cameraHidden = !p.isSelf && isCameraHidden(p.id);
        const open = openId === p.id && !!character;
        return (
          <li key={p.id} className={cn('pointer-events-auto shrink-0 rounded-xl border bg-card/90 p-1.5 md:w-full', isDm ? 'border-gold/70' : turn?.now ? 'border-accent' : 'border-border')}>
            <div className="flex items-center gap-1.5 md:flex-wrap">
              <button
                type="button"
                aria-expanded={open}
                aria-label={`Find ${character?.name ?? p.name} and show skills and items`}
                disabled={!character}
                onClick={() => onOpen(p.id)}
                className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg text-left"
              >
                {character ? <StyleBadge style={character.style} /> : <span className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-muted" />}
                <span className="min-w-0 max-w-36 md:max-w-none">
                  <span className="block truncate text-sm font-medium">{character?.name ?? p.name}</span>
                  <span className="flex items-center gap-1 whitespace-nowrap text-xs text-foreground/70">
                    {p.muted
                      ? <MicOff aria-label="Mic off" className="h-3.5 w-3.5" />
                      : <Mic aria-label="Mic on" className="h-3.5 w-3.5 text-accent" />}
                    {!character ? 'Joining' : isDm ? 'Dragon-Master' : p.isSelf && !turn?.now ? 'You' : null}
                    {turn && <span className={turn.now ? 'font-medium text-accent' : ''}>{turn.now ? (p.isSelf ? 'Your turn' : 'Rolls now') : `${p.isSelf ? '· turn' : 'Turn'} ${turn.place}`}</span>}
                  </span>
                </span>
              </button>
              {(p.camera || p.screen) && (
                <div className="flex shrink-0 gap-1.5 md:basis-full md:pl-11">
                  {p.camera && (
                    <div className="relative h-11 w-14 shrink-0 overflow-hidden rounded-md bg-black md:h-14 md:w-16">
                      {!cameraHidden && <TileVideo stream={p.camera} muted className={cn('h-full w-full object-cover', p.isSelf && '-scale-x-100')} />}
                      {!p.isSelf && <HideCameraButton peerId={p.id} name={character?.name ?? p.name} hidden={cameraHidden} />}
                    </div>
                  )}
                  {p.screen && (
                    <button
                      type="button"
                      aria-label={p.isSelf ? 'Enlarge your shared screen' : `Enlarge ${character?.name ?? p.name}'s screen`}
                      title="Enlarge"
                      onClick={() => onWatch(p.id)}
                      className="h-11 w-16 md:h-14 md:w-[4.5rem] shrink-0 overflow-hidden rounded-md border border-primary/70 bg-black"
                    >
                      <TileVideo stream={p.screen} muted screenOf={p.isSelf ? undefined : p.id} screenView="preview" className="h-full w-full object-contain" />
                    </button>
                  )}
                </div>
              )}
            </div>
            {open && (
              <div className="mt-1.5 border-t border-border pt-1.5">
                <dl className="grid grid-cols-2 gap-x-3 text-xs">
                  {SKILLS.map((skill) => (
                    <div key={skill} className="flex justify-between gap-1 py-0.5">
                      <dt className="capitalize text-foreground/70">{skill}</dt>
                      <dd className="tabular-nums">{character.skills[skill]}</dd>
                    </div>
                  ))}
                </dl>
                {!isDm && (
                  <p className="mt-1 max-h-24 overflow-y-auto border-t border-border pt-1 text-xs [overflow-wrap:anywhere]">
                    <span className="text-foreground/70">Carries: </span>
                    {items?.length ? items.map((i) => `${i.quantity} ${i.name}`).join(', ') : 'nothing yet'}
                  </p>
                )}
                {onHandDm && !p.isSelf && (
                  <Button size="sm" variant="outline" className="mt-1.5 w-full" onClick={() => onHandDm(p.id)}>Make Dragon-Master</Button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
