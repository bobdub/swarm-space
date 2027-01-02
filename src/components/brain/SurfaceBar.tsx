import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { Still, StillYard } from '@/components/brain/Still';
import { COMPOUND_TABLE } from '@/lib/virtualHub/compoundCatalog';
import { useBarLightsOn } from '@/lib/brain/barLightsStore';
import { BarLightSwitchButton } from '@/components/brain/BarLightSwitchButton';
import { registerPubAnchor, registerPubSeatAnchor } from '@/lib/world/pubAnchors';
import { barStoolOffsets, loungeSeatTableId, counterColliderOffsets } from '@/lib/pub/barStools';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import {
  BarFurnitureMesh, buildBarFurniture, useBarFurnitureAnchors,
  COUNTER_COLOR, COUNTER_TOP_COLOR, TABLE_COLOR, STOOL_COLOR, COUNTER_LEN, COUNTER_DEPTH, COUNTER_H, COUNTER_FORWARD, COUNTER_COLLIDER_R, STOOL_R, STOOL_H, STOOL_FORWARD, DARTS_H, DARTS_R, CARD_TABLE_R, CARD_TABLE_H, TABLE_R, TABLE_H,
} from '@/components/brain/BarFurniture';
import { BountyWallBoard } from '@/components/brain/BountyWallBoard';
import { BOUNTY_BOARD_TABLE, BOUNTY_BOARD_TAG, BOUNTY_BOARD_YAW, BOUNTY_H, BOUNTY_RIGHT, BOUNTY_W } from '@/lib/pub/bountyWall';
import { QuizOnTheBar } from '@/components/brain/QuizOnTheBar';
import { BAR_QUIZ_BACK, BAR_QUIZ_RIGHT, BAR_QUIZ_TABLE, BAR_QUIZ_TAG } from '@/lib/pub/quiz/barQuiz';
import { BarSignArt, DonorLeaderboardBoard, BAR_SIGN_ASPECT } from '@/components/brain/BarSignage';
import { WorldClockFace } from '@/components/brain/WorldClockFace';
import { StarChartBoard } from '@/components/brain/StarChartBoard';
import { setIndoors } from '@/lib/brain/starHuntStore';
import { LocalTimeButton } from '@/components/brain/LocalTimeButton';
import { useFrame } from '@react-three/fiber';
import { BarMirror } from '@/components/brain/BarMirror';
import { LoungePresenceProbe, PubScreen, SCREEN_H, SCREEN_W } from '@/components/brain/PubScreen';
import { Lamp } from '@/components/brain/Lamp';
import { PubLounge } from '@/components/brain/PubLounge';
import { PubArcade } from '@/components/brain/PubArcade';
import { ARCADE_CABINETS, ARCADE_DESK, ARCADE_TAG, arcadeTableId, type ArcadeSpot } from '@/lib/pub/pubArcade';
import { SNACK_STANDS, SNACK_TAG, snackTableId } from '@/lib/pub/snackStands';
import { SnackStands } from '@/components/brain/SnackStands';
import { registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { LOUNGE_FLOOR, LOUNGE_SEATS, LOUNGE_WALL_H, loungeDeck, SCREEN_F, SEAT_H, STAIRS, stairHeight } from '@/lib/pub/pubLounge';
import { MIRROR_RIGHTS, MIRROR_UP, type BarRoomLayout, type V3 } from '@/lib/brain/barMirror';

/**
 * SurfaceBar — minimal walkable bar: four walls, a flat roof, and an
 * open doorway on the south side. Replaces the previous WetWorkHabitat
 * "town" prefab while we figure out interactive landmarks.
 *
 * Collision is real: every wall segment is its own BuilderBlock so the
 * BuilderBlockEngine stamps a curvature basin (via pinSupportBasin) at
 * the segment's live world position each tick. The avatar's body
 * follows 𝒞_collide = −∇Π(u), so it gets pushed out of those basins
 * instead of phasing through. The doorway is just an absent segment —
 * no basin there, so players walk straight in.
 */

// Bar footprint (metres, local tangent frame: +X right, +Z forward).
// Sized for future fit-out: bar counter along the back wall, a cluster
// of tables + stools in the middle, a games nook to one side, and
// plenty of circulation space for avatars.
const HALF_W = BAR_HALF_W_M; // half-width along right axis (X) → 24 m wide
const HALF_D = BAR_HALF_D_M; // half-depth along forward axis (Z) → 20 m deep
const WALL_H = 4.0;    // wall height
const WALL_T = 0.5;    // wall thickness
const SEG_LEN = 2.5;   // length of one wall segment / basin spacing
const SEG_BASIN = 1.4; // collision basin radius per segment
const DOOR_HALF = 1.4; // half-width of the doorway opening (south wall)

const WOOD = COMPOUND_TABLE.door_single.color;
const STONE = COMPOUND_TABLE.wall_half.color;
const ROOF_COLOR = COMPOUND_TABLE.wall_half.color;

const SIGN_TEXT = '#f4c46a';       // warm amber spill light on the sign

// Lighting palette — warm interior tungsten + cool accent.
const CEILING_LIGHT_COLOR = '#ffd9a8';   // warm tungsten
/** Each ceiling lamp's strength, with the sconces' share in it. */
const CEILING_LIGHT = 6;
const SCONCE_LIGHT_COLOR = '#ffb070';    // amber sconce
const FIXTURE_OFF_COLOR = '#1a1410';     // dim when switched off

// Signage: the Green Cat & Red Dragon sign over the counter and outside by
// the door, and the donor leaderboard on the back wall behind the card table.
const SIGN_W = 3.6;
const SIGN_H = SIGN_W / BAR_SIGN_ASPECT;
const OUT_SIGN_W = 4.2;
const DONOR_W = 3.4;
const DONOR_H = 2.8;
/**
 * The donor board hangs on the back (north) wall in the far west corner,
 * behind the card table, so it faces you as you walk in the door. It sits
 * just clear of the back wall's west sconce, which lights it.
 */
export const DONOR_RIGHT = -HALF_W + 2.75;
/** Turns the board's face (local +Z) to −forward, south into the room. */
export const DONOR_BOARD_YAW = Math.PI;
/**
 * The clock and calendar hang on the back wall in the east corner, as far
 * from the middle as the donor board is on the other side, and face the door.
 */
export const CLOCK_RIGHT = HALF_W - 2.75;
const CLOCK_W = 1.9;
/**
 * The four star charts (one per constellation, for the star hunt) hang in a
 * 2 × 2 grid on the west wall in the games nook, to the left of the
 * dartboard as you face it (toward the front wall), clear of the wall
 * sconce. Read them here, then go out after dark and find the figures.
 */
const STARS_W = 1.2;
const STARS_H = 1.5;
const STARS_GAP = 0.1;
/** Grid half-width along the wall (two charts and a gap). */
export const STAR_GRID_HALF = STARS_W + STARS_GAP / 2;
/**
 * Each chart's place in the grid, in the chart group's frame (x along the
 * wall, to your right as you face it; y up). Top row: Cat, Dragon; bottom
 * row: Pirate Ship, Flask, matching the order of CONSTELLATIONS.
 */
const STAR_CHART_SLOTS: Array<{ id: string; x: number; y: number }> = [
  { id: 'cat', x: -(STARS_W + STARS_GAP) / 2, y: (STARS_H + STARS_GAP) / 2 },
  { id: 'dragon', x: (STARS_W + STARS_GAP) / 2, y: (STARS_H + STARS_GAP) / 2 },
  { id: 'ship', x: -(STARS_W + STARS_GAP) / 2, y: -(STARS_H + STARS_GAP) / 2 },
  { id: 'flask', x: (STARS_W + STARS_GAP) / 2, y: -(STARS_H + STARS_GAP) / 2 },
];
export const STAR_CHART_RIGHT = -HALF_W + WALL_T / 2 + 0.08;
export const STAR_CHART_FORWARD = -6.6;
/**
 * Turns the chart's face (local +Z) to local −X, east into the room. The
 * render frame's +X is the site frame's left, so the west wall
 * (−rightOffset) sits on local +X, like the dartboard's.
 */
export const STAR_CHART_YAW = -Math.PI / 2;

/** The watch-party screen hangs on the lounge's east wall, upstairs. */
export const SCREEN_RIGHT = HALF_W - WALL_T / 2 - 0.08;
const SCREEN_UP = LOUNGE_FLOOR + 1.9;
/** Turns the screen's face (local +Z) to local +X, west into the room. */
export const SCREEN_YAW = Math.PI / 2;

/** The back-bar mirrors hang flush on the back wall, glass 3 cm proud of the stone. */
export const MIRROR_FORWARD = HALF_D - WALL_T / 2 - 0.03;

/** The roof around the stairwell: [west, east, south, north] in the site frame. */
const ROOF_SLABS: Array<[number, number, number, number]> = (() => {
  const w = HALF_W + WALL_T / 2;
  const d = HALF_D + WALL_T / 2;
  return [
    [-w, w, STAIRS.north, d],
    [-w, w, -d, STAIRS.south],
    [-w, STAIRS.west, STAIRS.south, STAIRS.north],
    [STAIRS.east, w, STAIRS.south, STAIRS.north],
  ];
})();

type SegmentSpec = {
  id: string;
  rightOffset: number;
  forwardOffset: number;
  /** 'x' = wall runs along right axis; 'z' = wall runs along forward axis. */
  axis: 'x' | 'z';
  length: number;
};

function buildSegments(): SegmentSpec[] {
  const segs: SegmentSpec[] = [];
  // Helper to lay segments along an axis between two coords.
  const stripX = (z: number, fromX: number, toX: number, idPrefix: string) => {
    const total = toX - fromX;
    const count = Math.max(1, Math.round(total / SEG_LEN));
    const step = total / count;
    for (let i = 0; i < count; i++) {
      const cx = fromX + step * (i + 0.5);
      segs.push({ id: `${idPrefix}-${i}`, rightOffset: cx, forwardOffset: z, axis: 'x', length: step });
    }
  };
  const stripZ = (x: number, fromZ: number, toZ: number, idPrefix: string) => {
    const total = toZ - fromZ;
    const count = Math.max(1, Math.round(total / SEG_LEN));
    const step = total / count;
    for (let i = 0; i < count; i++) {
      const cz = fromZ + step * (i + 0.5);
      segs.push({ id: `${idPrefix}-${i}`, rightOffset: x, forwardOffset: cz, axis: 'z', length: step });
    }
  };
  // North wall (back): forward = +HALF_D, full width.
  stripX(+HALF_D, -HALF_W, +HALF_W, 'wall-n');
  // South wall (front, with doorway): forward = -HALF_D, two strips skipping the door.
  stripX(-HALF_D, -HALF_W, -DOOR_HALF, 'wall-s-l');
  stripX(-HALF_D, +DOOR_HALF, +HALF_W, 'wall-s-r');
  // East wall: right = +HALF_W, full depth.
  stripZ(+HALF_W, -HALF_D, +HALF_D, 'wall-e');
  // West wall: right = -HALF_W.
  stripZ(-HALF_W, -HALF_D, +HALF_D, 'wall-w');
  return segs;
}

export const SurfaceBar = memo(function SurfaceBar({
  anchorPeerId,
  rightOffset = BAR_RIGHT_M,
  forwardOffset = BAR_FORWARD_M,
  id = 'bar-01',
}: {
  anchorPeerId: string;
  rightOffset?: number;
  forwardOffset?: number;
  id?: string;
}) {
  const segments = useMemo(buildSegments, []);

  // Stable list of (block id, body id, segment) tuples for this bar.
  const blocks = useMemo(() => {
    return segments.map((seg) => {
      const blockId = `${id}:${seg.id}:${anchorPeerId}`;
      return { seg, blockId, bodyId: `bar-wall:${blockId}` };
    });
  }, [segments, id, anchorPeerId]);

  // Invisible colliders that make the counter solid to walk into.
  const counterColliders = useMemo(() => {
    return counterColliderOffsets(COUNTER_LEN).map((x, i) => ({
      blockId: `${id}:counter-solid-${i}:${anchorPeerId}`,
      rightOffset: x,
    }));
  }, [id, anchorPeerId]);

  // Roof is a single block centred on the bar.
  const roofBlockId = `${id}:roof:${anchorPeerId}`;
  const roofBodyId = `bar-roof:${roofBlockId}`;

  // ── Furniture blocks ──────────────────────────────────────────────
  // Each piece is its own BuilderBlock so collision works (the avatar
  // can't phase through the counter or tables).
  const furniture = useMemo(() => buildBarFurniture(id, anchorPeerId), [id, anchorPeerId]);

  // The lounge's sofa seats: one block each, so sitting works like a stool.
  const loungeSeats = useMemo(() => LOUNGE_SEATS.map((seat, i) => {
    const blockId = `${id}:sofa-${i}:${anchorPeerId}`;
    return { ...seat, blockId, bodyId: `pub-sofa:${blockId}` };
  }), [id, anchorPeerId]);
  useEffect(() => {
    const cleanups = loungeSeats.flatMap((seat, i) => {
      const tableId = loungeSeatTableId(id, i);
      return [
        registerPubAnchor({ key: seat.bodyId, tag: 'lounge-sofa', bodyId: seat.bodyId, tableId }),
        registerPubSeatAnchor({ tableId, index: 0, bodyId: seat.bodyId, height: SEAT_H }),
      ];
    });
    return () => cleanups.forEach((fn) => fn());
  }, [loungeSeats, id]);

  // The arcade's cabinets and its desk: one block each, for walking up to.
  const arcadeSpots = useMemo(() => [...ARCADE_CABINETS, ARCADE_DESK].map((spot: ArcadeSpot, i) => {
    const slot = i < ARCADE_CABINETS.length ? i : null;
    const blockId = `${id}:arcade-${slot ?? 'desk'}:${anchorPeerId}`;
    return { spot, slot, blockId, bodyId: `pub-arcade:${blockId}` };
  }), [id, anchorPeerId]);
  useEffect(() => {
    const cleanups = arcadeSpots.map(({ slot, bodyId }) =>
      registerPubAnchor({ key: bodyId, tag: ARCADE_TAG, bodyId, tableId: arcadeTableId(slot) }));
    return () => cleanups.forEach((fn) => fn());
  }, [arcadeSpots]);

  // The snack stands in the lounge and the arcade, for walking up to.
  const snackStands = useMemo(() => SNACK_STANDS.map(({ room, spot }) => {
    const blockId = `${id}:snacks-${room}:${anchorPeerId}`;
    return { spot, room, blockId, bodyId: `pub-snacks:${blockId}` };
  }), [id, anchorPeerId]);
  useEffect(() => {
    const cleanups = snackStands.map(({ room, bodyId }) =>
      registerPubAnchor({ key: bodyId, tag: SNACK_TAG, bodyId, tableId: snackTableId(room) }));
    return () => cleanups.forEach((fn) => fn());
  }, [snackStands]);

  // The lounge floor, its stairs and walls are ground you can walk on.
  useEffect(
    () => registerDeckSurface(loungeDeck(`pub-lounge:${id}`, anchorPeerId, rightOffset, forwardOffset)),
    [id, anchorPeerId, rightOffset, forwardOffset],
  );



  useBarFurnitureAnchors(furniture, id);

  // Wall sign — "The Green Cat & Red Dragon" art, mounted on the inside of
  // the north wall over the counter.
  const signBlockId = `${id}:sign:${anchorPeerId}`;
  const signBodyId = `bar-sign:${signBlockId}`;
  // The same sign outside, on the front (south) wall beside the doorway.
  const outSignBlockId = `${id}:sign-out:${anchorPeerId}`;
  const outSignBodyId = `bar-sign:${outSignBlockId}`;
  // Donor leaderboard on the back wall behind the card table, facing the door.
  const donorBlockId = `${id}:donors:${anchorPeerId}`;
  const donorBodyId = `bar-donors:${donorBlockId}`;
  // The world clock and calendar, on the back wall across from the donor board.
  const clockBlockId = `${id}:clock:${anchorPeerId}`;
  const clockBodyId = `bar-clock:${clockBlockId}`;
  // The four star charts for the star hunt, beside the dartboard facing into the room.
  const starsBlockId = `${id}:stars:${anchorPeerId}`;
  const starsBodyId = `bar-stars:${starsBlockId}`;

  // The bounty board on the front wall, left of the door as you come in.
  const bountyBlockId = `${id}:bounties:${anchorPeerId}`;
  const bountyBodyId = `bar-bounties:${bountyBlockId}`;
  useEffect(() => registerPubAnchor({
    key: bountyBodyId, tag: BOUNTY_BOARD_TAG, bodyId: bountyBodyId, tableId: BOUNTY_BOARD_TABLE,
  }), [bountyBodyId]);

  // The Quantum Quiz, standing on the counter between two stools.
  const quizBlockId = `${id}:quiz:${anchorPeerId}`;
  const quizBodyId = `bar-quiz:${quizBlockId}`;
  useEffect(() => registerPubAnchor({
    key: quizBodyId, tag: BAR_QUIZ_TAG, bodyId: quizBodyId, tableId: BAR_QUIZ_TABLE,
  }), [quizBodyId]);

  // The watch-party screen on the east wall.
  const screenBlockId = `${id}:screen:${anchorPeerId}`;
  const screenBodyId = `pub-screen:${screenBlockId}`;
  useEffect(() => registerPubAnchor({
    key: screenBodyId,
    tag: 'pub-screen',
    bodyId: screenBodyId,
    tableId: `pub:screen:${id}`,
  }), [screenBodyId, id]);

  // Back-bar mirrors, either side of the sign. Each is a block on the wall
  // (the wall segments behind it are its collider) and carries the room's
  // layout so its glass can trace reflections without re-rendering.
  const mirrors = useMemo(() => MIRROR_RIGHTS.map((right, i) => {
    const blockId = `${id}:mirror-${i}:${anchorPeerId}`;
    return { blockId, bodyId: `bar-mirror:${blockId}`, site: [right, MIRROR_UP, MIRROR_FORWARD] as V3 };
  }), [id, anchorPeerId]);

  // ── Interior lighting state ───────────────────────────────────────
  // Driven by a plain external store toggled from a DOM overlay button
  // in BrainUniverseScene. Keeping the toggle outside the 3D scene
  // graph is what makes it 100% reliable — the click is a normal HTML
  // button click, never a WebGL raycast.
  const lightsOn = useBarLightsOn();
  const signOn = true;

  // Ceiling fixture grid (positions are local to the roof block centre).
  const ceilingFixtures = useMemo(() => {
    const xs = [-HALF_W * 0.55, 0, +HALF_W * 0.55];
    const zs = [-HALF_D * 0.5, +HALF_D * 0.5];
    const out: Array<{ x: number; z: number }> = [];
    for (const x of xs) for (const z of zs) out.push({ x, z });
    return out;
  }, []);

  // Wall sconces — positions local to the roof block centre, with a
  // wall-normal so we can rotate the fixture to face inward.
  const wallSconces = useMemo(() => {
    const list: Array<{ x: number; z: number; nx: number; nz: number }> = [];
    // North wall (back) — 2 sconces; the centre spot is the sign over the counter.
    for (const x of [-HALF_W * 0.6, +HALF_W * 0.6]) {
      list.push({ x, z: +HALF_D - 0.3, nx: 0, nz: -1 });
    }
    // South wall (front) — the west side only (+x here); the stairs to the
    // lounge climb the east side.
    list.push({ x: +HALF_W * 0.6, z: -HALF_D + 0.3, nx: 0, nz: +1 });
    // East/West walls — 2 each
    for (const z of [-HALF_D * 0.5, +HALF_D * 0.5]) {
      list.push({ x: +HALF_W - 0.3, z, nx: -1, nz: 0 });
      list.push({ x: -HALF_W + 0.3, z, nx: +1, nz: 0 });
    }
    return list;
  }, []);

  // The interior as the mirrors trace it, in the site frame (right, up
  // from the floor, forward). It mirrors the furniture and lights above.
  const mirrorRoom = useMemo<BarRoomLayout>(() => {
    const roofY = WALL_H + 0.15;
    const stoolCyl = (r: number, f: number) => ({ r, f, radius: STOOL_R, height: STOOL_H, color: STOOL_COLOR });
    const wallX = -HALF_W + WALL_T / 2;
    return {
      halfW: HALF_W,
      halfD: HALF_D,
      wallH: WALL_H,
      wallT: WALL_T,
      doorHalf: DOOR_HALF,
      doorH: roofY - 0.75,
      wallColor: STONE,
      floorColor: '#3f6b2a',
      ceilingColor: ROOF_COLOR,
      boxes: [
        { min: [-COUNTER_LEN / 2, 0, COUNTER_FORWARD - COUNTER_DEPTH / 2], max: [COUNTER_LEN / 2, COUNTER_H, COUNTER_FORWARD + COUNTER_DEPTH / 2], color: COUNTER_COLOR },
        { min: [-COUNTER_LEN / 2, COUNTER_H, COUNTER_FORWARD - COUNTER_DEPTH / 2 - 0.075], max: [COUNTER_LEN / 2, COUNTER_H + 0.06, COUNTER_FORWARD + COUNTER_DEPTH / 2 + 0.075], color: COUNTER_TOP_COLOR },
        // Dartboard on the west wall: backing, then the playing face.
        { min: [wallX, DARTS_H - DARTS_R - 0.08, -3 - DARTS_R - 0.08], max: [wallX + 0.09, DARTS_H + DARTS_R + 0.08, -3 + DARTS_R + 0.08], color: '#1d1206' },
        { min: [wallX, DARTS_H - DARTS_R * 0.8, -3 - DARTS_R * 0.8], max: [wallX + 0.11, DARTS_H + DARTS_R * 0.8, -3 + DARTS_R * 0.8], color: '#b8ae98' },
        // The four star charts beside it.
        { min: [wallX, 2.0 - STARS_H - STARS_GAP / 2, STAR_CHART_FORWARD - STAR_GRID_HALF], max: [wallX + 0.06, 2.0 + STARS_H + STARS_GAP / 2, STAR_CHART_FORWARD + STAR_GRID_HALF], color: '#1b2440' },
        // The stairs to the lounge, as three blocks.
        ...[0, 1, 2].map((i) => {
          const third = (STAIRS.east - STAIRS.west) / 3;
          const r = STAIRS.west + third * i;
          return { min: [r, 0, STAIRS.south] as V3, max: [r + third, stairHeight(r + third / 2)!, STAIRS.north] as V3, color: '#6b4527' };
        }),
      ],
      cylinders: [
        ...barStoolOffsets(COUNTER_LEN).map((r) => stoolCyl(r, STOOL_FORWARD)),
        { r: 2, f: -2, radius: TABLE_R, height: TABLE_H, color: TABLE_COLOR },
        stoolCyl(0.6, -2),
        stoolCyl(3.4, -2),
        { r: -HALF_W + 3.5, f: 3, radius: CARD_TABLE_R, height: CARD_TABLE_H, color: '#14532d' },
        ...Array.from({ length: 4 }, (_, i) => {
          const a = (Math.PI / 2) * i + Math.PI / 4;
          return stoolCyl(-HALF_W + 3.5 + Math.cos(a) * 1.6, 3 + Math.sin(a) * 1.6);
        }),
      ],
      // Fixtures sit in the block frame, whose +x is the site's left.
      lamps: [
        ...ceilingFixtures.map((f) => ({ pos: [-f.x, roofY - 0.2, f.z] as V3, color: CEILING_LIGHT_COLOR, intensity: 0.32, range: 12, radius: 0.3 })),
        ...wallSconces.map((sc) => ({ pos: [-sc.x, roofY - WALL_H * 0.35, sc.z] as V3, color: SCONCE_LIGHT_COLOR, intensity: 0.2, range: 7, radius: 0.2 })),
      ],
    };
  }, [ceilingFixtures, wallSconces]);


  useEffect(() => {
    const engine = getBuilderBlockEngine();
    for (const { seg, blockId } of blocks) {
      engine.placeBlock({
        id: blockId,
        kind: 'bar-wall',
        anchorPeerId,
        rightOffset: rightOffset + seg.rightOffset,
        forwardOffset: forwardOffset + seg.forwardOffset,
        upOffset: WALL_H / 2,
        mass: 40,
        basin: SEG_BASIN,
        // Solid for the ground floor only: the lounge above has its own walls.
        // The front wall beside the stairs is solid through `loungeDeck`.
        meta: { axis: seg.axis, length: seg.length, solidTop: 2, ...(seg.id.startsWith('wall-s-r') ? { solidRadius: 0 } : null) },
      });
    }
    engine.placeBlock({
      id: roofBlockId,
      kind: 'bar-roof',
      anchorPeerId,
      rightOffset,
      forwardOffset,
      upOffset: WALL_H + 0.15,
      mass: 120,
      basin: 0.6,
      meta: { width: HALF_W * 2, depth: HALF_D * 2 },
    });
    for (const f of furniture) {
      engine.placeBlock({
        id: f.blockId,
        kind: f.kind,
        anchorPeerId,
        rightOffset: rightOffset + f.rightOffset,
        forwardOffset: forwardOffset + f.forwardOffset,
        upOffset: f.upOffset,
        mass: f.mass,
        basin: f.basin,
        meta: f.meta,
      });
    }
    for (const c of counterColliders) {
      engine.placeBlock({
        id: c.blockId,
        kind: 'bar-counter-solid',
        anchorPeerId,
        rightOffset: rightOffset + c.rightOffset,
        forwardOffset: forwardOffset + COUNTER_FORWARD,
        upOffset: COUNTER_H / 2,
        mass: 30,
        basin: 0, // collision only; the counter segments own the field basin
        meta: { solidRadius: COUNTER_COLLIDER_R, solidTop: 2 },
      });
    }
    engine.placeBlock({
      id: signBlockId,
      kind: 'bar-sign',
      anchorPeerId,
      rightOffset,
      forwardOffset: forwardOffset + HALF_D - WALL_T / 2 - 0.05,
      upOffset: 2.4,
      mass: 4,
      basin: 0.2,
      meta: { width: SIGN_W, height: SIGN_H, text: 'The Green Cat & Red Dragon' },
    });
    engine.placeBlock({
      id: outSignBlockId,
      kind: 'bar-sign',
      anchorPeerId,
      rightOffset: rightOffset + DOOR_HALF + 0.4 + OUT_SIGN_W / 2,
      forwardOffset: forwardOffset - HALF_D - WALL_T / 2 - 0.03,
      upOffset: 2.3,
      mass: 4,
      basin: 0,
      meta: { width: OUT_SIGN_W, text: 'The Green Cat & Red Dragon' },
    });
    engine.placeBlock({
      id: donorBlockId,
      kind: 'bar-donors',
      anchorPeerId,
      rightOffset: rightOffset + DONOR_RIGHT,
      forwardOffset: forwardOffset + HALF_D - WALL_T / 2 - 0.08,
      upOffset: 2.0,
      mass: 4,
      basin: 0,
      meta: { width: DONOR_W, height: DONOR_H },
    });
    engine.placeBlock({
      id: clockBlockId,
      kind: 'bar-clock',
      anchorPeerId,
      rightOffset: rightOffset + CLOCK_RIGHT,
      forwardOffset: forwardOffset + HALF_D - WALL_T / 2 - 0.08,
      upOffset: 2.0,
      mass: 4,
      basin: 0,
      meta: { width: CLOCK_W },
    });
    engine.placeBlock({
      id: starsBlockId,
      kind: 'bar-stars',
      anchorPeerId,
      rightOffset: rightOffset + STAR_CHART_RIGHT,
      forwardOffset: forwardOffset + STAR_CHART_FORWARD,
      upOffset: 2.0,
      mass: 4,
      basin: 0,
      meta: { width: STAR_GRID_HALF * 2, height: STARS_H * 2 + STARS_GAP },
    });
    engine.placeBlock({
      id: bountyBlockId,
      kind: 'bar-bounties',
      anchorPeerId,
      rightOffset: rightOffset + BOUNTY_RIGHT,
      forwardOffset: forwardOffset - HALF_D + WALL_T / 2 + 0.08,
      upOffset: 2.0,
      mass: 4,
      basin: 0,
      meta: { width: BOUNTY_W, height: BOUNTY_H },
    });
    engine.placeBlock({
      id: quizBlockId,
      kind: 'bar-quiz',
      anchorPeerId,
      rightOffset: rightOffset + BAR_QUIZ_RIGHT,
      forwardOffset: forwardOffset + COUNTER_FORWARD - BAR_QUIZ_BACK,
      upOffset: COUNTER_H + 0.06,
      mass: 1,
      basin: 0,
      meta: { solidRadius: 0 }, // the counter under it is solid
    });
    engine.placeBlock({
      id: screenBlockId,
      kind: 'pub-screen',
      anchorPeerId,
      rightOffset: rightOffset + SCREEN_RIGHT,
      forwardOffset: forwardOffset + SCREEN_F,
      upOffset: SCREEN_UP,
      mass: 8,
      basin: 0,
      meta: { width: SCREEN_W, height: SCREEN_H },
    });
    for (const seat of loungeSeats) {
      engine.placeBlock({
        id: seat.blockId,
        kind: 'pub-sofa',
        anchorPeerId,
        rightOffset: rightOffset + seat.r,
        forwardOffset: forwardOffset + seat.f,
        upOffset: LOUNGE_FLOOR + SEAT_H / 2,
        mass: 6,
        basin: 0,
        meta: {},
      });
    }
    for (const { spot, blockId } of arcadeSpots) {
      engine.placeBlock({
        id: blockId,
        kind: 'pub-arcade',
        anchorPeerId,
        rightOffset: rightOffset + spot.r,
        forwardOffset: forwardOffset + spot.f,
        upOffset: LOUNGE_FLOOR + 1,
        mass: 6,
        basin: 0,
        meta: { solidRadius: 0 }, // solid through `loungeDeck`
      });
    }
    for (const { spot, blockId } of snackStands) {
      engine.placeBlock({
        id: blockId,
        kind: 'pub-snacks',
        anchorPeerId,
        rightOffset: rightOffset + spot.r,
        forwardOffset: forwardOffset + spot.f,
        upOffset: LOUNGE_FLOOR + 1,
        mass: 6,
        basin: 0,
        meta: { solidRadius: 0 }, // solid through `loungeDeck`
      });
    }
    for (const m of mirrors) {
      engine.placeBlock({
        id: m.blockId,
        kind: 'bar-mirror',
        anchorPeerId,
        rightOffset: rightOffset + m.site[0],
        forwardOffset: forwardOffset + m.site[2],
        upOffset: m.site[1],
        mass: 8,
        basin: 0,
        meta: {},
      });
    }
    return () => {
      for (const { blockId } of blocks) engine.removeBlock(blockId, 'bar-wall');
      engine.removeBlock(roofBlockId, 'bar-roof');
      for (const f of furniture) engine.removeBlock(f.blockId, f.kind);
      for (const c of counterColliders) engine.removeBlock(c.blockId, 'bar-counter-solid');
      engine.removeBlock(signBlockId, 'bar-sign');
      engine.removeBlock(outSignBlockId, 'bar-sign');
      engine.removeBlock(donorBlockId, 'bar-donors');
      engine.removeBlock(clockBlockId, 'bar-clock');
      engine.removeBlock(starsBlockId, 'bar-stars');
      engine.removeBlock(bountyBlockId, 'bar-bounties');
      engine.removeBlock(quizBlockId, 'bar-quiz');
      engine.removeBlock(screenBlockId, 'pub-screen');
      for (const seat of loungeSeats) engine.removeBlock(seat.blockId, 'pub-sofa');
      for (const { blockId } of arcadeSpots) engine.removeBlock(blockId, 'pub-arcade');
      for (const { blockId } of snackStands) engine.removeBlock(blockId, 'pub-snacks');
      for (const m of mirrors) engine.removeBlock(m.blockId, 'bar-mirror');
    };
  }, [blocks, anchorPeerId, rightOffset, forwardOffset, roofBlockId, furniture, counterColliders, signBlockId, outSignBlockId, donorBlockId, clockBlockId, starsBlockId, bountyBlockId, quizBlockId, screenBlockId, loungeSeats, arcadeSpots, snackStands, mirrors]);

  return (
    <StillYard>
      {blocks.map(({ seg, bodyId }) => (
        <BuilderBlockView key={bodyId} bodyId={bodyId}>
          {() => {
            const dimX = seg.axis === 'x' ? seg.length : WALL_T;
            const dimZ = seg.axis === 'z' ? seg.length : WALL_T;
            return (
              <Still>
              <mesh position={[0, 0, 0]} castShadow receiveShadow>
                <boxGeometry args={[dimX, WALL_H, dimZ]} />
                {/* DoubleSide: the follow camera can dip inside the wall
                    volume; with FrontSide the faces are culled from within
                    and you see straight through the bar. */}
                <meshStandardMaterial color={STONE} roughness={0.85} side={THREE.DoubleSide} />
              </mesh>
              </Still>
            );
          }}
        </BuilderBlockView>
      ))}
      <BuilderBlockView bodyId={roofBodyId}>
        {() => (
          <group>
            <IndoorsProbe />
            <LoungePresenceProbe />
            {/* Flat roof slab, which is the lounge's floor, open over the stairs. */}
            <Still>
            {ROOF_SLABS.map((slab) => (
              <mesh key={slab.join()} position={[-(slab[0] + slab[1]) / 2, 0, (slab[2] + slab[3]) / 2]} castShadow receiveShadow>
                <boxGeometry args={[slab[1] - slab[0], 0.3, slab[3] - slab[2]]} />
                <meshStandardMaterial color={ROOF_COLOR} roughness={0.7} side={THREE.DoubleSide} />
              </mesh>
            ))}
            </Still>
            <group position={[0, -(WALL_H + 0.15), 0]}>
              <PubLounge />
              <PubArcade />
              <SnackStands />
              {/* Drawn in the wall's own frame, not its block's, whose up leans
                  with the planet and would sink the top into the wall. */}
              <group position={[-SCREEN_RIGHT, SCREEN_UP, SCREEN_F]} rotation={[0, SCREEN_YAW, 0]}>
                <PubScreen />
              </group>
            </group>
            {/* Doorway lintel — visual cap above the open south doorway. */}
            <Still>
            <mesh
              position={[0, -0.45, -HALF_D]}
              castShadow
            >
              <boxGeometry args={[DOOR_HALF * 2 + 0.2, 0.6, WALL_T]} />
              <meshStandardMaterial color={WOOD} roughness={0.8} side={THREE.DoubleSide} />
            </mesh>
            </Still>

            {/* Ceiling lights — disc fixtures hanging just below the roof slab. */}
            <Still of={lightsOn}>
            {ceilingFixtures.map((f, i) => (
              <group key={`ceil-${i}`} position={[f.x, -0.2, f.z]}>
                <mesh castShadow>
                  <cylinderGeometry args={[0.32, 0.32, 0.08, 18]} />
                  <meshStandardMaterial
                    color={lightsOn ? CEILING_LIGHT_COLOR : FIXTURE_OFF_COLOR}
                    emissive={lightsOn ? CEILING_LIGHT_COLOR : '#000'}
                    emissiveIntensity={lightsOn ? 1.6 : 0}
                    roughness={0.4}
                  />
                </mesh>
                {lightsOn && (
                  <Lamp
                    position={[0, -0.1, 0]}
                    color={CEILING_LIGHT_COLOR}
                    intensity={CEILING_LIGHT}
                    distance={14}
                    decay={1.6}
                  />
                )}
              </group>
            ))}

            {/* Wall sconces — small emissive boxes mounted high on each wall. They glow; the
                ceiling lamps give the light, since the scene lights few lamps at once. */}
            {wallSconces.map((s, i) => {
              // Position sconce ~0.8m below ceiling.
              const y = -WALL_H * 0.35;
              return (
                <group key={`sc-${i}`} position={[s.x, y, s.z]}>
                  <mesh castShadow>
                    <boxGeometry args={[0.35, 0.35, 0.18]} />
                    <meshStandardMaterial
                      color={lightsOn ? SCONCE_LIGHT_COLOR : FIXTURE_OFF_COLOR}
                      emissive={lightsOn ? SCONCE_LIGHT_COLOR : '#000'}
                      emissiveIntensity={lightsOn ? 1.3 : 0}
                      roughness={0.5}
                    />
                  </mesh>
                </group>
              );
            })}
            </Still>

            {/* Bar Lights switch on the inside of the south wall, beside the doorway, and your own time under the clock. */}
            <WallButtons />

          </group>
        )}
      </BuilderBlockView>
      {furniture.map((f) => (
        <BuilderBlockView key={f.bodyId} bodyId={f.bodyId}>
          {() => <BarFurnitureMesh item={f} />}
        </BuilderBlockView>
      ))}
      <BuilderBlockView bodyId={signBodyId}>
        {() => (
          <group rotation={[0, Math.PI, 0]}>
            {/* The Green Cat & Red Dragon, facing south into the room over the counter */}
            <BarSignArt width={SIGN_W} glow={0.3} />
            {signOn && (
              <Lamp
                position={[0, 0, 0.6]}
                color={SIGN_TEXT}
                intensity={1.5}
                distance={5}
                decay={2}
              />
            )}
          </group>
        )}
      </BuilderBlockView>
      <BuilderBlockView bodyId={outSignBodyId}>
        {() => (
          // Outside face of the south wall, facing out toward the approach.
          <group rotation={[0, Math.PI, 0]}>
            <BarSignArt width={OUT_SIGN_W} glow={0.35} />
          </group>
        )}
      </BuilderBlockView>
      <BuilderBlockView bodyId={donorBodyId}>
        {() => (
          // Inside face of the back wall, turned to face south toward the door.
          <group rotation={[0, DONOR_BOARD_YAW, 0]}>
            <DonorLeaderboardBoard width={DONOR_W} height={DONOR_H} />
          </group>
        )}
      </BuilderBlockView>
      <BuilderBlockView bodyId={clockBodyId}>
        {() => (
          <group rotation={[0, DONOR_BOARD_YAW, 0]}>
            <WorldClockFace width={CLOCK_W} look="tavern" />
          </group>
        )}
      </BuilderBlockView>
      <BuilderBlockView bodyId={bountyBodyId}>
        {() => (
          <group rotation={[0, BOUNTY_BOARD_YAW, 0]}>
            <BountyWallBoard width={BOUNTY_W} height={BOUNTY_H} />
          </group>
        )}
      </BuilderBlockView>
      <BuilderBlockView bodyId={quizBodyId}>
        {() => <QuizOnTheBar />}
      </BuilderBlockView>
      {mirrors.map((m) => (
        <BuilderBlockView key={m.bodyId} bodyId={m.bodyId}>
          {() => <BarMirror room={mirrorRoom} site={m.site} lightsOn={lightsOn} />}
        </BuilderBlockView>
      ))}
      <BuilderBlockView bodyId={starsBodyId}>
        {() => (
          <group rotation={[0, STAR_CHART_YAW, 0]}>
            {STAR_CHART_SLOTS.map((slot) => (
              <group key={slot.id} position={[slot.x, slot.y, 0]}>
                <StarChartBoard chartId={slot.id} width={STARS_W} height={STARS_H} />
              </group>
            ))}
          </group>
        )}
      </BuilderBlockView>
    </StillYard>
  );
});

/** Bar-local x of the light switch: clear of the doorway (the button is
 *  about a metre wide on the wall), on the same side as before. */
const SWITCH_X = DOOR_HALF + 1.3;

/** Metres up the wall: just under the clock's plate. */
const LOCAL_TIME_UP = 0.5;

/**
 * The Bar Lights switch and the local time button: DOM buttons pinned to the
 * walls with drei <Html>, so a click is a real DOM click (never a raycast).
 * <Html> draws over the canvas and is never hidden by a wall, so they are
 * only mounted while the camera is inside the bar; from outside you would
 * otherwise see them through the wall.
 * Lives in the roof block's local frame (x = right, y = up, z = forward).
 */
function WallButtons() {
  const ref = useRef<THREE.Group>(null);
  const local = useMemo(() => new THREE.Vector3(), []);
  const [inside, setInside] = useState(false);
  useFrame(({ camera }) => {
    if (!ref.current) return;
    local.copy(camera.position);
    ref.current.worldToLocal(local);
    const next = Math.abs(local.x) < HALF_W - WALL_T / 2
      && local.z > -HALF_D + WALL_T / 2
      && local.z < HALF_D
      && local.y < 0;
    if (next !== inside) setInside(next);
  });
  return (
    <group ref={ref}>
      {inside && (
        <>
        <Html
          position={[SWITCH_X, 1.3 - (WALL_H + 0.15), -HALF_D + WALL_T / 2 + 0.01]}
          center
          distanceFactor={8}
          zIndexRange={[50, 0]}
          style={{ pointerEvents: 'auto' }}
        >
          <BarLightSwitchButton variant="wall" />
        </Html>
        {/* +x is the site's left in this frame. */}
        <Html
          position={[-CLOCK_RIGHT, LOCAL_TIME_UP - (WALL_H + 0.15), HALF_D - WALL_T / 2 - 0.08]}
          center
          distanceFactor={8}
          zIndexRange={[50, 0]}
          style={{ pointerEvents: 'auto' }}
        >
          <LocalTimeButton />
        </Html>
        </>
      )}
    </group>
  );
}

// Silence unused-import warning when tree-shaking removes THREE.
void THREE;

/**
 * Tells the star hunt whether the camera is under the bar's roof (you can't
 * find stars through it). Lives in the roof block's local frame: origin at
 * the roof's centre, x = right, z = forward, y = up.
 */
function IndoorsProbe() {
  const ref = useRef<THREE.Group>(null);
  const local = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    if (!ref.current) return;
    local.copy(camera.position);
    ref.current.worldToLocal(local);
    const inBar = Math.abs(local.x) < HALF_W + WALL_T && Math.abs(local.z) < HALF_D + WALL_T;
    // The lounge and the arcade cover the whole bar, one storey up.
    setIndoors(inBar && local.y < LOUNGE_WALL_H + 0.15);
  });
  useEffect(() => () => setIndoors(false), []);
  return <group ref={ref} />;
}
