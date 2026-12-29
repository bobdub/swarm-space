import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Dices, Loader2, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff, Wifi, WifiOff } from 'lucide-react';
import { CallControl } from '@/components/av/CallControl';
import { CallDock } from '@/components/av/CallDock';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import { ChannelMenu } from '@/components/channels/ChannelMenu';
import { MeetingChat, useMeetingMessages, useUnreadChat } from '@/components/meeting/MeetingChat';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAdventureVault } from '@/hooks/useAdventureVault';
import { useBag } from '@/hooks/useBag';
import { useGameStream } from '@/hooks/useGameStream';
import { useMeetingCall } from '@/hooks/useMeetingCall';
import { useRoleplayTable } from '@/hooks/useRoleplayTable';
import type { UserMeta } from '@/lib/auth';
import { closeChannel, setSwitchWarning } from '@/lib/channels/channelStore';
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { canUseMemberFeatures, isGuestUser } from '@/lib/preview/guestAccess';
import { DM_STYLE, SKILLS, type Character, type Skill } from '@/lib/roleplay/character';
import { earnedOf } from '@/lib/roleplay/bag';
import { publishGamePost } from '@/lib/roleplay/gamePost';
import { ROLEPLAY_PATH, roleplayUrl } from '@/lib/roleplay/roleplayPath';
import type { Phase } from '@/lib/roleplay/roleplayTable';
import { healthOf } from '@/lib/roleplay/savedGame';
import { sumsText } from '@/lib/roleplay/vaultPool';
import { findDeclared } from '@/lib/roleplay/items';
import { isOpening } from '@/lib/roleplay/turns';
import { DIRECTIONS, stepPlace } from '@/lib/roleplay/squares';
import { cn } from '@/lib/utils';
import { DicePanel } from './DicePanel';
import { DragonMasterBar } from './DragonMasterBar';
import { itemText } from './entryText';
import { GameStreamControl } from './GameStreamControl';
import { HologramBoard, type BoardPiece } from './HologramBoard';
import { ItemsPanel, type SwapOffer } from './ItemsPanel';
import { HealthPanel } from './HealthPanel';
import { MasterItemsPanel } from './MasterItemsPanel';
import { TurnPanel } from './TurnPanel';
import { PlayerRail, type RailPlayer } from './PlayerRail';
import { RoomLog } from './RoomLog';
import { SharedScreen } from './SharedScreen';
import { StoryCaption } from './StoryCaption';
import { VaultPanel, VaultReserves } from './VaultPanel';
import { publicOrigin } from '@/lib/routing/publicOrigin';

const PHASE_TEXT: Record<Phase, string> = { waiting: 'Not started', live: 'Game on', ended: 'Game over' };
/** Time for the room to say who is Dragon-Master before a new one sits down. */
const SEAT_WAIT_MS = 6_000;
/** Two who sat down at once hear of each other within this; the later one makes another character. */
const SEAT_SETTLED_MS = 30_000;
const TAB_NAMES = { log: 'Room log', chat: 'Chat', items: 'My items', health: 'Player Health', vault: 'Vault' } as const;

