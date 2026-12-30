import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getEarthPose, EARTH_RADIUS, quatRotate, type Vec3 } from '@/lib/brain/earth';
import {
  canvasToMap, getNorthFrame, mapToCanvas, projectToMap, unprojectFromMap, worldToLocalNormal, type NorthFrame,
} from '@/lib/brain/mapProjection';
import { MAP_SURFACE_FILL, sampleMapSurface } from '@/lib/brain/mapSurface';
import { placeLabels } from '@/lib/brain/mapLabels';
import { getHomeNormal, getMapLandmarks, getOwnLandLandmarks, type LandmarkKind, type MapLandmark } from '@/lib/brain/mapLandmarks';
import {
  bearingTo, compassPoint, edgePin, formatBearing, formatDistance, getViewForward, getViewHeading,
} from '@/lib/brain/navigation';
import { getWeather, isWeatherFallback } from '@/lib/world/weather';
import { fahrenheitToCelsius } from '@/lib/world/temperature';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from '@/lib/brain/volcanoOrgan';
import { useIsMobile } from '@/hooks/use-mobile';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { getFleet } from '@/lib/brain/sea/fleet';
import { travel } from '@/lib/brain/sea/dockSite';
import { listBerths } from '@/lib/brain/sea/berths';
import { getCrewBoatKey } from '@/lib/brain/sea/crew';
import { worldToEarthLocal } from '@/lib/brain/footing';
import { saySight } from '@/lib/raven/ship/crew';
import { getSpaceChart } from '@/lib/raven/ship/spaceChart';
import { drawSpaceChart } from './spaceMapDraw';

interface Props {
  selfId: string;
  onClose: () => void;
}

const MAP_SIZE = 280;
/** Small map: half the width and height, a quarter of the area. */
const MAP_SIZE_SMALL = 140;
const SMALL_KEY = 'swarm:minimap:small';

function readSmall(): boolean {
  try { return localStorage.getItem(SMALL_KEY) === '1'; } catch { return false; }
}
/** Zoom levels: half-width of the map in metres. 2700 m is about half the planet. */
const MAP_RANGES_M = [300, 600, 1500, 2700] as const;
const DEFAULT_RANGE_INDEX = 1;
const RANGE_KEY = 'swarm:minimap:range';
/** The same out in space: the widest holds the planets too. */
const SPACE_RANGES_M = [1000, 3000, 9000, 18_000, 60_000] as const;
const DEFAULT_SPACE_RANGE_INDEX = 2;
const SPACE_RANGE_KEY = 'swarm:minimap:space-range';

function readRangeIndex(key: string, ranges: readonly number[], normal: number): number {
  try {
    const saved = localStorage.getItem(key);
    const v = Number(saved);
    if (saved !== null && Number.isInteger(v) && v >= 0 && v < ranges.length) return v;
  } catch { /* storage unavailable */ }
  return normal;
}

/**
 * North-up mini-map centred on the local self body. Everything is drawn
 * in Earth-local space through the shared azimuthal-equidistant
 * projection (`mapProjection.ts`), so the ground stays put while Earth
 * spins. Land and sea come from the same ground height the world is
 * built from (`mapSurface.ts`). Peers are violet, portals amber, boats
 * are hull arrows and the jetty is a brown line. Landmarks (home, volcano,
 * bar, fire pits, hives, nests, mountains, your own land) come from
 * `mapLandmarks.ts`. Your nearest land is pinned to the edge when it is off the map.
 *
 * Out in space, and on any other world, it is a chart of what lies around you instead
 * (`spaceChart.ts`): The Raven's bow is up, and north means nothing.
 */
