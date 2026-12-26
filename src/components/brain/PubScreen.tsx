import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { getLocalPeerId } from '@/lib/pub/gameTableStore';
import {
  askForPubScreen,
  getPubScreen,
  screenPosition,
  setPubScreenPlaying,
  usePubScreen,
} from '@/lib/pub/pubScreenStore';
import {
  getPubScreenLocal,
  getPubScreenName,
  setInsideLounge,
  setPubPlayerInfo,
  setPubScreenJoin,
  usePubScreenLocal,
} from '@/lib/pub/pubScreenLocal';
import { useSkipsHeavyMedia } from '@/lib/brain/builderRenderModeStore';
import { LOUNGE, LOUNGE_WALL_H } from '@/lib/pub/pubLounge';
import { ARCADE, isUpstairs, setUpstairs } from '@/lib/pub/pubArcade';
import { minutesLeft, useScreenHolder } from '@/lib/pub/screenReservations';
import { newSyncMemory, nextSyncAction, startLooksBlocked } from '@/lib/pub/pubScreenSync';
import { YT, YouTubePlayer, youtubeErrorText, youtubePlayerSrc } from '@/lib/pub/youtubePlayer';

/**
 * PubScreen — the watch-party screen in the pub's upstairs lounge. A plain plane facing
 * local +Z; the caller turns it to face out of its wall.
 *
 * The film is a real YouTube frame laid on the page *behind* the canvas. The
 * screen's plane clears a window in the canvas (`CUTOUT`), so walls, stools
 * and people in front of the screen cover the film as they should, and the
 * film never shows through the pub's walls from outside. The frame exists
 * only while you are in the lounge: going downstairs stops the film and its sound.
 */

/** 16:9, as tall as the lounge's 3.6 m wall comfortably takes. */
export const SCREEN_W = 5.6;
export const SCREEN_H = (SCREEN_W * 9) / 16;

/** The frame's own size in CSS pixels, laid onto the plane in the world. */
const CSS_W = 1280;
const CSS_H = 720;
/** Drei's transformed Html draws 40 CSS px per world unit. */
const HTML_SCALE = (SCREEN_W * 40) / CSS_W;

const SYNC_TICK_MS = 250;
/** Ask around this often, in case a change was missed. */
const ASK_EVERY_MS = 15_000;
/** A state change this soon after a click on the film was that click. */
const CLICK_WINDOW_MS = 1500;

/**
 * Clears a window in the canvas (colour and alpha zero) and keeps its depth.
 * A shader, because three writes alpha 1 for any opaque built-in material.
 */
const CUTOUT = new THREE.ShaderMaterial({
  vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
  blending: THREE.NoBlending,
});

/**
 * Whether you (your avatar, not the camera) are up in the lounge, where the
 * film can be seen and heard; games downstairs stay quiet. Lives in the roof
 * block's frame: the lounge floor is just above its origin, +x is west.
 */
export function LoungePresenceProbe() {
  const ref = useRef<THREE.Group>(null);
  const local = useMemo(() => new THREE.Vector3(), []);
  const nextCheck = useRef(0);
  useFrame(({ camera }) => {
    const now = performance.now();
    if (!ref.current || now < nextCheck.current) return;
    nextCheck.current = now + 200;
    const selfId = getLocalPeerId();
    const body = selfId ? getBrainPhysics().getBodyRenderPos(selfId, now) : null;
    if (body) local.set(body[0], body[1], body[2]);
    else local.copy(camera.position);
    ref.current.worldToLocal(local);
    // Starts near the top of the stairs, with slack going back down.
    const floor = isUpstairs() ? -1.2 : -0.4;
    const r = -local.x;
    const upstairs = local.z > LOUNGE.south - 0.5 && local.z < LOUNGE.north + 0.5 && local.y > floor && local.y < LOUNGE_WALL_H;
    // The film stops in the arcade next door, past the wall between them.
    setInsideLounge(upstairs && r > 0 && r < LOUNGE.east + 0.5);
    setUpstairs(upstairs && r > ARCADE.west - 0.5 && r < LOUNGE.east + 0.5);
  });
  useEffect(() => () => { setInsideLounge(false); setUpstairs(false); }, []);
  return <group ref={ref} />;
}

