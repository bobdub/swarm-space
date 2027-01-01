/** Draws the ground of the Moon or a planet (`groundMap.ts`) on the mini-map: you in the middle, north up. */
import { getEarthPose, type EarthPose, type Vec3 } from '@/lib/brain/earth';
import { groundVersion } from '@/lib/brain/globe';
import {
  blockLines, blockUnder, buildsOn, isOpposite, paintRelief, placeOn, plotsOn, ravenOn, type GroundWorld, type MapBuild, type PlotLook,
} from '@/lib/brain/groundMap';
import { getOwnLand, type MapLandmark } from '@/lib/brain/mapLandmarks';
import { getNorthFrame, mapToCanvas, projectToMap, type NorthFrame } from '@/lib/brain/mapProjection';
import { bearingTo, compassPoint, formatDistance, getViewHeading } from '@/lib/brain/navigation';
import type { Body } from '@/lib/brain/uqrcPhysics';
import { PLANET_POOLS, POOL_BED_M } from '@/lib/brain/planetPools';
import { isPlanet } from '@/lib/brain/planets';
import { dirOverWorld, worldRadius } from '@/lib/brain/worldGround';
import type { BlockStatus } from '@/lib/world/boundaryMarker';
import { landClaimsVersion } from '@/lib/world/landClaimsStore';
import { PLOT_CELL } from '@/lib/world/landPlots';
import { drawEdgePin, drawLabels, drawLandmark, drawNorthAndBorder, drawSelf, isMutedBody } from './mapMarks';

/** The ground is painted this much wider than the map, so you can walk a way before it must be painted again. */
const SPARE = 1.6;
/** You have walked far enough for that at this share of the map's half-width, and at most this far (m), as the world is round. */
const REPAINT_SHARE = 0.15;
const REPAINT_M = 25;
/** Points of ground across the painted layer. */
const CELLS = 128;
/** Blocks smaller than this on the map (pixels) get no lines. */
const LINES_FROM_PX = 4;
/** She is no body of the physics, but moves with its steps. */
const RAVEN = 'the-raven';
/** The Raven nearer than this (m) is under your own arrow. */
const BESIDE_M = 15;

const PLOT_FILL: Record<PlotLook, [fill: string, edge: string]> = {
  mine: ['hsla(130, 75%, 50%, 0.4)', 'hsl(130, 85%, 62%)'],
  others: ['hsla(28, 95%, 55%, 0.4)', 'hsl(28, 95%, 62%)'],
  public: ['hsla(220, 8%, 62%, 0.6)', 'hsl(220, 10%, 80%)'],
};

/** What is told under the map. */
export interface GroundNote {
  world: GroundWorld;
  block: BlockStatus;
  /** How far and which way The Raven is, when she is on this world. */
  raven: string | null;
}

export class GroundMapView {
  private layer: HTMLCanvasElement | null = null;
  private painted: { frame: NorthFrame; key: string } | null = null;
  private frame: NorthFrame | null = null;
  private read: { at: number; world: GroundWorld; land: MapLandmark[]; builds: MapBuild[] } | null = null;

  constructor(private readonly selfId: string, private readonly size: number, private readonly dpr: number) {}

  /**
   * `poseOf` gives the pose each body's place is true at (`placedAt` of the physics). The world moves on
   * between that and the next frame: read at any other pose, the whole map would shake.
   */
  draw(
    ctx: CanvasRenderingContext2D, world: GroundWorld, at: Vec3, range: number, now: number,
    bodies: readonly Pick<Body, 'id' | 'kind' | 'pos'>[], poseOf: (bodyId: string) => EarthPose = () => getEarthPose(),
  ): void {
    const { size, selfId } = this;
    const pose = poseOf(selfId);
    const radius = worldRadius(world);
    const frame = this.frame = getNorthFrame(dirOverWorld(at, world, pose), this.frame);

    this.paintLayer(world, frame, range);
    ctx.fillStyle = 'hsl(240, 45%, 5%)';
    ctx.fillRect(0, 0, size, size);
    if (this.layer && this.painted) {
      // It was painted round another spot, and north may lie another way there.
      const old = this.painted.frame;
      const [x, y] = mapToCanvas(...projectToMap(frame, old.up, radius), size, range);
      const n = old.north;
      const turn = Math.atan2(
        n[0] * frame.east[0] + n[1] * frame.east[1] + n[2] * frame.east[2],
        n[0] * frame.north[0] + n[1] * frame.north[1] + n[2] * frame.north[2],
      );
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(turn);
      ctx.drawImage(this.layer, (-size * SPARE) / 2, (-size * SPARE) / 2, size * SPARE, size * SPARE);
      ctx.restore();
    }

    const toMap = (n: Vec3): [number, number] | null => {
      const [e, nn] = projectToMap(frame, n, radius);
      return Math.abs(e) > range * 1.05 || Math.abs(nn) > range * 1.05 ? null : mapToCanvas(e, nn, size, range);
    };

    const pools = isPlanet(world) ? PLANET_POOLS[world] : [];
    ctx.fillStyle = 'hsl(190, 70%, 45%)';
    for (const p of pools) {
      const at = toMap(p.n);
      if (!at) continue;
      ctx.beginPath(); ctx.arc(at[0], at[1], Math.max(3, ((POOL_BED_M + 5) * size) / (range * 2)), 0, Math.PI * 2); ctx.fill();
    }

    // What is built and held changes slowly.
    if (!this.read || this.read.world !== world || now - this.read.at > 1000) {
      this.read = { at: now, world, land: getOwnLand(selfId).filter((m) => m.world === world), builds: buildsOn(world) };
    }
    const { land, builds } = this.read;
    const named: { lm: MapLandmark; x: number; y: number }[] = [];
    const mark = (lm: MapLandmark) => {
      const p = toMap(lm.n);
      if (!p) return;
      drawLandmark(ctx, lm, p[0], p[1]);
      named.unshift({ lm, x: p[0], y: p[1] });
    };
    ctx.fillStyle = 'hsl(265, 45%, 16%)';
    ctx.strokeStyle = 'hsl(0, 0%, 92%)';
    ctx.lineWidth = 1;
    const side = Math.max(3, Math.min(9, (PLOT_CELL * size) / (range * 2)));
    for (const b of builds) {
      const p = b.kind === 'piece' ? toMap(b.n) : null;
      if (!p) continue;
      ctx.fillRect(p[0] - side / 2, p[1] - side / 2, side, side);
      ctx.strokeRect(p[0] - side / 2, p[1] - side / 2, side, side);
    }
    for (const lm of land) mark(lm);
    for (const b of builds) {
      if (b.kind !== 'piece') mark({ kind: b.kind, key: b.key, n: b.n, label: b.kind === 'house' ? 'House' : 'Bar' });
    }

    const raven = ravenOn(world, poseOf(RAVEN));
    const toRaven = raven && bearingTo(frame, raven, radius).distanceM;
    if (raven && toRaven! > BESIDE_M) mark({ kind: 'raven', key: 'raven', n: raven, label: 'The Raven' });
    drawLabels(ctx, named, size);

    // The others who walk here.
    ctx.fillStyle = 'hsl(265, 80%, 70%)';
    for (const b of bodies) {
      if (b.id === selfId || b.kind !== 'avatar' || isMutedBody(b.id)) continue;
      const n = placeOn(world, b.pos as Vec3, poseOf(b.id));
      const p = n && toMap(n);
      if (!p) continue;
      ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, Math.PI * 2); ctx.fill();
    }

