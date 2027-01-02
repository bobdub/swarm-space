/**
 * The Raven · Swarm Space adapter.
 *
 * Everything Raven-specific the Brain needs lives here, so the scene only
 * calls `useRavenHost` once and mounts `RavenWorld` (inside the Canvas),
 * `RavenHud` and `RavenLog` (as HTML beside it), only when the switch is on.
 * Her flight (`lib/raven/ship/flight.ts`) also has one line each in the
 * scene's camera, walking input and presence.
 *
 * - The ship is part of the world: she stands in the village until flown, her decks and
 *   walls are on the same surface registry as the jetty and the boats, and
 *   you walk aboard with the same controls. There is no boarding step, no
 *   second camera and no separate scene.
 * - The voyage is saved per Swarm Space account on this device (`useVoyage`
 *   keyed by the signed-in user id); guests get a disposable demo. The ship
 *   log on the bridge is where it is read and written.
 * - The crew learn from what the player does in the world (`crewMind.ts`), on
 *   this device only. Resetting the voyage makes them forget.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { toast } from 'sonner';
import type { BrainChatLine } from '@/components/brain/BrainChatPanel';
import type { ScreenState } from './ship/EpisodeFilm';
import { RavenShip } from './ship/RavenShip';
import { ShipLife } from './ship/ShipLife';
import { RopePanel, Ropes } from './ship/Ropes';
import { PilotControls } from './ship/PilotControls';
import { TavernDoorAshore } from './ship/TavernDoorAshore';
import { CrewCard, PostPanel, ReturnCard, SleepPanel, StrandedCard, useCrewWatch } from './ship/CrewHud';
import { ShipDayCard } from './ship/ShipDayCard';
import { BookFateDialog } from './ship/BookFateDialog';
import { BookFate } from '@/lib/raven/ship/bookFate';
import { ShipLogPanel } from './ship/ShipLogPanel';
import { useSurvival } from './ship/useSurvival';
import { cabinScene } from '@/lib/raven/boarding';
import { usePrefs } from '@/lib/raven/prefs';
import { statusMessage } from '@/lib/raven/useShipLog';
import { playerStore, useVoyage, type UseVoyage } from '@/lib/raven/useVoyage';
import { CrewChatLog } from '@/lib/raven/ship/crewChatLog';
import { CrewMind } from '@/lib/raven/ship/crewMind';
import { watchGame } from '@/lib/raven/ship/gameMoments';
import { getRaven, inCompany, isOnRope, isPilotingRaven, launchRaven, subscribeRaven, type RavenFlight } from '@/lib/raven/ship/flight';
import { ShipDayLog, TASKS } from '@/lib/raven/ship/shipDay';
import { recordCrewDay, recordTask, type Found } from '@/lib/raven/ship/shipStory';
import { Purse } from '@/lib/raven/ship/purse';
import { networkNow } from '@/lib/time/networkClock';
import { isOnlinePlay } from '@/lib/world/playMode';
import { goToTavern } from '@/lib/raven/ship/tavernDoor';
import type { StationId } from '@/lib/raven/ship/shipLayout';
import { ravenDeck, ropeFooting, shipFooting } from '@/lib/raven/ship/shipDeck';
import { registerFooting } from '@/lib/brain/footing';
import { registerSkyBlocker } from '@/lib/brain/skyBlockers';
import { getEarthPose, getEarthPoseTime } from '@/lib/brain/earth';
import { getLocalMeshPeerId } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { getGlobalCell } from '@/lib/p2p/globalCell';
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { PHYSICS_HZ, getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import type { BrainVariant } from '@/lib/brain/variants';
import { isRavenEnabled } from '@/lib/raven/flag';

export interface RavenHost {
  enabled: boolean;
  log: UseVoyage;
  /** What the crew have learned from this player. */
  mind: CrewMind;
  /** What they and this player have written to each other. */
  chats: CrewChatLog;
  /** This player's day aboard. */
  day: ShipDayLog;
  /** The Credits their day aboard has paid. */
  purse: Purse;
  logOpen: boolean;
  album: BookFate;
  bookOpen: boolean;
  setBookOpen: (open: boolean) => void;
  openLog: () => void;
  closeLog: () => void;
  /** The bunk room's DWMW screen. */
  screen: ScreenState;
  setScreen: (screen: ScreenState) => void;
  /** The ship's news, for this player's own chat. Never sent. */
  news: BrainChatLine[];
  tell: (text: string) => void;
}

/** This many lines of ship's news stay in the chat. */
const NEWS_MAX = 20;