export function MiniMapHUD({ selfId, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const physics = useMemo(() => getBrainPhysics(), []);
  const isMobile = useIsMobile();
  const [wx, setWx] = useState<LocalWeather | null>(null);
  /** Off the Earth: the way to each world, in words. */
  const [space, setSpace] = useState<string[] | null>(null);
  const [earthRange, setEarthRange] = useState(() => readRangeIndex(RANGE_KEY, MAP_RANGES_M, DEFAULT_RANGE_INDEX));
  const [spaceRange, setSpaceRange] = useState(() => readRangeIndex(SPACE_RANGE_KEY, SPACE_RANGES_M, DEFAULT_SPACE_RANGE_INDEX));
  const inSpace = space !== null;
  const ranges = inSpace ? SPACE_RANGES_M : MAP_RANGES_M;
  const rangeIndex = inSpace ? spaceRange : earthRange;
  const rangeRef = useRef<number>(MAP_RANGES_M[earthRange]);
  const spaceRangeRef = useRef<number>(SPACE_RANGES_M[spaceRange]);
  const [nav, setNav] = useState<NavLine | null>(null);
  const [small, setSmall] = useState(readSmall);
  const toggleSmall = useCallback(() => {
    setSmall((v) => {
      try { localStorage.setItem(SMALL_KEY, v ? '0' : '1'); } catch { /* storage unavailable */ }
      return !v;
    });
  }, []);
  const size = small ? MAP_SIZE_SMALL : MAP_SIZE;
  // The small map draws at screen density so its glyphs stay sharp.
  const dpr = small && typeof window !== 'undefined' ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : 1;
  const zoom = useCallback((step: number) => {
    (inSpace ? setSpaceRange : setEarthRange)((i) => {
      const next = Math.max(0, Math.min((inSpace ? SPACE_RANGES_M : MAP_RANGES_M).length - 1, i + step));
      try { localStorage.setItem(inSpace ? SPACE_RANGE_KEY : RANGE_KEY, String(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, [inSpace]);
  useEffect(() => {
    rangeRef.current = MAP_RANGES_M[earthRange];
    spaceRangeRef.current = SPACE_RANGES_M[spaceRange];
  }, [earthRange, spaceRange]);
  // Wheel over the map zooms (needs a non-passive listener to stop page scroll).
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(e.deltaY > 0 ? 1 : -1);
    };
    cv.addEventListener('wheel', onWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onWheel);
  }, [zoom]);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ id: number; sx: number; sy: number; bx: number; by: number } | null>(null);
  const onDown = useCallback((e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, bx: drag.x, by: drag.y };
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
  }, [drag.x, drag.y]);
  const onMove = useCallback((e: React.PointerEvent) => {
    const s = dragRef.current;
    if (!s || s.id !== e.pointerId) return;
    setDrag({ x: s.bx + e.clientX - s.sx, y: s.by + e.clientY - s.sy });
  }, []);
  const onUp = useCallback((e: React.PointerEvent) => {
    if (dragRef.current?.id !== e.pointerId) return;
    dragRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
  }, []);

  useEffect(() => {
    const read = () => {
      try {
        const body = physics.getBody(selfId);
        if (body) setWx(readLocalWeather(body.pos as Vec3));
      } catch { /* noop */ }
    };
    read();
    const t = setInterval(read, 1000);
    return () => clearInterval(t);
  }, [selfId, physics]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    // Land and sea live on their own offscreen layer, repainted only when
    // you have moved about one cell. Markers are drawn over it every frame.
    const terrain = document.createElement('canvas');
    terrain.width = size;
    terrain.height = size;
    const tctx = terrain.getContext('2d');
    let terrainAt: Vec3 | null = null;
    let terrainNorth: Vec3 | null = null;
    let terrainRange = 0;
    let frameRef: NorthFrame | null = null;
    const CELL_PX = small ? 2 : 4; // same 70×70 cells at either size
    const REPAINT_COS = Math.cos((2 * Math.PI) / 180); // repaint after 2° of turn

    const paintTerrain = (frame: NorthFrame, range: number) => {
      if (!tctx) return;
      const volcano = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID);
      for (let y = 0; y < size; y += CELL_PX) {
        for (let x = 0; x < size; x += CELL_PX) {
          const [e, n] = canvasToMap(x + CELL_PX / 2, y + CELL_PX / 2, size, range);
          const local = unprojectFromMap(frame, e, n);
          tctx.fillStyle = MAP_SURFACE_FILL[sampleMapSurface(local, volcano)];
          tctx.fillRect(x, y, CELL_PX, CELL_PX);
        }
      }
    };

    // Landmarks change slowly (a fire lit, a hive moved): re-read once a second.
    let landmarks: MapLandmark[] = [];
    let ownLand: MapLandmark[] = [];
    let landmarksAt = 0;
    let navAt = 0;

    let raf = 0;
    const draw = () => {
      try {
        const body = physics.getBody(selfId);
        if (!body) throw new Error('no self body yet');
        const pose = getEarthPose();
        const now = Date.now();
        const chart = getSpaceChart(worldToEarthLocal(body.pos as Vec3, pose), body.footing?.id, getViewForward(), selfId);
        if (chart) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawSpaceChart(ctx, chart, size, spaceRangeRef.current);
          if (now - navAt > 250) {
            navAt = now;
            // The way home always, and to the Moon; on the small map only the nearest of the planets besides.
            const planets = chart.worlds.slice(2).sort((a, b) => a.sight.metres - b.sight.metres);
            const said = [...chart.worlds.slice(0, 2), ...(small ? planets.slice(0, 1) : planets)].map((w) => saySight(w.name, w.sight));
            setSpace((old) => (old?.join() === said.join() ? old : said));
          }
          raf = requestAnimationFrame(draw);
          return;
        }
        setSpace(null);
        const self = worldToLocalNormal(body.pos as Vec3, pose);
        const frame = getNorthFrame(self, frameRef);
        frameRef = frame;
        const range = rangeRef.current;
        const repaintArc = ((range * 2) / (size / CELL_PX)) / EARTH_RADIUS;

        // Repaint land/sea once you've moved about a cell.
        const moved = terrainAt
          ? Math.acos(Math.max(-1, Math.min(1, self[0] * terrainAt[0] + self[1] * terrainAt[1] + self[2] * terrainAt[2])))
          : Infinity;
        // The cached layer is only translated, never rotated, so also
        // repaint when north has turned (near a pole it can swing fast).
        const turned = terrainNorth
          ? frame.north[0] * terrainNorth[0] + frame.north[1] * terrainNorth[1] + frame.north[2] * terrainNorth[2] < REPAINT_COS
          : true;
        if (moved >= repaintArc || turned || range !== terrainRange) {
          paintTerrain(frame, range);
          terrainAt = self;
          terrainNorth = frame.north;
          terrainRange = range;
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size, size);
        // The cached layer was painted around `terrainAt`; shift it so it
        // stays fixed to the ground until the next repaint.
        if (terrainAt) {
          const [oe, on] = projectToMap(frame, terrainAt);
          const [ox, oy] = mapToCanvas(oe, on, size, range);
          ctx.drawImage(terrain, ox - size / 2, oy - size / 2);
        }

        const toMap = (n: Vec3, slack = 1): [number, number] | null => {
          const [e, nn] = projectToMap(frame, n);
          if (Math.abs(e) > range * slack || Math.abs(nn) > range * slack) return null;
          return mapToCanvas(e, nn, size, range);
        };

        // Landmarks: small ones first so home, the bar and the volcano sit on top.
        if (now - landmarksAt > 1000) {
          ownLand = getOwnLandLandmarks(selfId);
          landmarks = [...getMapLandmarks(now), ...ownLand];
          landmarksAt = now;
        }
        const ordered = [...landmarks].sort((a, b) => LANDMARK_STYLE[a.kind].z - LANDMARK_STYLE[b.kind].z);
        const named: { lm: MapLandmark; x: number; y: number }[] = [];
        for (const lm of ordered) {
          const p = toMap(lm.n, 1.05);
          if (!p) continue;
          drawLandmark(ctx, lm, p[0], p[1]);
          if (LANDMARK_STYLE[lm.kind].showLabel) named.unshift({ lm, x: p[0], y: p[1] });
        }
        drawLabels(ctx, named, size);

        // Remote bodies: violet peers, amber portals.
        for (const b of physics.getBodies()) {
          if (b.id === selfId) continue;
          if (b.kind !== 'avatar' && b.kind !== 'portal') continue;
          const p = toMap(worldToLocalNormal(b.pos as Vec3, pose));
          if (!p) continue;
          ctx.fillStyle = b.kind === 'portal' ? 'hsl(38, 90%, 60%)' : 'hsl(265, 80%, 70%)';
          ctx.beginPath();
          ctx.arc(p[0], p[1], 4, 0, Math.PI * 2);
          ctx.fill();
        }

        // The jetties and the boats (already Earth-local): the hull points along her heading.
        for (const { site } of listBerths()) {
          const a = toMap(site.jettyStart, 1.2);
          const b = toMap(travel(site.jettyStart, site.jettyDir, site.jettyLength), 1.2);
          if (a && b) {
            ctx.strokeStyle = 'hsl(30, 45%, 50%)';
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
          }
        }
        const crewKey = getCrewBoatKey();
        for (const boat of getFleet().list()) {
          if (!boat.visible) continue;
          const { n, heading } = boat.vessel.motion;
          const c = toMap(n, 1.2);
          const bow = toMap(travel(n, heading, 40), 1.4);
          if (!c || !bow) continue;
          const ang = Math.atan2(bow[1] - c[1], bow[0] - c[0]);
          const mine = boat.kind === 'mine' || boat.key === crewKey;
          ctx.save();
          ctx.translate(c[0], c[1]);
          ctx.rotate(ang);
          ctx.fillStyle = mine ? 'hsl(45, 95%, 60%)' : boat.kind === 'dock' ? 'hsl(30, 45%, 62%)' : 'hsl(0, 0%, 92%)';
          ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.9)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(7, 0); ctx.lineTo(-5, -3.5); ctx.lineTo(-5, 3.5); ctx.closePath();
          ctx.fill(); ctx.stroke();
          ctx.restore();
        }

        // Your nearest land off the map: the same kind of pin, in green.
        let land: { n: Vec3; distanceM: number } | null = null;
        for (const lm of ownLand) {
          const { distanceM } = bearingTo(frame, lm.n);
          if (!land || distanceM < land.distanceM) land = { n: lm.n, distanceM };
        }
        if (land) {
          const [le, ln] = projectToMap(frame, land.n);
          if (Math.abs(le) > range || Math.abs(ln) > range) drawEdgePin(ctx, le, ln, land.distanceM, size, '🚩', 130);
        }

        // Home off the map: pin an arrow to the edge pointing the way, with the distance.
        const home = getHomeNormal();
        const toHome = bearingTo(frame, home);
        const [he, hn] = projectToMap(frame, home);
        if (Math.abs(he) > range || Math.abs(hn) > range) {
          drawEdgePin(ctx, he, hn, toHome.distanceM, size, '🏠', 180);
        }

        // You, at the centre: an arrow pointing the way you face.
        const heading = getViewHeading();
        drawSelf(ctx, heading, size);

        if (now - navAt > 250) {
          navAt = now;
          setNav({
            homeDistanceM: toHome.distanceM,
            homeBearing: toHome.bearing,
            heading,
          });
        }

        // North is always up: a small arrow and N in the top-right corner,
        // clear of the middle where landmark labels sit.
        const nx = size - 14;
        ctx.fillStyle = 'hsla(265, 70%, 8%, 0.75)';
        ctx.fillRect(nx - 10, 3, 20, 28);
        ctx.fillStyle = 'hsl(0, 85%, 65%)';
        ctx.beginPath();
        ctx.moveTo(nx, 6); ctx.lineTo(nx + 5, 13); ctx.lineTo(nx - 5, 13); ctx.closePath();
        ctx.fill();
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('N', nx, 16);

        // Border
        ctx.strokeStyle = 'hsla(180, 80%, 60%, 0.5)';
        ctx.lineWidth = 2;
        ctx.strokeRect(0, 0, size, size);
      } catch { /* best-effort */ }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [selfId, physics, size, small, dpr]);

  return (
    <div
      // Dragging the map moves only the map, never the camera.
      {...NO_LOOK}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      className={`absolute z-[80] touch-none select-none rounded-2xl border border-[hsla(180,80%,60%,0.3)] bg-[hsla(265,70%,8%,0.85)] ${small ? 'p-2' : 'p-3'} shadow-2xl`}
      // A phone's opens under the top bar (`--brain-top`, its measured height), clear of the joystick; desktop opens just above the compass.
      style={
        isMobile
          ? { top: 'calc(var(--brain-top, 6rem) + 0.25rem)', left: '0.5rem', transform: `translate(${drag.x}px, ${drag.y}px)` }
          : { bottom: 'calc(env(safe-area-inset-bottom, 0px) + 5.5rem)', left: '1rem', transform: `translate(${drag.x}px, ${drag.y}px)` }
      }
    >
      <div className={`${small ? 'mb-1' : 'mb-2'} flex items-center justify-between gap-1`}>
        <span className="cursor-grab text-[10px] font-bold uppercase tracking-widest text-[hsl(174,59%,66%)]">
          ⠿ {inSpace ? (small ? 'Space' : 'Space Map') : small ? 'Map' : 'Mini Map'}
        </span>
        <div className="flex items-center">
          <Button
            type="button" variant="ghost" size="icon" className="h-6 w-6"
            aria-label={small ? 'Make map bigger' : 'Make map smaller'} title={small ? 'Make map bigger' : 'Make map smaller'}
            onClick={toggleSmall}
          >
            {small ? <Maximize2 className="h-3 w-3" /> : <Minimize2 className="h-3 w-3" />}
          </Button>
          <Button type="button" variant="ghost" size="icon" className="h-6 w-6" aria-label="Close map" onClick={onClose}>
            <X className="h-3 w-3" />
          </Button>
        </div>
      </div>
      {wx && !inSpace && small && (
        <div
          className="mb-1 flex items-center justify-between gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-[10px] text-foreground/90"
          title={`${wx.label} · ${wx.tempF}°F / ${wx.tempC}°C · ${wx.rainChance}% ${wx.tempF <= 32 ? 'snow' : 'rain'}`}
        >
          <span className="font-bold">{wx.icon} {wx.tempF}°F</span>
          <span className="text-foreground/60">{wx.rainChance}% {wx.tempF <= 32 ? '❄' : '☂'}</span>
        </div>
      )}
      {wx && !inSpace && !small && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-foreground/5 px-2 py-1.5 text-xs text-foreground/90">
          <span className="font-semibold">{wx.icon} {wx.label}</span>
          <span className="font-bold">{wx.tempF}°F / {wx.tempC}°C</span>
          <span className="text-foreground/60">{wx.rainChance}% {wx.tempF <= 32 ? 'snow' : 'rain'}</span>
        </div>
      )}
      <div className="relative">
        <canvas
          ref={canvasRef}
          width={size * dpr}
          height={size * dpr}
          className={small ? 'block rounded' : 'rounded'}
          style={small
            ? { width: isMobile ? 110 : MAP_SIZE_SMALL, height: 'auto', aspectRatio: '1 / 1' }
            : { width: isMobile ? 'min(220px, calc(100vw - 3rem), max(110px, calc(100dvh - 30rem)))' : MAP_SIZE, height: 'auto', aspectRatio: '1 / 1' }}
        />
        <div className={`absolute flex items-center rounded-md bg-[hsla(265,70%,8%,0.75)] ${small ? 'bottom-1 left-1' : 'bottom-1.5 left-1.5 gap-1 p-0.5'}`}>
          <Button
            type="button" variant="ghost" size="icon" className={small ? 'h-5 w-5' : 'h-6 w-6'}
            aria-label="Zoom in" onClick={() => zoom(-1)} disabled={rangeIndex === 0}
          >
            <Plus className="h-3 w-3" />
          </Button>
          <span className={`text-center font-semibold text-foreground/80 ${small ? 'min-w-[2.25rem] text-[9px]' : 'min-w-[3.25rem] text-[10px]'}`}>
            {formatDistance(ranges[rangeIndex] * 2)}
          </span>
          <Button
            type="button" variant="ghost" size="icon" className={small ? 'h-5 w-5' : 'h-6 w-6'}
            aria-label="Zoom out" onClick={() => zoom(1)} disabled={rangeIndex === ranges.length - 1}
          >
            <Minus className="h-3 w-3" />
          </Button>
        </div>
      </div>
      {space && (
        <div className={`rounded-md bg-foreground/5 px-1.5 py-1 font-semibold text-foreground/90 ${small ? 'mt-1 max-w-[140px] text-[10px]' : 'mt-2 max-w-[220px] text-xs md:max-w-[280px]'}`}>
          {space.map((line) => <p key={line}>{line}</p>)}
        </div>
      )}
      {nav && !inSpace && small && (
        <div
          className="mt-1 flex items-center justify-between gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-[10px] text-foreground/90"
          title={nav.homeDistanceM < 15 ? 'You are home' : `Home ${formatDistance(nav.homeDistanceM)} ${compassPoint(nav.homeBearing)} · ${formatBearing(nav.homeBearing)}`}
        >
          <span className="font-semibold">
            🏠 {nav.homeDistanceM < 15 ? 'Home' : `${formatDistance(nav.homeDistanceM)} ${compassPoint(nav.homeBearing)}`}
          </span>
          {nav.heading !== null && <span className="text-foreground/60">➤ {compassPoint(nav.heading)}</span>}
        </div>
      )}
      {nav && !inSpace && !small && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-foreground/5 px-2 py-1.5 text-xs text-foreground/90">
          <span className="font-semibold">
            🏠 {nav.homeDistanceM < 15
              ? 'You are home'
              : `Home ${formatDistance(nav.homeDistanceM)} ${compassPoint(nav.homeBearing)} · ${formatBearing(nav.homeBearing)}`}
          </span>
          {nav.heading !== null && (
            <span className="text-foreground/60">Facing {compassPoint(nav.heading)}</span>
          )}
        </div>
      )}
    </div>
  );
}
interface NavLine {
  homeDistanceM: number;
  homeBearing: number;
  heading: number | null;
}

