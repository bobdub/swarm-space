/**
 * PubGameLayer — the "walk up and play" glue.
 *
 * Watches the local avatar's proximity to registered pub anchors, shows
 * a single contextual prompt, and opens the matching game panel. The pub
 * is the interface: entry and exit are positional, the panel is only the
 * board readout.
 *
 * Sitting at the card table or stepping up to the darts board uses the
 * same press-and-hold as raising a staged build: hold the prompt until
 * the ring fills. Pointer events make this work with mouse and touch.
 */

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ScrollText } from 'lucide-react';
import { toast } from 'sonner';
import { useNearbyInteractable } from '@/hooks/useNearbyInteractable';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { PubLeaveHold } from '@/components/pub/PubLeaveHold';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { setActiveTable } from '@/lib/pub/activeTableStore';
import { DartsPanel } from '@/components/pub/DartsPanel';
import { CardTablePanel } from '@/components/pub/CardTablePanel';
import { BarMenuPanel } from '@/components/pub/BarMenuPanel';
import { useIsGhost } from '@/hooks/useIsGhost';
import { PubScreenPanel } from '@/components/pub/PubScreenPanel';
import { PubScreenBar } from '@/components/pub/PubScreenBar';
import { setPubScreenName, usePubScreenLocal } from '@/lib/pub/pubScreenLocal';
import { usePubScreen } from '@/lib/pub/pubScreenStore';
import { boardFromTavern, isRavenDoorTable } from '@/lib/raven/ship/tavernDoor';
import { isSeated, leaveSeat, takeSeatAt } from '@/lib/pub/seating';
import { getSeatPose, subscribeSeat } from '@/lib/pub/seatStore';
import { arcadeSlot, houseInSlot, memberInSlot, useUpstairs } from '@/lib/pub/pubArcade';
import { ADD_GAME } from '@/lib/arcade/arcadePath';
import { useArcadeGames } from '@/lib/arcade/arcadeGames';
import { BOUNTY_BOARD_TABLE } from '@/lib/pub/bountyWall';
import { BAR_QUIZ_TABLE } from '@/lib/pub/quiz/barQuiz';
import { barTableForStool, isBarStoolTable } from '@/lib/pub/barStools';
import { isSnackTable } from '@/lib/pub/snackStands';
import { leaveTable, setLocalPeerAliasResolver, setLocalPeerId } from '@/lib/pub/gameTableStore';
import { getLocalMeshPeerId } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { SeatDebugOverlay } from '@/components/pub/SeatDebugOverlay';
import {
  isSeatDebugOn,
  subscribeSpectator,
} from '@/lib/pub/spectatorCameraStore';

const ArcadeOverlay = lazy(() => import('@/components/arcade/ArcadeOverlay').then((m) => ({ default: m.ArcadeOverlay })));

const BountyOverlay = lazy(() => import('@/components/bounties/BountyOverlay'));

const QuizOverlay = lazy(() => import('@/components/pub/quiz/QuizOverlay'));

/** How long to hold the prompt before you sit down or step up to play. */
const SIT_HOLD_MS = 900;

