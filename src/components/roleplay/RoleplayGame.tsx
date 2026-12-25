import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff, Wifi, WifiOff, X } from 'lucide-react';
import { CallControl } from '@/components/av/CallControl';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import { TileVideo } from '@/components/av/TileVideo';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useP2PContext } from '@/contexts/P2PContext';
import { useBag } from '@/hooks/useBag';
import { useMeetingCall } from '@/hooks/useMeetingCall';
import { useRoleplayTable } from '@/hooks/useRoleplayTable';
import type { UserMeta } from '@/lib/auth';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import type { Character } from '@/lib/roleplay/character';
import { publishGamePost } from '@/lib/roleplay/gamePost';
import { ROLEPLAY_ROOM_ID, roleplayUrl } from '@/lib/roleplay/roleplayPath';
import type { Phase } from '@/lib/roleplay/roleplayTable';
import { DIRECTIONS, stepPlace } from '@/lib/roleplay/squares';
import { cn } from '@/lib/utils';
import { DicePanel } from './DicePanel';
import { DragonMasterBar } from './DragonMasterBar';
import { findText } from './entryText';
import { HologramBoard, type BoardPiece } from './HologramBoard';
import { ItemsPanel } from './ItemsPanel';
import { PlayerRail, type RailPlayer } from './PlayerRail';
import { RoomLog } from './RoomLog';

const PHASE_TEXT: Record<Phase, string> = { waiting: 'Not started', live: 'Game on', ended: 'Game over' };
/** How long a new line of story stays over the board. */
const CAPTION_MS = 20_000;