/** The gameboard. Entering joins the call of the table's room; leaving ends it. */
export function RoleplayGame({ user, roomId, selfPeerId, character, startWithMic, away, onLeave }: {
  user: UserMeta;
  /** The room of the table played at. */
  roomId: string;
  selfPeerId: string;
  character: Character;
  startWithMic: boolean;
  /** Another page is open: the game goes on in a small bar. */
  away: boolean;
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

  // Ahead of the call's own effects: whatever ends this game, its last word goes out while the room can still hear it.
  const lastWord = useRef<() => void>(() => undefined);
  useEffect(() => () => lastWord.current(), []);
  const call = useMeetingCall(roomId, user, false, startWithMic);
  const { people, userIdOf } = call;
  const others = useMemo(() => people.filter((p) => !p.isSelf).map((p) => p.id), [people]);
  const adventure = useAdventureVault(user);
  const { table, view } = useRoleplayTable(roomId, selfPeerId, user.id, character, others, useMemo(() => {
    // Only an account this peer has proved is theirs is ever paid.
    const payee = (peerId: string) => getSwarmMeshStandalone().provenUserId(peerId);
    return {
      guest: isGuestUser(user),
      canPay: (peerId) => { const to = payee(peerId); return !!to && to !== user.id; },
      award: (peerId, asset, micros, gift) => { const to = payee(peerId); return !!to && !!adventure?.vault.award(to, asset, micros, gift); },
    };
    // The table keeps the first one; the vault behind it is the same for as long as the user is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]));
  const { players, game, log, saves, closed } = view;
  const bag = useBag(user.id, game?.id ?? '', selfPeerId, earnedOf(game?.shares[selfPeerId]));
  // Everyone at the table sees what each player carries.
  useEffect(() => { table.carry(character.style === DM_STYLE ? [] : bag.items); }, [bag.items, character.style, table]);
  const dm = table.dm();
  const isDm = table.isDm();
  const phase = game?.phase ?? 'waiting';

  // A Dragon Master takes the seat by entering, and gives it up if the room turns out to have a game led by someone else.
  const entered = useRef(Date.now());
  const wantsSeat = useRef(character.style === DM_STYLE);
  const goBack = useRef<() => void>(() => undefined);
  goBack.current = () => { call.leave(); onLeave(); };
  /** A Dragon Master who leaves a running game saves it for the players, and the table closes. Before the call ends, or nobody hears it. */
  const saveOnLeaving = () => { if (table.closeTable()) { keepInCoin(false); closeChannel(roomId); } };
  lastWord.current = saveOnLeaving;
  const endsForAll = isDm && phase === 'live';
  useEffect(() => {
    if (!endsForAll) return;
    setSwitchWarning('You are the Dragon Master. The game is saved for everyone at the table, and they all leave with you. You can carry on with it under Saved games.');
    return () => setSwitchWarning(null);
  }, [endsForAll]);
  const leave = () => {
    saveOnLeaving();
    if (adventure?.filled) toast('Your vault keeps its rewards', { description: 'Come back as Dragon Master to use them, or to take them back.' });
    onLeave();
  };
  const exit = () => { saveOnLeaving(); call.leave(); leave(); };
  const [leaving, setLeaving] = useState(false);
  // A Dragon Master who leaves a running game ends the evening for everyone, so they are asked first.
  const askToLeave = () => (isDm && phase === 'live' ? setLeaving(true) : exit());
  useEffect(() => {
    const since = Date.now() - entered.current;
    if (since > SEAT_SETTLED_MS) wantsSeat.current = false;
    if (!wantsSeat.current) return;
    if (dm && dm !== selfPeerId) {
      wantsSeat.current = false;
      toast.error("The Dragon Master's seat is occupied", { description: 'Choose another style to join the game.' });
      goBack.current();
      return;
    }
    table.takeSeat(since >= SEAT_WAIT_MS);
    if (since >= SEAT_WAIT_MS) return;
    const timer = window.setTimeout(() => table.takeSeat(true), SEAT_WAIT_MS - since);
    return () => window.clearTimeout(timer);
  }, [dm, game, table, selfPeerId]);

  // The Dragon Master left a running game: it is saved, and everyone goes.
  useEffect(() => {
    if (!closed || table.isDm()) return;
    toast('The Dragon Master left, so the game is over for now', { duration: 15_000, description: 'It is saved. Whoever is Dragon Master next can carry on with it under Saved games.' });
    goBack.current();
  }, [closed, table]);

  // The record shows what this Dragon-Master's own vault holds.
  const pool = adventure?.pool;
  useEffect(() => { if (isDm && pool) table.setVault(pool); }, [isDm, pool, table, game?.term]);
  const returnVault = () => {
    if (!adventure?.pool.length) { table.closeVault([]); return; }
    adventure.vault.close().then((back) => {
      table.closeVault(back);
      if (back.length) toast.success('The vault is back in your wallet', { description: sumsText(back) });
    }).catch((err) => toast.error('The rewards are still in the vault', {
      duration: Infinity,
      description: `${err instanceof Error ? err.message : 'They could not be returned.'} Take them back from the Vault tab.`,
    }));
  };

  // Whose turn it is, and what this player may add to a roll.
  const turns = phase === 'live' && dm ? game?.turns ?? null : null;
  const opening = !!turns && isOpening(turns);
  const nameOf = (id: string) => players.get(id)?.character.name;
  const order = useMemo(() => turns?.order.filter((id) => players.has(id)) ?? [], [turns, players]);
  const takers = [...players].filter(([id]) => id !== dm).map(([id, p]) => ({ id, name: p.character.name }));
  const waitingFor = !turns ? [] : opening ? takers.filter((p) => !(p.id in turns.rolls)).map((p) => p.name) : [nameOf(turns.at) ?? ''].filter(Boolean);
  const hold = !turns || table.mayRoll() ? null
    : opening ? `Waiting for the others to roll${waitingFor.length ? `: ${waitingFor.join(', ')}` : ''}`
      : turns.at === selfPeerId ? 'Your roll is on its way' : waitingFor.length ? `${waitingFor[0]}'s turn` : 'Waiting for the next turn';
  const declared = game?.items ?? [];
  // A table led by an app from before boosts would not count them.
  const boosting = phase !== 'live' || !!turns;
  const abilities = boosting ? SKILLS.filter((s) => character.skills[s] > 0).map((s) => ({ id: s, label: s, plus: character.skills[s] })) : [];
  const usable = boosting ? bag.items.flatMap((i) => {
    const plus = i.quantity > 0 ? findDeclared(declared, i.name)?.boost : 0;
    return plus ? [{ id: i.name, label: i.name, plus }] : [];
  }) : [];

  // Who this player can send to or swap with, and the swaps waiting.
  const traders = turns ? takers.filter((p) => p.id !== selfPeerId).map((p) => ({ ...p, items: players.get(p.id)?.items ?? [] })) : [];
  const swaps: SwapOffer[] = isDm ? [] : Object.entries(game?.offers ?? {}).flatMap(([from, o]) => {
    const name = nameOf(from === selfPeerId ? o.to : from);
    return name && (from === selfPeerId || o.to === selfPeerId) ? [{ from, name, mine: from === selfPeerId, give: o.give, want: o.want }] : [];
  });
  const offered = swaps.filter((o) => !o.mine);
  const newestOffer = offered.map((o) => `${o.from} ${game?.offers[o.from]?.id}`).join();
  const toldOffer = useRef('');
  useEffect(() => {
    if (newestOffer && newestOffer !== toldOffer.current) toast('You are offered a swap', { id: 'roleplay-swap', description: 'Answer it under My items.' });
    toldOffer.current = newestOffer;
  }, [newestOffer]);

  const rail = useMemo<RailPlayer[]>(() => {
    const turnOf = (id: string) => (order.includes(id) ? { place: order.indexOf(id) + 1, now: turns?.at === id } : undefined);
    const inCall = new Set(people.map((p) => (p.isSelf ? selfPeerId : p.id)));
    return [
      ...people.map((p) => {
        const id = p.isSelf ? selfPeerId : p.id;
        return { person: { ...p, id }, character: players.get(id)?.character ?? null, items: players.get(id)?.items, isDm: id === dm, turn: turnOf(id) };
      }),
      // Playing already, while their call is still being set up.
      ...[...players].filter(([id]) => !inCall.has(id)).map(([id, p]) => ({
        person: { id, name: p.character.name, isSelf: false, muted: true, camera: null, screen: null },
        character: p.character,
        items: p.items,
        isDm: id === dm,
        turn: turnOf(id),
      })),
    ];
  }, [people, players, dm, order, selfPeerId, turns?.at]);

  const pieces = useMemo<BoardPiece[]>(() => [...players].map(([id, p]) => ({
    id,
    name: p.character.name,
    style: p.character.style,
    place: game?.places[id] ?? p.spawn,
    isSelf: id === selfPeerId,
    isDm: id === dm,
    danger: game?.dangers[id] ?? null,
    health: id === dm ? null : healthOf(game?.shares[id]),
  })), [players, game, dm, selfPeerId]);

  const [openId, setOpenId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const openPlayer = (id: string) => {
    setOpenId((held) => (held === id ? null : id));
    setFocus({ id });
  };
  const giveFromVault = (id: string, asset: string, micros: number): boolean => {
    const given = table.gift(id, asset, micros);
    if (!given) toast.error('The gift was not sent', { description: 'Check that enough is left in the vault, and that the player is still here.' });
    return given;
  };
  const move = useCallback((id: string, place: BoardPiece['place'], done: boolean) => table.move(id, place, done), [table]);

  const myPlace = game?.places[selfPeerId] ?? players.get(selfPeerId)?.spawn;
  const moving = phase === 'live' && !!dm;
  const blocked = moving && myPlace ? DIRECTIONS.filter((d) => !stepPlace(myPlace, d)) : [];
  // Turn the board after our own piece once it has arrived on a new square.
  const arrival = useMemo(() => [...log].reverse().find((e) => (e.kind === 'square' || e.kind === 'revisit') && e.to === selfPeerId)?.id, [log, selfPeerId]);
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

  /** Seal the game's save in a coin of this Dragon-Master's; an ended game only updates a coin that already holds it. */
  const keepInCoin = (over: boolean) => {
    const held = table.getView();
    const save = held.saves.find((s) => s.id === held.game?.id);
    if (!save || isGuestUser(user)) return;
    const mesh = getSwarmMeshStandalone();
    const playing = [...held.players.keys()].flatMap((id) => (id === selfPeerId ? [] : [mesh.provenUserId(id) ?? '']));
    import('@/lib/roleplay/saveCoin').then((m) => m.sealSaveInCoin(user.id, save, playing, over)).then((coin) => {
      if (!coin || over) return;
      table.sealed();
      toast.success('Game saved, and sealed in a coin in your wallet', { id: 'roleplay-save', description: 'Its record on the chain names everyone playing.' });
    }).catch((err) => {
      if (!over) toast('Game saved for everyone at the table, but not in a coin', { id: 'roleplay-save', duration: 12_000, description: err instanceof Error ? err.message : undefined });
    });
  };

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
    keepInCoin(true);
    returnVault();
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

  const [tab, setTab] = useState<keyof typeof TAB_NAMES>('log');
  // For whoever has a vault to fill or empty, and for everyone once it holds something.
  const ownVault = adventure && (isDm || adventure.filled || adventure.owed > 0) ? adventure : null;
  const tabs = (['log', 'chat', 'items', 'health', 'vault'] as const).filter((id) => id !== 'vault' || ownVault || game?.vault.length);
  const shownTab = tabs.includes(tab) ? tab : 'log';
  const messages = useMeetingMessages(roomId);
  const unread = useUnreadChat(messages, user.id, shownTab === 'chat' && !away);
  const { sendChatLine } = call;
  const sendChat = useCallback((text: string) => sendChatLine(text, crypto.randomUUID()), [sendChatLine]);
  // Characters talk here; the names of those who left stay on their lines.
  const names = useRef(new Map<string, string>());
  for (const [id, p] of players) names.current.set(id, p.character.name);
  const chatName = useCallback((id: string) => names.current.get(id), []);
  const ownLog = useMemo(() => log.filter((e) => e.from === selfPeerId), [log, selfPeerId]);

  // On another page there is no log to see, and new items must reach everyone.
  const lastItem = useMemo(() => [...log].reverse().find((e) => e.kind === 'item'), [log]);
  const toldItem = useRef(lastItem?.id);
  useEffect(() => {
    if (!lastItem || lastItem.id === toldItem.current) return;
    toldItem.current = lastItem.id;
    if (away && lastItem.kind === 'item' && lastItem.from !== selfPeerId) toast(itemText(lastItem, selfPeerId));
  }, [away, lastItem, selfPeerId]);

  // A stream belongs to whoever started it: it outlives the seat, but not the game or their place at the table.
  const accounts = useMemo(() => new Set([user.id, ...others.flatMap((id) => userIdOf(id) ?? [])]), [others, user.id, userIdOf]);
  const stream = useGameStream(user, roomId, phase, accounts);
  const canStream = isDm && canPost && phase === 'live';

  if (away) {
    // Rolls and dangers that wait for this Dragon Master hold up everyone else.
    const waiting = isDm ? asks.length + dangers.length : 0;
    return (
      <CallDock kind="game" icon={Dices} title="Roleplay" roomId={roomId} path={ROLEPLAY_PATH} call={{ ...call, leave: () => { saveOnLeaving(); call.leave(); } }} onLeave={leave}
        note={waiting > 0 ? `${waiting} waiting for you` : !isDm && turns && (table.mayRoll() || table.mayOpen()) ? 'Your turn to roll'
          : stream.mine ? 'Live' : unread > 0 ? `${unread} new in chat` : undefined} />
    );
  }

  return (
    <div className="fixed inset-0 z-20 flex h-[100dvh] flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 px-2 py-1 sm:gap-3">
        <Button type="button" variant="ghost" className="h-11 shrink-0 gap-1.5 px-2" aria-label="Back to the games" title="Leave the game" onClick={askToLeave}>
          <ArrowLeft className="h-5 w-5" /> <span className="hidden sm:inline">Back</span>
        </Button>
        <h1 className="sr-only text-base sm:not-sr-only sm:truncate font-semibold">Roleplay</h1>
        <ChannelMenu current={roomId} />
        <span role="status" className={cn('shrink-0 text-sm', phase === 'live' ? 'text-gold' : 'text-foreground/60')}>{PHASE_TEXT[phase]}</span>
        <GameStreamControl stream={stream} canStart={canStream} />
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <Connection
            others={others.length}
            online={stats.status === 'online'}
            connecting={isConnecting || stats.status === 'connecting' || stats.status === 'waiting'}
            onReconnect={() => void enable().catch(() => undefined)}
          />
          <CopyLinkButton url={roleplayUrl(publicOrigin(), selfPeerId, roomId)} compact={canStream || !!stream.mine || !!stream.atTable} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 md:flex-row">
        <section aria-label="Gameboard" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-[#050819]">
            <PlayerRail
              players={rail}
              openId={openId}
              onOpen={openPlayer}
              onHandDm={isDm ? (id) => { wantsSeat.current = false; returnVault(); table.handDmTo(id); } : undefined}
              onWatch={setWatchedId}
            />
            <div className="min-h-0 flex-1"><HologramBoard pieces={pieces} opened={game?.opened ?? ''} canMove={isDm} onMove={move} focus={focus} /></div>
            <StoryCaption log={log} selfId={selfPeerId} />
            {watched && (
              <SharedScreen
                person={watched.person}
                name={watched.character?.name ?? watched.person.name}
                onClose={() => setWatchedId(null)}
              />
            )}
          </div>
          <DragonMasterBar
            isDm={isDm}
            seatFree={!dm && phase !== 'live'}
            seating={wantsSeat.current}
            phase={phase}
            onClaim={() => table.claimDm()}
            onLeave={exit}
            canPost={canPost}
            dangers={dangers}
            saves={saves}
            asks={asks}
            onRule={(id, moves) => table.rule(id, moves)}
            onStart={() => table.start()}
            onEnd={endGame}
            onSave={() => {
              if (!table.save()) return;
              toast.success('Game saved for everyone at the table', { id: 'roleplay-save' });
              keepInCoin(false);
            }}
            onResume={(id) => table.resume(id)}
            onScene={(id, text) => table.tellScene(id, text)}
            onPassDanger={(id) => table.passDanger(id)}
            onNarrate={(text) => table.narrate(text)}
          />
        </section>

        <aside className="flex h-[46%] short:h-1/2 min-h-0 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card md:h-auto md:w-80">
          {isDm ? (
            <TurnPanel live={phase === 'live'} opening={opening} waitingFor={waitingFor} order={order.map((id) => nameOf(id)!)} onSkip={() => table.skipTurn()} />
          ) : <DicePanel
            ownLog={ownLog}
            moving={moving}
            waiting={moving && !!game?.asks[selfPeerId]}
            blocked={blocked}
            hold={hold}
            opening={table.mayOpen()}
            onOpen={(value) => table.open(value)}
            abilities={abilities}
            items={usable}
            onRoll={(value, toward, skill, item) => table.roll(value, toward, { skill: (skill as Skill | null) ?? undefined, item: item ?? undefined })}
          />}
          <div role="tablist" aria-label="Log, chat, items, health and vault" className="flex shrink-0 border-y border-border">
            {tabs.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`roleplay-tab-${id}`}
                aria-selected={shownTab === id}
                aria-controls="roleplay-tabpanel"
                onClick={() => setTab(id)}
                className={cn('min-h-10 flex-1 px-1 text-[13px] leading-tight', shownTab === id ? 'bg-muted/60 font-medium' : 'text-foreground/70')}
              >
                {isDm && id === 'items' ? 'Items' : TAB_NAMES[id]}
                {id === 'items' && offered.length > 0 && (
                  <span className="ml-1 rounded-full bg-accent px-1.5 text-xs font-semibold tabular-nums text-accent-foreground">{offered.length}<span className="sr-only"> swaps offered</span></span>
                )}
                {id === 'chat' && unread > 0 && (
                  <span className="ml-1 rounded-full bg-accent px-1.5 text-xs font-semibold tabular-nums text-accent-foreground">{unread}<span className="sr-only"> new</span></span>
                )}
              </button>
            ))}
          </div>
          <div id="roleplay-tabpanel" role="tabpanel" aria-labelledby={`roleplay-tab-${shownTab}`} className="min-h-0 flex-1">
            {shownTab === 'log' ? <RoomLog log={log} selfId={selfPeerId} />
              : shownTab === 'chat' ? <MeetingChat roomId={roomId} messages={messages} selfUserId={user.id} onSend={sendChat} label="Player chat" nameOf={chatName} />
              : shownTab === 'health' ? <HealthPanel players={takers.map((p) => ({ ...p, health: healthOf(game?.shares[p.id]), isSelf: p.id === selfPeerId }))} onSet={isDm && phase === 'live' ? (id, health) => table.setHealth(id, health) : undefined} />
              : shownTab === 'items' ? isDm
                ? <MasterItemsPanel items={declared} vault={game?.vault ?? []} hasWallet={!!adventure} players={takers.map((p) => ({ ...p, wallet: table.walletOf(p.id) }))} live={phase === 'live'} onGift={giveFromVault} onDeclare={(name, boost) => table.declare(name, boost)} onReward={(id, item, quantity) => table.reward(id, item, quantity)} />
                : <ItemsPanel items={bag.items} declared={declared} vault={game?.vault ?? []} won={game?.shares[selfPeerId]?.won} players={traders} offers={swaps} canSend={table.maySend()} onSend={(id, item, quantity) => table.sendItem(id, item, quantity)} onOffer={(id, give, want) => table.offerSwap(id, give, want)} onAnswer={(from, yes) => table.answerSwap(from, yes)} onChange={bag.change} onDeclare={(name) => table.declare(name)} />
                : (
                  <div className="h-full overflow-y-auto p-3">
                    {ownVault ? <VaultPanel view={ownVault} userId={user.id} /> : <VaultReserves pool={game?.vault ?? []} />}
                  </div>
                )}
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
          onClick={askToLeave}
        >
          <PhoneOff className="h-5 w-5" /> Leave
        </Button>
      </footer>

      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave the game?</AlertDialogTitle>
            <AlertDialogDescription>
              The game is saved for everyone at the table, and they all leave with you. You can carry on with it another day under Saved games.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep playing</AlertDialogCancel>
            <AlertDialogAction onClick={exit}>Save and leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