/** Mesh peers online anywhere in SWARM, not only in the Brain: linked to us, or known by their beacon. Read afresh every two seconds. */
let inSwarm = { at: -Infinity, ids: new Set<string>() };
function isInSwarm(peerId: string): boolean {
  const now = performance.now();
  if (now - inSwarm.at > 2000) {
    inSwarm = { at: now, ids: new Set([...getSwarmMeshStandalone().getConnectedPeers(), ...getGlobalCell().getKnownPeers().map((p) => p.peerId)]) };
  }
  return inSwarm.ids.has(peerId);
}

const unpaid = (err: unknown): void => {
  console.warn('[raven] A task could not be paid', err);
  toast.error('Your Credits could not be saved', { id: 'raven-paid', description: 'This browser refused to store them.' });
};

/** One hook call in the scene: the switch, the save and whether the ship log is open. */
export function useRavenHost(variant: BrainVariant, userId: string | null, guest: boolean): RavenHost {
  const enabled = useMemo(() => isRavenEnabled(variant), [variant]);
  const voyageLog = useVoyage(enabled ? userId : null);
  const mind = useMemo(() => new CrewMind(enabled ? userId : null), [enabled, userId]);
  const chats = useMemo(() => new CrewChatLog(enabled && !guest ? userId : null), [enabled, guest, userId]);
  const day = useMemo(() => new ShipDayLog(enabled ? userId : null), [enabled, userId]);
  const purse = useMemo(() => new Purse(enabled && !guest ? userId : null), [enabled, guest, userId]);
  const { reset } = voyageLog;
  const resetAll = useCallback(async () => {
    mind.forget();
    await chats.forget();
    await reset();
  }, [mind, chats, reset]);
  const log = useMemo(() => ({ ...voyageLog, reset: resetAll }), [voyageLog, resetAll]);
  const [logOpen, setLogOpen] = useState(false);
  const album = useMemo(() => new BookFate(enabled && !guest ? userId : null), [enabled, guest, userId]);
  const [bookOpen, setBookOpen] = useState(false);
  useEffect(() => setBookOpen(false), [album]);
  const openLog = useCallback(() => setLogOpen(true), []);
  const closeLog = useCallback(() => setLogOpen(false), []);
  const [screen, setScreen] = useState<ScreenState>('off');
  const [news, setNews] = useState<BrainChatLine[]>([]);
  const tell = useCallback((text: string) => {
    const line: BrainChatLine = { id: `raven-news-${crypto.randomUUID()}`, author: 'The Raven', text, ts: networkNow(), systemNotice: 'crew' };
    setNews((prev) => [...prev, line].slice(-NEWS_MAX));
  }, []);

  // A new day when the player comes back to the tab.
  const { refreshDay } = log;
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => document.visibilityState === 'visible' && refreshDay();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshDay);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshDay);
    };
  }, [enabled, refreshDay]);

  // A task done looks after the ship for everyone, and pays when a crewmate is aboard.
  useEffect(() => day.onDone((task, now) => {
    const raven = getRaven();
    raven?.supplies.done(task, now);
    void purse.pay(task, now, inCompany()).then((paid) => {
      if (paid) tell(`You earned ${paid} Credits.${task === 'morning' ? ' Good morning.' : task === 'sleep' ? ` That makes ${purse.today(now)} today.` : ''}`);
    }, unpaid);
  }), [day, purse, tell]);

  // It also lights a star, and a day with every task done moves the story on.
  const { dispatch, owner } = log;
  useEffect(() => {
    const read = () => playerStore(owner).getSnapshot().voyage;
    const tellDay = ({ clue, finale, offer }: Found) => tell(`Every task done today. ${finale ?? clue ?? (offer ? 'Captain Otto wants a heading from you. He is in the ship log.' : 'A new goal comes at midnight.')}`);
    const offDone = day.onDone((task, _now, last) => {
      const done = TASKS.find((t) => t.id === task);
      if (!done) return;
      const found = recordTask(read, dispatch, done.label, last);
      if (last) tellDay(found);
      else if (found.offer) tell('Captain Otto wants a heading from you. He is in the ship log.');
    });
    const offCrew = day.onCrewFinished(() => {
      const found = recordCrewDay(read, dispatch);
      if (found) tellDay(found);
      return !!found;
    });
    return () => { offDone(); offCrew(); };
  }, [day, dispatch, owner, tell]);

  // Checking off the crew's calendar pays the one whose mark stands.
  useEffect(() => {
    const look = () => {
      if (!isOnlinePlay()) return;
      const now = getEarthPoseTime();
      const due = getRaven()?.calendar.due(now);
      if (due) void purse.payCalendar(due, now).then((paid) => {
        if (paid) tell(`You earned ${paid} Credits for checking off the crew’s calendar today.`);
      }, unpaid);
    };
    const id = window.setInterval(look, 1000);
    return () => window.clearInterval(id);
  }, [purse, tell]);

  // The crew notice what you do anywhere in the world, aboard or not.
  useEffect(() => {
    if (!enabled) return;
    const stop = watchGame((topic) => mind.notice(topic));
    const save = () => mind.save();
    window.addEventListener('pagehide', save);
    return () => {
      stop();
      save();
      window.removeEventListener('pagehide', save);
    };
  }, [enabled, mind]);

  return { enabled, log, mind, chats, day, purse, logOpen, openLog, closeLog, screen, setScreen, news, tell, album, bookOpen, setBookOpen };
}