    // Off the map: the way to your nearest land, and to the ship home.
    const pin = (n: Vec3, glyph: string, hue: number) => {
      const [e, nn] = projectToMap(frame, n, radius);
      if (Math.abs(e) > range || Math.abs(nn) > range) drawEdgePin(ctx, e, nn, Math.hypot(e, nn), size, glyph, hue);
    };
    const nearest = land.map((m) => ({ n: m.n, d: bearingTo(frame, m.n, radius).distanceM })).sort((a, b) => a.d - b.d)[0];
    if (nearest) pin(nearest.n, '🚩', 130);
    const pool = pools.map((p) => ({ n: p.n, d: bearingTo(frame, p.n, radius).distanceM })).sort((a, b) => a.d - b.d)[0];
    if (pool) pin(pool.n, '💧', 190);
    if (raven) pin(raven, '🐦‍⬛', 45);

    drawSelf(ctx, getViewHeading(), size);
    drawNorthAndBorder(ctx, size);
  }

  note(world: GroundWorld, at: Vec3, poseOf: (bodyId: string) => EarthPose = () => getEarthPose()): GroundNote {
    const n = dirOverWorld(at, world, poseOf(this.selfId));
    const raven = ravenOn(world, poseOf(RAVEN));
    const way = raven && bearingTo(getNorthFrame(n, this.frame), raven, worldRadius(world));
    return {
      world,
      block: blockUnder(world, n, this.selfId),
      raven: way && (way.distanceM < BESIDE_M ? 'right here' : `${formatDistance(way.distanceM)} ${compassPoint(way.bearing)}`),
    };
  }

  /** Hills, land and the lines between blocks: painted now and then, and only moved in between. */
  private paintLayer(world: GroundWorld, frame: NorthFrame, range: number): void {
    const key = `${world}|${range}|${landClaimsVersion()}|${groundVersion()}`;
    const radius = worldRadius(world);
    if (this.painted?.key === key
      && bearingTo(frame, this.painted.frame.up, radius).distanceM < Math.min(REPAINT_M, range * REPAINT_SHARE)) return;
    this.painted = { frame, key };

    const layer = this.layer ??= document.createElement('canvas');
    const size = this.size * SPARE;
    const wide = range * SPARE;
    layer.width = layer.height = Math.round(size * this.dpr);
    const ctx = layer.getContext('2d');
    if (!ctx) return;

    const small = document.createElement('canvas');
    small.width = small.height = CELLS;
    const relief = small.getContext('2d');
    if (relief) {
      const image = relief.createImageData(CELLS, CELLS);
      image.data.set(paintRelief(world, frame, wide, CELLS));
      relief.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(small, 0, 0, layer.width, layer.height);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const spot = (n: Vec3) => mapToCanvas(...projectToMap(frame, n, radius), size, wide);
    if ((PLOT_CELL * this.size) / (range * 2) >= LINES_FROM_PX) {
      ctx.strokeStyle = 'hsla(0, 0%, 100%, 0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const line of blockLines(world, frame.up, wide * Math.SQRT2)) {
        line.forEach((n, i) => { const [x, y] = spot(n); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      }
      ctx.stroke();
    }
    ctx.lineWidth = 1.25;
    for (const plot of plotsOn(world, this.selfId)) {
      if (isOpposite(plot.corners, frame.up)) continue;
      const at = plot.corners.map((n) => projectToMap(frame, n, radius));
      // All of it past one edge of the layer.
      if ([0, 1].some((k) => at.every((c) => c[k] > wide) || at.every((c) => c[k] < -wide))) continue;
      [ctx.fillStyle, ctx.strokeStyle] = PLOT_FILL[plot.look];
      ctx.beginPath();
      at.forEach(([e, n], i) => { const [x, y] = mapToCanvas(e, n, size, wide); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }
}