/** The gameboard. Entering joins the shared room's call; leaving ends it. */
export function RoleplayGame({ user, selfPeerId, character, startWithMic, onLeave }: {
  user: UserMeta;
  selfPeerId: string;
  character: Character;
  startWithMic: boolean;
  onLeave: () => void;
}) {
  const { isEnabled, isConnecting, enable, stats, announceContent, broadcastPost } = useP2PContext();
  // Entering is the player's word that they want to be connected; later on
  // they may switch networking off, and that stands.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    if (!isEnabled && !isConnecting) void enable().catch(() => undefined);
  }, [isEnabled, isConnecting, enable]);

  const call = useMeetingCall(ROLEPLAY_ROOM_ID, user, false, startWithMic);
  const { people } = call;
  const others = useMemo(() => people.filter((p) => !p.isSelf).map((p) => p.id), [people]);
  const { table, view } = useRoleplayTable(selfPeerId, user.id, character, others);
  const { players, game, log, saves } = view;
  const bag = useBag(user.id, game?.id ?? '', game?.shares[selfPeerId]?.found);
  const dm = table.dm();
  const isDm = table.isDm();
  const phase = game?.phase ?? 'waiting';

  const rail = useMemo<RailPlayer[]>(() => {
    const inCall = new Set(people.map((p) => (p.isSelf ? selfPeerId : p.id)));
    return [
      ...people.map((p) => {
        const id = p.isSelf ? selfPeerId : p.id;
        return { person: { ...p, id }, character: players.get(id)?.character ?? null, isDm: id === dm };
      }),
      // Playing already, while their call is still being set up.
      ...[...players].filter(([id]) => !inCall.has(id)).map(([id, p]) => ({
        person: { id, name: p.character.name, isSelf: false, muted: true, camera: null, screen: null },
        character: p.character,
        isDm: id === dm,
      })),
    ];
  }, [people, players, dm, selfPeerId]);

  const pieces = useMemo<BoardPiece[]>(() => [...players].map(([id, p]) => ({
    id,
    name: p.character.name,
    style: p.character.style,
    place: game?.places[id] ?? p.spawn,
    isSelf: id === selfPeerId,
    isDm: id === dm,
    danger: game?.dangers[id] ?? null,
  })), [players, game, dm, selfPeerId]);

  const [openId, setOpenId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const openPlayer = (id: string) => {
    setOpenId((held) => (held === id ? null : id));
    setFocus({ id });
  };
  const move = useCallback((id: string, place: BoardPiece['place'], done: boolean) => table.move(id, place, done), [table]);

  const myPlace = game?.places[selfPeerId] ?? players.get(selfPeerId)?.spawn;
  const moving = phase === 'live' && !!dm;
  const blocked = moving && myPlace ? DIRECTIONS.filter((d) => !stepPlace(myPlace, d)) : [];
  // Turn the board after our own piece once it has arrived on a new square.
  const arrival = useMemo(() => [...log].reverse().find((e) => e.kind === 'square' && e.to === selfPeerId)?.id, [log, selfPeerId]);
  const seenArrival = useRef(arrival);
  useEffect(() => {
    if (seenArrival.current === arrival) return;
    seenArrival.current = arrival;
    setFocus({ id: selfPeerId });
  }, [arrival, selfPeerId]);
  const asks = useMemo(() => Object.entries(game?.asks ?? {}).flatMap(([id, a]) => {
    const who = players.get(id)?.character.name;
    return who ? [{ id, who, toward: a.toward }] : [];
  }), [game, players]);

  // Dangers whose scene the Dragon-Master has yet to tell.
  const dangers = useMemo(() => Object.entries(game?.dangers ?? {}).flatMap(([id, d]) => {
    const who = players.get(id)?.character.name;
    return who && !d.told ? [{ id, who, level: d.level }] : [];
  }), [game, players]);

  const canPost = canUseMemberFeatures(user);
  const post = (text: string) => {
    publishGamePost(user, text, { announceContent, broadcastPost })
      .then(() => toast.success("The game's story is posted on your channel"))
      .catch(() => toast.error('The story could not be posted', {
        duration: Infinity,
        action: { label: 'Try again', onClick: () => post(text) },
      }));
  };
  const endGame = () => {
    const text = table.end();
    if (!text) return;
    if (canPost) post(text);
    else {
      toast('Guests cannot post, so the story was not posted', {
        duration: Infinity,
        action: {
          label: 'Copy it',
          onClick: () => { navigator.clipboard.writeText(text).then(() => toast.success('Story copied'), () => toast.error('Could not copy the story')); },
        },
      });
    }
  };

  const [watchedId, setWatchedId] = useState<string | null>(null);
  const watched = rail.find((p) => p.person.id === watchedId && p.person.screen);

  const [tab, setTab] = useState<'log' | 'items'>('log');
  const ownLog = useMemo(() => log.filter((e) => e.from === selfPeerId), [log, selfPeerId]);

  return (
    <div className="fixed inset-0 z-20 flex h-[100dvh] flex-col bg-background">
      <header className="flex shrink-0 items-center gap-3 px-3 py-2">
        <h1 className="sr-only text-base sm:not-sr-only sm:truncate font-semibold">Roleplay</h1>
        <span role="status" className={cn('shrink-0 text-sm', phase === 'live' ? 'text-gold' : 'text-foreground/60')}>{PHASE_TEXT[phase]}</span>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <Connection
            others={others.length}
            online={stats.status === 'online'}
            connecting={isConnecting || stats.status === 'connecting' || stats.status === 'waiting'}
            onReconnect={() => void enable().catch(() => undefined)}
          />
          <CopyLinkButton url={roleplayUrl(window.location.origin, selfPeerId)} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 md:flex-row">
        <section aria-label="Gameboard" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-[#050819]">
            <PlayerRail
              players={rail}
              openId={openId}
              onOpen={openPlayer}
              onHandDm={isDm ? (id) => table.handDmTo(id) : undefined}
              onWatch={setWatchedId}
            />
            <div className="min-h-0 flex-1"><HologramBoard pieces={pieces} canMove={isDm} onMove={move} focus={focus} /></div>
            <StoryCaption log={log} selfId={selfPeerId} />
            {watched && (
              <div className="absolute inset-0 z-20 flex flex-col bg-black">
                <div className="flex items-center justify-between px-3 py-1 text-sm">
                  {watched.person.isSelf ? 'Your screen' : `${watched.character?.name ?? watched.person.name}'s screen`}
                  <Button size="icon" variant="ghost" aria-label="Back to the board" onClick={() => setWatchedId(null)}><X className="h-5 w-5" /></Button>
                </div>
                <TileVideo
                  stream={watched.person.screen!}
                  muted
                  screenOf={watched.person.isSelf ? undefined : watched.person.id}
                  screenView="full"
                  className="min-h-0 w-full flex-1 object-contain"
                />
              </div>
            )}
          </div>
          <DragonMasterBar
            isDm={isDm}
            seatFree={!dm}
            phase={phase}
            onClaim={() => table.claimDm()}
            canPost={canPost}
            dangers={dangers}
            saves={saves}
            asks={asks}
            onRule={(id, moves) => table.rule(id, moves)}
            onStart={() => table.start()}
            onEnd={endGame}
            onSave={() => { if (table.save()) toast.success('Game saved for everyone at the table', { id: 'roleplay-save' }); }}
            onResume={(id) => table.resume(id)}
            onScene={(id, text) => table.tellScene(id, text)}
            onPassDanger={(id) => table.passDanger(id)}
            onNarrate={(text) => table.narrate(text)}
          />
        </section>

        <aside className="flex h-[46%] short:h-1/2 min-h-0 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card md:h-auto md:w-80">
          <DicePanel
            ownLog={ownLog}
            moving={moving}
            waiting={moving && !!game?.asks[selfPeerId]}
            blocked={blocked}
            onRoll={(value, toward) => table.roll(value, toward)}
          />
          <div role="tablist" aria-label="Log and items" className="flex shrink-0 border-y border-border">
            {(['log', 'items'] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`roleplay-tab-${id}`}
                aria-selected={tab === id}
                aria-controls="roleplay-tabpanel"
                onClick={() => setTab(id)}
                className={cn('h-10 flex-1 text-sm', tab === id ? 'bg-muted/60 font-medium' : 'text-foreground/70')}
              >
                {id === 'log' ? 'Room log' : 'My items'}
              </button>
            ))}
          </div>
          <div id="roleplay-tabpanel" role="tabpanel" aria-labelledby={`roleplay-tab-${tab}`} className="min-h-0 flex-1">
            {tab === 'log' ? <RoomLog log={log} selfId={selfPeerId} /> : <ItemsPanel items={bag.items} onChange={bag.change} />}
          </div>
        </aside>
      </div>

      <footer className="flex shrink-0 items-center justify-center gap-2 px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2">
        <Button
          type="button"
          size="lg"
          aria-pressed={call.micOn}
          variant={call.micOn ? 'secondary' : 'default'}
          disabled={call.busy === 'mic'}
          onClick={call.toggleMic}
          className="h-14 w-36 gap-2 rounded-xl"
        >
          {call.busy === 'mic' ? <Loader2 className="h-5 w-5 animate-spin" /> : call.micOn ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
          {call.micOn ? 'Mute' : 'Unmute'}
        </Button>
        <CallControl
          icon={call.cameraOn ? Video : VideoOff}
          text="Video"
          label={call.cameraOn ? 'Turn off camera' : 'Turn on camera'}
          on={call.cameraOn}
          busy={call.busy === 'camera'}
          onClick={() => void call.toggleCamera()}
        />
        <CallControl
          icon={call.sharing ? MonitorX : MonitorUp}
          text="Share"
          label={call.sharing ? 'Stop sharing your screen' : 'Share your screen'}
          on={call.sharing}
          busy={call.busy === 'screen'}
          onClick={() => void call.toggleScreen()}
        />
        <Button
          variant="destructive"
          aria-label="Leave the game"
          className="h-14 w-14 flex-col gap-0.5 rounded-xl px-0 text-[11px] sm:w-16"
          onClick={() => { call.leave(); onLeave(); }}
        >
          <PhoneOff className="h-5 w-5" /> Leave
        </Button>
      </footer>
    </div>
  );
}