export function PubGameLayer({
  selfId,
  username,
}: {
  selfId: string;
  username: string;
}) {
  const [openTableId, setOpenTableId] = useState<string | null>(null);
  // While playing, stay locked to the active game's anchor instead of
  // allowing neighbouring furniture to replace the proximity result.
  // Seated on a counter stool, the only thing in reach is that bar's
  // drinks menu, so you can order without getting up.
  const atStool = isBarStoolTable(openTableId);
  const near = useNearbyInteractable(selfId, atStool ? barTableForStool(openTableId) : openTableId);
  // The stool you were on when you opened the menu from your seat.
  const orderedFromStool = useRef<string | null>(null);

  const nearTableId = near?.anchor.tableId ?? null;
  const ghost = useIsGhost();

  // The arcade: a cabinet plays the game in it; the desk and an empty cabinet add one.
  const [arcadeAt, setArcadeAt] = useState<string | null>(null);
  const games = useArcadeGames(useUpstairs());
  const slot = arcadeSlot(nearTableId);
  const inCabinet = slot === null || slot === undefined ? undefined : houseInSlot(slot) ?? memberInSlot(games, slot);

  const promptLabel = ghost && near?.interaction.id === 'order' ? 'Get a free meal'
    : slot !== undefined ? inCabinet ? `Play ${inCabinet.title}` : 'Add your game'
      : near?.interaction.label ?? '';

  const [bountiesOpen, setBountiesOpen] = useState(false);

  // The quiz lies on the counter among the stools, so it has its own button beside theirs, also from your seat.
  const [quizOpen, setQuizOpen] = useState(false);
  const quizNear = useNearbyInteractable(selfId, BAR_QUIZ_TABLE);

  // Camera-only QA modes: overhead spectator view + seat debug read-out.
  const [, forceSpec] = useState(0);
  useEffect(() => subscribeSpectator(() => forceSpec((n) => (n + 1) & 0xfff)), []);
  const debugOn = isSeatDebugOn();

  // The watch-party screen: its remote opens from the wall, or from the
  // little bar that shows while something is on and you are in the lounge.
  const [remoteOpen, setRemoteOpen] = useState(false);
  const insideLounge = usePubScreenLocal().inside;
  const screenOn = !!usePubScreen()?.videoId;
  // While a film is on, its bar holds the remote, so no prompt sits over it.
  const watching = insideLounge && screenOn;
  const showPrompt = !!near && !(watching && nearTableId?.startsWith('pub:screen:'));
  useEffect(() => { setPubScreenName(username); }, [username]);
  useEffect(() => { if (!insideLounge) setRemoteOpen(false); }, [insideLounge]);

  // Let the mesh bridge know who we are so peer intents can be routed
  // to whichever table we happen to be hosting.
  useEffect(() => { setLocalPeerId(selfId); }, [selfId]);

  // Other players know us by our mesh peer id, not our account id. Stamp
  // it on the seat we take so they can find it and draw us on the stool.
  useEffect(() => {
    setLocalPeerAliasResolver(getLocalMeshPeerId);
    return () => setLocalPeerAliasResolver(null);
  }, []);

  const open = useCallback(() => {
    if (!nearTableId) return;
    // A counter stool has no game: sitting down IS the interaction.
    if (isBarStoolTable(nearTableId)) {
      if (!takeSeatAt(nearTableId, 0, selfId)) return;
    }
    // The remote is not a table either: it never takes your seat or your game.
    if (nearTableId.startsWith('pub:screen:')) { setRemoteOpen(true); return; }
    if (nearTableId === BOUNTY_BOARD_TABLE) { setBountiesOpen(true); return; }
    // A cabinet is its own window, with nobody to share a table with.
    if (slot !== undefined) {
      setArcadeAt(!inCabinet ? ADD_GAME : 'address' in inCabinet ? inCabinet.address : inCabinet.id);
      return;
    }
    // The Raven's door is a way out, not a game.
    if (isRavenDoorTable(nearTableId)) {
      const shut = boardFromTavern((why) => toast.message(why, { id: 'raven-door' }));
      if (shut) toast.message(shut, { id: 'raven-door' });
      return;
    }
    orderedFromStool.current = atStool ? openTableId : null;
    setOpenTableId(nearTableId);
  }, [nearTableId, selfId, atStool, openTableId, slot, inCabinet]);

  const close = useCallback(() => {
    setOpenTableId((prev) => {
      // Closing the menu you opened from a stool puts you back on the stool.
      const stool = orderedFromStool.current;
      orderedFromStool.current = null;
      if (stool && prev?.startsWith('pub:bar:') && isSeated()) return stool;
      // Neither the bar counter nor a counter stool is a game table.
      if (prev && !prev.startsWith('pub:bar:') && !isBarStoolTable(prev)) leaveTable(prev, selfId);
      leaveSeat();
      return null;
    });
  }, [selfId]);

  // Lets "hold to leave" close this table.
  useEffect(() => {
    setActiveTable(openTableId, close);
  }, [openTableId, close]);
  useEffect(() => () => setActiveTable(null, null), []);

  // Leaving the Brain while perched must not strand the stool pin: the
  // card table releases its seat on unmount, counter stools do it here.
  const openTableRef = useRef(openTableId);
  openTableRef.current = openTableId;
  useEffect(() => () => {
    if (isBarStoolTable(openTableRef.current) || orderedFromStool.current) leaveSeat();
  }, []);

  // Standing up from a counter stool (moving, Q, or the button) ends the
  // perch straight away so the next stool along is immediately sittable.
  useEffect(() => {
    if (!atStool) return;
    return subscribeSeat(() => {
      if (getSeatPose().pitch !== null) return;
      // Deferred: standUp can fire from inside close()'s state updater.
      queueMicrotask(() => setOpenTableId((prev) => (isBarStoolTable(prev) ? null : prev)));
    });
  }, [atStool]);

  // Deliberately walking away closes the panel and frees the seat. Idle
  // physics drift can no longer switch this check to a neighbouring game.
  useEffect(() => {
    if (!openTableId) return;
    if (nearTableId === openTableId) return;
    // A pinned stool is stronger evidence than a sampled proximity result.
    // The next proximity update after deliberate movement sees the released
    // seat and starts the normal walk-away grace period.
    if (isSeated()) return;
    const timer = window.setTimeout(() => close(), 10_000);
    return () => window.clearTimeout(timer);
  }, [openTableId, nearTableId, close]);

  /** At a game, not on a stool or at the counter. */
  const playing = !!openTableId && !atStool && !openTableId.startsWith('pub:bar:');

  // Press-and-hold to sit or play, the same gesture as raising a build.
  const hold = usePressAndHold(open, {
    durationMs: SIT_HOLD_MS,
    enabled: (!openTableId || atStool) && !!nearTableId && !remoteOpen && !arcadeAt && !bountiesOpen && !quizOpen && showPrompt,
  });

  // Keyboard: Q still leaves. Joining is press-and-hold only.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (e.key === 'q' || e.key === 'Q') {
        if (openTableId) close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openTableId, close]);

  if (!selfId) return null;

  return (
    <>
      {debugOn && <SeatDebugOverlay tableId={openTableId ?? nearTableId} />}

      {/* Overhead view + seat debug now live in the builder Options tab. */}


      {watching && !remoteOpen && <PubScreenBar onOpen={() => setRemoteOpen(true)} />}
      {insideLounge && remoteOpen && typeof document !== 'undefined' &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-[100] flex items-end justify-center p-3 sm:items-center sm:justify-start">
            <PubScreenPanel username={username} onClose={() => setRemoteOpen(false)} />
          </div>,
          document.body,
        )}

      {arcadeAt && (
        <Suspense fallback={null}>
          <ArcadeOverlay start={arcadeAt} onClose={() => setArcadeAt(null)} />
        </Suspense>
      )}

      {bountiesOpen && (
        <Suspense fallback={null}>
          <BountyOverlay onClose={() => setBountiesOpen(false)} />
        </Suspense>
      )}

      {quizOpen && (
        <Suspense fallback={null}>
          <QuizOverlay onClose={() => setQuizOpen(false)} />
        </Suspense>
      )}
      {quizNear && !quizOpen && !remoteOpen && (!openTableId || atStool) && (
        <GameAction
          testId="pub-quiz"
          order={-2}
          label={quizNear.interaction.label}
          text={quizNear.interaction.label}
          icon={<ScrollText className="h-4 w-4 shrink-0" aria-hidden />}
          onRelease={() => setQuizOpen(true)}
        />
      )}

      {!remoteOpen && (!openTableId || atStool) && near && showPrompt && (
        <GameAction
          testId="pub-hold-prompt"
          label={`Press and hold to ${promptLabel}`}
          text={promptLabel}
          hold={hold.bind}
          progress={hold.progress}
          onKeyboard={open}
        />
      )}
      {!remoteOpen && atStool && (
        <GameAction testId="pub-stand-up" label="Stand up" text="Stand up" title="Stand up (Q)" order={-1} onRelease={close} />
      )}

      {/* The drinks menu opens in the middle of the screen, above every HUD
          button. It is portalled to <body> because the Brain's root is its
          own stacking context: inside it, app-level overlays and the jump,
          run and compass buttons sat over the menu's Order buttons. */}
      {openTableId?.startsWith('pub:bar:') && !atStool && typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="bar-menu-layer"
            className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center p-3"
          >
            <BarMenuPanel selfId={selfId} username={username} onClose={close} stand={isSnackTable(openTableId)} />
          </div>,
          document.body,
        )}

      {playing && <PubLeaveHold />}
      {playing && (
        <div className="pointer-events-none fixed right-3 top-20 z-[60] flex justify-end">
          {openTableId.startsWith('pub:cards:') ? (
            <CardTablePanel
              tableId={openTableId}
              selfId={selfId}
              username={username}
              onClose={close}
            />
          ) : (
            <DartsPanel
              tableId={openTableId}
              selfId={selfId}
              username={username}
              onClose={close}
            />
          )}
        </div>
      )}
    </>
  );
}