/** You: an arrow at the centre turned to your facing (a dot until the camera reports one). */
function drawSelf(ctx: CanvasRenderingContext2D, heading: number | null, size: number): void {
  const c = size / 2;
  ctx.save();
  ctx.fillStyle = 'hsl(180, 90%, 65%)';
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.95)';
  ctx.lineWidth = 1.5;
  ctx.translate(c, c);
  ctx.beginPath();
  if (heading === null) {
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
  } else {
    // Canvas rotation is clockwise, like a compass bearing.
    ctx.rotate(heading);
    ctx.moveTo(0, -11); ctx.lineTo(5.5, 7); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 7); ctx.closePath();
  }
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

/** A place off the map: its icon and an arrow pinned to the edge in its direction, with the distance. */
function drawEdgePin(
  ctx: CanvasRenderingContext2D, eastM: number, northM: number, distanceM: number, size: number, glyph: string, hue: number,
): void {
  const [x, y] = edgePin(eastM, northM, size, 16);
  const ang = Math.atan2(-northM, eastM); // canvas angle toward the place
  ctx.save();
  // Arrow tip pointing outward past the icon.
  ctx.translate(x, y);
  ctx.save();
  ctx.rotate(ang);
  ctx.fillStyle = `hsl(${hue}, 90%, 65%)`;
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.95)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(15, 0); ctx.lineTo(8, -6); ctx.lineTo(8, 6); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = `hsla(${hue}, 90%, 30%, 0.92)`;
  ctx.strokeStyle = `hsl(${hue}, 90%, 65%)`;
  ctx.beginPath();
  ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
  ctx.fill(); ctx.stroke();
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, 0, 1);
  // Distance label on the inward side so it never runs off the map.
  const label = formatDistance(distanceM);
  ctx.font = 'bold 10px sans-serif';
  const lx = -Math.cos(ang) * 22;
  const ly = -Math.sin(ang) * 18;
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.9)';
  ctx.strokeText(label, lx, ly);
  ctx.fillStyle = 'hsl(0, 0%, 96%)';
  ctx.fillText(label, lx, ly);
  ctx.restore();
}