function drawSlate(canvas: HTMLCanvasElement, title: string, line: string) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: W, height: H } = canvas;
  const glow = ctx.createRadialGradient(W / 2, H * 0.45, 40, W / 2, H / 2, W * 0.62);
  glow.addColorStop(0, '#1c2a26');
  glow.addColorStop(1, '#08090d');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#a8c98a';
  ctx.font = 'italic 34px Georgia, serif';
  ctx.fillText('The Green Cat & Red Dragon', W / 2, H * 0.27);
  ctx.fillStyle = '#f4c46a';
  ctx.font = 'bold 78px Georgia, serif';
  ctx.fillText(title, W / 2, H * 0.46, W - 120);
  ctx.fillStyle = '#e8dcc0';
  ctx.font = '36px Georgia, serif';
  // Wrap long explanations onto a second and third line.
  const lines: string[] = [];
  let row = '';
  for (const word of line.split(' ')) {
    const next = row ? `${row} ${word}` : word;
    if (row && ctx.measureText(next).width > W - 220) { lines.push(row); row = word; } else row = next;
  }
  lines.push(row);
  lines.forEach((text, i) => ctx.fillText(text, W / 2, H * 0.64 + i * 48));
}

function Slate({ title, line }: { title: string; line: string }) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = CSS_W;
    c.height = CSS_H;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { canvas: c, texture: t };
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => {
    drawSlate(canvas, title, line);
    texture.needsUpdate = true;
  }, [canvas, texture, title, line]);
  return (
    <mesh>
      <planeGeometry args={[SCREEN_W, SCREEN_H]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

/** The YouTube frame itself, held to the shared film clock. */
function Film({ videoId }: { videoId: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const { prefs, player: info } = usePubScreenLocal();
  // Set once: changing the address later would reload the film.
  const [src] = useState(() => {
    const state = getPubScreen();
    return youtubePlayerSrc(videoId, state ? Math.max(0, screenPosition(state)) : 0);
  });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let clickedAt = -Infinity;
    let lastState: number = YT.UNSTARTED;
    let greeted = false;
    const memory = newSyncMemory();

    const applySound = () => {
      const { volume, muted } = getPubScreenLocal().prefs;
      player.command('setVolume', volume);
      player.command(muted ? 'mute' : 'unMute');
    };
    const player = new YouTubePlayer(frame, (snap) => {
      if (snap.ready && !greeted) { greeted = true; applySound(); }
      setPubPlayerInfo({
        title: snap.title,
        durationSec: snap.duration,
        live: snap.live,
        error: snap.error === null ? null : youtubeErrorText(snap.error),
      });
      if (snap.state === lastState) return;
      lastState = snap.state;
      // Clicking the film pauses or plays it on this device; do the same for
      // the room, or the sync below would simply undo the click.
      if (performance.now() - clickedAt > CLICK_WINDOW_MS) return;
      if (snap.state === YT.PAUSED) setPubScreenPlaying(false, getPubScreenName());
      if (snap.state === YT.PLAYING) setPubScreenPlaying(true, getPubScreenName());
    });
    playerRef.current = player;
    setPubScreenJoin(() => player.command('playVideo'));

    const tick = window.setInterval(() => {
      const state = getPubScreen();
      const snap = player.snap;
      if (!snap.ready || snap.error !== null || !state || state.videoId !== videoId) return;
      const nowMs = performance.now();
      const action = nextSyncAction({
        nowMs,
        playing: state.playing,
        targetSec: screenPosition(state),
        playerState: snap.state,
        positionSec: player.position(nowMs),
        durationSec: snap.duration,
        live: snap.live,
      }, memory);
      if (action.kind === 'play') player.command('playVideo');
      else if (action.kind === 'pause') player.command('pauseVideo');
      else if (action.kind === 'seek') player.command('seekTo', action.toSec, true);
      else if (action.kind === 'finished') setPubPlayerInfo({ finished: true });
      setPubPlayerInfo({ blocked: startLooksBlocked(memory, nowMs) });
    }, SYNC_TICK_MS);

    // A click on the film moves the keyboard into YouTube's frame, and you
    // could no longer walk. Take it straight back; the click still counts.
    const onBlur = () => {
      if (document.activeElement !== frame) return;
      clickedAt = performance.now();
      window.setTimeout(() => { frame.blur(); window.focus(); }, 0);
    };
    window.addEventListener('blur', onBlur);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('blur', onBlur);
      setPubScreenJoin(null);
      setPubPlayerInfo({ blocked: false });
      player.dispose();
      playerRef.current = null;
    };
  }, [videoId]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player?.snap.ready) return;
    player.command('setVolume', prefs.volume);
    player.command(prefs.muted ? 'mute' : 'unMute');
  }, [prefs.volume, prefs.muted]);

  return (
    <div style={{ position: 'relative', width: CSS_W, height: CSS_H, background: '#000', overflow: 'hidden' }}>
      <iframe
        ref={frameRef}
        src={src}
        title="Pub screen"
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation"
        style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
      />
      {info.blocked && (
        <button
          type="button"
          onClick={() => playerRef.current?.command('playVideo')}
          style={{
            position: 'absolute', left: '50%', bottom: 36, transform: 'translateX(-50%)', padding: '18px 40px',
            borderRadius: 999, border: '3px solid #f4c46a', background: 'rgba(20,12,6,0.92)', color: '#f4c46a',
            font: 'bold 34px system-ui, sans-serif', cursor: 'pointer', whiteSpace: 'nowrap',
          }}
        >
          ▶ Click to join with sound
        </button>
      )}
    </div>
  );
}