/** The newest line of the story or find on a square, over the board for a while so nobody has to watch the log. */
function StoryCaption({ log, selfId }: { log: ReturnType<typeof useRoleplayTable>['view']['log']; selfId: string }) {
  const last = useMemo(() => [...log].reverse().find((e) => e.kind === 'story' || e.kind === 'scene' || e.kind === 'square'), [log]);
  const [goneId, setGoneId] = useState(last?.id);
  useEffect(() => {
    if (!last || last.id === goneId) return;
    const timer = window.setTimeout(() => setGoneId(last.id), CAPTION_MS);
    return () => window.clearTimeout(timer);
  }, [last, goneId]);
  const shown = !last || last.id === goneId ? null
    : last.kind === 'square' ? findText(last, selfId)
      : last.kind === 'story' || last.kind === 'scene' ? last.text : null;
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex justify-center">
      {shown && (
        // The padding stays outside the clamp, or the line after the last one shows through it.
        <div className="min-w-0 max-w-xl rounded-xl bg-background/85 px-3 py-1.5">
          <p className="line-clamp-2 whitespace-pre-wrap text-center text-sm [overflow-wrap:anywhere] md:line-clamp-4 md:text-base md:short:line-clamp-2 md:short:text-sm">{shown}</p>
        </div>
      )}
    </div>
  );
}

function Connection({ others, online, connecting, onReconnect }: { others: number; online: boolean; connecting: boolean; onReconnect: () => void }) {
  if (others > 0) {
    return <span role="status" className="flex items-center gap-1.5 truncate text-sm"><Wifi className="h-4 w-4 shrink-0 text-accent" /> {others + 1} here</span>;
  }
  if (online) {
    return <span role="status" className="flex items-center gap-1.5 truncate text-sm text-foreground/70"><Wifi className="h-4 w-4 shrink-0" /> <span className="truncate">Waiting for players</span></span>;
  }
  if (connecting) {
    return <span role="status" className="flex items-center gap-1.5 truncate text-sm text-foreground/70"><Loader2 className="h-4 w-4 shrink-0 animate-spin" /> <span className="truncate">Connecting…</span></span>;
  }
  return (
    <span role="status" className="flex items-center gap-2 text-sm">
      <WifiOff className="h-4 w-4 shrink-0 text-destructive" /> Offline
      <Button size="sm" variant="outline" onClick={onReconnect}>Reconnect</Button>
    </span>
  );
}