const LANDMARK_STYLE: Record<LandmarkKind, { glyph: string; size: number; z: number; showLabel: boolean }> = {
  dragonRoost: { glyph: '🐉', size: 15, z: 4, showLabel: true },
  emberIsle: { glyph: '🏰', size: 14, z: 4, showLabel: true },
  mountain: { glyph: '▲', size: 10, z: 0, showLabel: false },
  nest: { glyph: '🥚', size: 11, z: 1, showLabel: false },
  hive: { glyph: '🐝', size: 11, z: 1, showLabel: false },
  firePit: { glyph: '🔥', size: 12, z: 2, showLabel: false },
  bar: { glyph: '🍺', size: 13, z: 3, showLabel: true },
  volcano: { glyph: '🌋', size: 15, z: 4, showLabel: true },
  firstWalkers: { glyph: '🦎', size: 14, z: 4, showLabel: true },
  firstPlants: { glyph: '🌱', size: 14, z: 4, showLabel: true },
  npcVillage: { glyph: '🛖', size: 14, z: 4, showLabel: true },
  land: { glyph: '🚩', size: 13, z: 4, showLabel: true },
  home: { glyph: '🏠', size: 15, z: 5, showLabel: true },
};

/** One landmark icon on a dark disc so it reads on land and sea alike. */
function drawLandmark(ctx: CanvasRenderingContext2D, lm: MapLandmark, x: number, y: number): void {
  const st = LANDMARK_STYLE[lm.kind];
  ctx.save();
  if (lm.kind === 'firePit' && !lm.lit) ctx.globalAlpha = 0.45;
  if (lm.kind === 'mountain') {
    ctx.fillStyle = 'hsl(30, 8%, 72%)';
    ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y + 4); ctx.lineTo(x - 5, y + 4); ctx.closePath();
    ctx.fill(); ctx.stroke();
  } else {
    const r = st.size * 0.62;
    ctx.fillStyle = lm.kind === 'home' ? 'hsla(180, 90%, 30%, 0.9)' : 'hsla(265, 70%, 8%, 0.72)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (lm.kind === 'home') {
      ctx.strokeStyle = 'hsl(180, 90%, 65%)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.font = `${st.size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(st.glyph, x, y + 1);
  }
  ctx.restore();
}