/**
 * While a film is on, the canvas sits one layer above it and lets clicks
 * through. World clicks listen on the canvas's parent, so they still land.
 * Checked every frame because any other in-world label that mounts resets
 * these styles (drei's Html does so on every mount).
 */
function CanvasAboveFilm() {
  const canvas = useThree((s) => s.gl.domElement);
  useFrame(() => {
    const { style } = canvas;
    if (style.zIndex !== '1') style.zIndex = '1';
    if (style.position !== 'relative') style.position = 'relative';
    if (style.pointerEvents !== 'none') style.pointerEvents = 'none';
  });
  useEffect(() => () => {
    canvas.style.zIndex = '';
    canvas.style.position = '';
    canvas.style.pointerEvents = '';
  }, [canvas]);
  return null;
}

export function PubScreen() {
  const state = usePubScreen();
  const { inside, prefs, player } = usePubScreenLocal();
  const skipped = useSkipsHeavyMedia();
  const holder = useScreenHolder();
  const videoId = state?.videoId ?? null;
  const changeId = state?.id ?? null;

  useEffect(() => {
    // Also from downstairs, for the sign by the stairs.
    askForPubScreen();
    const timer = window.setInterval(askForPubScreen, ASK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [inside]);

  // Any change to what is on is a fresh start for this player too.
  useEffect(() => { setPubPlayerInfo({ finished: false, error: null }); }, [changeId]);
  useEffect(() => { setPubPlayerInfo({ title: '', durationSec: 0, live: false }); }, [videoId]);

  const showFilm = !skipped && inside && videoId !== null && !prefs.hidden && !player.finished && !player.error;
  const slate = ((): [string, string] => {
    if (!videoId && holder) return ['Reserved', `${holder.name} has the screen for ${minutesLeft(holder.until)}.`];
    if (!videoId) return ['Nothing on yet', 'Stand by the screen and hold to pick a video for everyone.'];
    if (skipped) return ['Films need Game mode', 'Pick Game under Options, Performance in the Builder panel to watch.'];
    if (!inside) return ['Now showing', 'Come up to the lounge to join the watch party.'];
    if (prefs.hidden) return ['Screen off for you', 'Everyone else can still see it. Turn it back on from the remote.'];
    if (player.error) return ["Can't play this one", player.error];
    return ['The end', 'Play it again or pick another from the remote.'];
  })();

  return (
    <group>
      {/* Surround, set back against the wall. */}
      <mesh position={[0, 0, -0.035]} castShadow>
        <boxGeometry args={[SCREEN_W + 0.16, SCREEN_H + 0.16, 0.06]} />
        <meshStandardMaterial color="#15110d" roughness={0.6} />
      </mesh>
      {showFilm ? (
        <>
          <CanvasAboveFilm />
          <mesh material={CUTOUT}>
            <planeGeometry args={[SCREEN_W, SCREEN_H]} />
          </mesh>
          <Html transform scale={HTML_SCALE} zIndexRange={[0, 0]}>
            <Film key={videoId} videoId={videoId} />
          </Html>
        </>
      ) : (
        <Slate title={slate[0]} line={slate[1]} />
      )}
    </group>
  );
}