/** The Raven, once she is in the world. */
const useRaven = (): RavenFlight | null => useSyncExternalStore(subscribeRaven, getRaven);
/** Is this player at her controls? */
export const usePilotingRaven = (): boolean => useSyncExternalStore(subscribeRaven, isPilotingRaven);
/** Are they outside her on a rope? */
export const useOnRope = (): boolean => useSyncExternalStore(subscribeRaven, isOnRope);

/** Inside the Brain's Canvas: the ship, her decks and walls, and her crew. */
export function RavenWorld({ host, selfId, busy, toVillage }: { host: RavenHost; selfId: string; busy: boolean; toVillage: () => void }) {
  const raven = useRaven();
  const landed = useSyncExternalStore(subscribeRaven, () => getRaven()?.landed() ?? null);
  const earthRef = useRef<THREE.Group>(null);
  const shipRef = useRef<THREE.Group>(null);
  const [prefs] = usePrefs();
  const [work, setWork] = useState<StationId | null>(null);
  const { voyage } = host.log;
  const scene = useMemo(() => voyage && cabinScene(voyage), [voyage]);

  // She takes to the world with her decks, and moves on the physics clock.
  useEffect(() => {
    const land = launchRaven(() => selfId, () => getLocalMeshPeerId() ?? selfId, isInSwarm);
    const made = getRaven();
    if (!land || !made) return;
    const physics = getBrainPhysics();
    const offDeck = registerDeckSurface(ravenDeck(made.now));
    const offRope = registerFooting(ropeFooting(made), true);
    const offFooting = registerFooting(shipFooting(made), true);
    const offTick = physics.subscribe(() => made.tick(physics, 1 / PHYSICS_HZ));
    return () => {
      offTick();
      offDeck();
      offFooting();
      offRope();
      land();
    };
  }, [selfId]);

  const { basis, axes } = useMemo(() => ({ basis: new THREE.Matrix4(), axes: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const }), []);
  useFrame(() => {
    const pose = getEarthPose();
    earthRef.current?.position.set(...pose.center);
    earthRef.current?.quaternion.set(...pose.spinQuat);
    const ship = shipRef.current;
    if (!raven || !ship) return;
    // The camera has already placed her for this frame (BrainUniverseScene).
    const at = raven.drawing();
    ship.position.set(...at.origin);
    basis.makeBasis(axes[0].set(...at.starboard), axes[1].set(...at.up), axes[2].set(...at.heading).negate());
    ship.quaternion.setFromRotationMatrix(basis);
    // After the camera (-1), before whatever asks where her walls are (0), such as the star hunt.
  }, -0.5);

  // Her walls hide the stars; her windows don't.
  useEffect(() => (raven && shipRef.current ? registerSkyBlocker(shipRef.current) : undefined), [raven]);

  const whereAmI = useCallback(() => {
    const me = getRaven()?.aboard() ?? null;
    return me && !me.out && me.y > -0.5 && me.y < 3 ? me : null;
  }, []);

  // The button by the back door: home to the village or, out in space, through the door on a rope.
  const goHome = useCallback(() => {
    const ship = getRaven();
    if (!ship) return;
    if (ship.inSpace()) { ship.goOutside(getBrainPhysics()); return; }
    if (!ship.landed()) return;
    ship.goAshore();
    toVillage();
    toast.message('You are back in the village', { id: 'raven-home' });
  }, [toVillage]);

  const tavern = useCallback(() => {
    const shut = goToTavern(selfId);
    if (shut) toast.message(shut, { id: 'raven-door' });
  }, [selfId]);

  if (!raven) return null;
  return (
    <>
      <TavernDoorAshore trail={scene?.pawTrail ?? false} />
      <group ref={earthRef}>
        <group ref={shipRef}>
          <RavenShip landed={landed} scene={scene} motion={prefs.motion} showering={work === 'shower'} screen={host.screen} onScreen={host.setScreen} />
          <ShipLife
            whereAmI={whereAmI} voyage={voyage} mind={host.mind} flight={raven} day={host.day} onWork={setWork} onHome={goHome}
            logOpen={host.logOpen} onOpenLog={host.openLog} onCloseLog={host.closeLog} busy={busy || host.screen === 'max' || host.bookOpen}
            onBook={() => host.setBookOpen(true)}
            onTavern={tavern} onNews={host.tell} screen={host.screen} setScreen={host.setScreen}
          />
          <Ropes raven={raven} />
        </group>
      </group>
    </>
  );
}