/** The places' names over every icon, the most important first, none on top of another. */
function drawLabels(ctx: CanvasRenderingContext2D, named: { lm: MapLandmark; x: number; y: number }[], size: number): void {
  ctx.save();
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'hsla(265, 70%, 8%, 0.85)';
  ctx.fillStyle = 'hsl(0, 0%, 96%)';
  const labels = named.map(({ lm, x, y }) => ({
    text: lm.label, x, y, gap: LANDMARK_STYLE[lm.kind].size * 0.7, width: ctx.measureText(lm.label).width,
  }));
  for (const { text, left, y } of placeLabels(labels, size)) {
    ctx.strokeText(text, left, y);
    ctx.fillText(text, left, y);
  }
  ctx.restore();
}

interface LocalWeather { icon: string; label: string; tempF: number; tempC: number; rainChance: number }

/** Local conditions read from the live weather field at the player's position. */
function readLocalWeather(pos: Vec3): LocalWeather {
  const pose = getEarthPose();
  const d: Vec3 = [pos[0] - pose.center[0], pos[1] - pose.center[1], pos[2] - pose.center[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  const worldN: Vec3 = [d[0] / len, d[1] / len, d[2] / len];
  const localN = quatRotate(pose.invSpinQuat, worldN);
  const s: Vec3 = [pose.sun[0] - pose.center[0], pose.sun[1] - pose.center[1], pose.sun[2] - pose.center[2]];
  const sl = Math.hypot(s[0], s[1], s[2]) || 1;
  const sunDot = (worldN[0] * s[0] + worldN[1] * s[1] + worldN[2] * s[2]) / sl;
  const w = getWeather();
  // Latitude cooling: |y| of the local normal ≈ sin(latitude).
  const lat = Math.abs(localN[1]);
  let tempF = 50 + Math.max(0, sunDot) * 38 - Math.max(0, -sunDot) * 14 - lat * 40 + w.humidity * 6;
  let nearest = Infinity; let raining = false; let charge = 0;
  for (const c of w.clouds) {
    const dot = Math.max(-1, Math.min(1, c.normal[0] * localN[0] + c.normal[1] * localN[1] + c.normal[2] * localN[2]));
    const ang = Math.acos(dot);
    const reach = (c.radius * 3) / EARTH_RADIUS + 0.03;
    if (ang < reach && ang < nearest) { nearest = ang; raining = c.raining; charge = c.charge; }
  }
  const under = nearest !== Infinity;
  if (under) tempF -= raining ? 8 : 4;
  const tempC = Math.round(fahrenheitToCelsius(tempF));
  tempF = Math.round(tempF);
  const rainChance = Math.round(Math.min(100, raining ? 90 + charge * 10 : under ? charge * 80 : w.humidity * 20));
  const cold = tempF <= 32;
  let icon = '☀️'; let label = 'Sunny';
  if (raining) { icon = cold ? '🌨️' : '🌧️'; label = cold ? 'Snow' : 'Rain'; }
  else if (under) { icon = '☁️'; label = 'Cloudy'; }
  else if (sunDot < 0) { icon = '🌙'; label = 'Clear night'; }
  else if (sunDot < 0.2) { icon = '🌤️'; label = 'Low sun'; }
  if (isWeatherFallback()) label += ' (lite)';
  return { icon, label, tempF, tempC, rainChance };
}