/** Over the view: the controls while you fly her, your post, your day aboard and the crew. */
export function RavenHud({ host, mobile, toVillage }: { host: RavenHost; mobile: boolean; toVillage: () => void }) {
  const raven = useRaven();
  const flying = usePilotingRaven();
  return raven && <Hud raven={raven} host={host} flying={flying} mobile={mobile} toVillage={toVillage} />;
}

function Hud({ raven, host, flying, mobile, toVillage }: { raven: RavenFlight; host: RavenHost; flying: boolean; mobile: boolean; toVillage: () => void }) {
  const outside = useOnRope();
  const seen = useCrewWatch(raven, host.tell);
  const { bookOpen, setBookOpen } = host;
  useEffect(() => { if (!seen.aboard && bookOpen) setBookOpen(false); }, [seen.aboard, bookOpen, setBookOpen]);
  useSurvival(raven, host.day, toVillage, host.tell);
  // One card open at a time; both start folded on a small screen.
  const [card, setCard] = useState<'day' | 'crew' | null>(() => (!mobile && window.innerHeight > 720 ? 'day' : null));
  const toggle = (id: 'day' | 'crew') => () => setCard((c) => (c === id ? null : id));
  const { post, bunk } = seen.crew.find((m) => m.self) ?? {};
  return (
    <>
      {!host.logOpen && (
        <div className="absolute left-3 z-[60] w-56 space-y-1.5 text-sm text-[#f6ecd9]" style={{ top: mobile ? '10.5rem' : '7rem' }}>
          <ShipDayCard raven={raven} day={host.day} guest={host.purse.guest} open={card === 'day'} onToggle={toggle('day')} />
          {seen.aboard && (seen.underWay || seen.crew.length > 1 || post) && <CrewCard seen={seen} open={card === 'crew'} onToggle={toggle('crew')} />}
        </div>
      )}
      {flying && <PilotControls raven={raven} mobile={mobile} />}
      {outside && <RopePanel raven={raven} />}
      {post && !host.logOpen && <PostPanel raven={raven} post={post} underWay={seen.underWay} mobile={mobile} />}
      {bunk && <SleepPanel raven={raven} day={host.day} purse={host.purse} mobile={mobile} />}
      {seen.canReturn && <ReturnCard raven={raven} mobile={mobile} />}
      {host.bookOpen && seen.aboard && <BookFateDialog key={host.log.owner ?? 'guest'} album={host.album} close={() => host.setBookOpen(false)} />}
      {seen.stranded && <StrandedCard world={seen.stranded} mobile={mobile} toVillage={toVillage} />}
    </>
  );
}

/**
 * The ship log, opened from its stand on the bridge. It sits beside the view
 * (below it on a phone); the world carries on, and walking away closes it.
 */
export function RavenLog({ host }: { host: RavenHost }) {
  const { log, logOpen, closeLog, bookOpen, setBookOpen } = host;
  const raven = useRaven();
  useEffect(() => {
    // Esc closes the book first.
    if (!logOpen || bookOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLog();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [logOpen, bookOpen, closeLog]);
  if (!logOpen) return null;
  const message = statusMessage(log);
  return (
    <aside
      data-no-look="true"
      data-raven-log=""
      aria-label="The Raven’s ship log"
      className="absolute inset-x-0 bottom-0 z-[80] flex h-[55%] flex-col rounded-t-xl border border-[#4a3a26] bg-[#120e0b]/95 text-[#f6ecd9] md:inset-x-auto md:bottom-3 md:right-3 md:top-20 md:h-auto md:w-[26rem] md:rounded-xl"
    >
      <div className="flex items-center justify-between border-b border-[#4a3a26] py-1 pl-4 pr-1">
        <strong className="text-[#e9a94c]">Ship log</strong>
        <button type="button" onClick={closeLog} className="min-h-11 rounded-lg px-3 text-[#d2bf9f] hover:text-[#f6ecd9]">
          Close
        </button>
      </div>
      {message && (
        <p role={log.status === 'loading' ? 'status' : 'alert'} className="m-3 mb-0 rounded-lg bg-black/40 px-3 py-2 text-sm">
          {message}
          {log.status === 'save-error' && (
            <button type="button" onClick={log.retry} className="ml-2 underline">
              Try again
            </button>
          )}
        </p>
      )}
      {log.voyage && raven && (
        <ShipLogPanel
          raven={raven} day={host.day} mind={host.mind} chats={host.chats}
          voyage={log.voyage} onAction={log.dispatch} onReset={log.reset} onOpenBook={() => setBookOpen(true)} saved={log.status !== 'temporary'} guest={host.purse.guest}
        />
      )}
    </aside>
  );
}
