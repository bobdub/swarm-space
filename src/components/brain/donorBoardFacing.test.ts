import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { blockWorldBasis } from '@/lib/brain/blockFrame';
import { COUNTER_LEN, DARTS_BOARD_ROLL, MENU_W } from './BarFurniture';
import { BOUNTY_BOARD_YAW, BOUNTY_RIGHT, BOUNTY_W } from '@/lib/pub/bountyWall';
import { BAR_QUIZ_RIGHT, BAR_QUIZ_TABLE, BAR_QUIZ_TAG } from '@/lib/pub/quiz/barQuiz';
import { barStoolOffsets } from '@/lib/pub/barStools';
import { findNearbyAnchor, registerPubAnchor } from '@/lib/world/pubAnchors';
import { CLOCK_RIGHT, DONOR_BOARD_YAW, DONOR_RIGHT, STAR_CHART_FORWARD, STAR_CHART_RIGHT, STAR_CHART_YAW, STAR_GRID_HALF } from './SurfaceBar';

// Wall-hung bar pieces must face the bar's centre. The render frame's local
// +X is the site frame's left, so a piece placed at +rightOffset sits on
// local −X; getting that backwards turns the face into the stone.
let n = 0;
/** How squarely a piece at `at` faces the point `target` (both [right, forward] offsets). */
function facing(at: [number, number], target: [number, number], localFace: THREE.Vector3): number {
  const engine = getBuilderBlockEngine();
  const tag = `facing-${n++}`;
  const look = engine.placeBlock({ id: `${tag}-target`, kind: 'facing-test', anchorPeerId: 'facing-peer', rightOffset: target[0], forwardOffset: target[1], upOffset: 2 });
  const piece = engine.placeBlock({ id: `${tag}-piece`, kind: 'facing-test', anchorPeerId: 'facing-peer', rightOffset: at[0], forwardOffset: at[1], upOffset: 2 });
  const { worldPos, m } = blockWorldBasis(piece);
  const c = blockWorldBasis(look).worldPos;
  const face = localFace.clone().applyMatrix4(new THREE.Matrix4().extractRotation(m));
  const toTarget = new THREE.Vector3(c[0] - worldPos[0], c[1] - worldPos[1], c[2] - worldPos[2]).normalize();
  return face.dot(toTarget);
}

describe('bar wall pieces face the room', () => {
  it('donor leaderboard on the back wall faces out into the room', () => {
    const face = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, DONOR_BOARD_YAW, 0));
    // Straight out from the back wall (north, +forward) toward the front.
    expect(facing([DONOR_RIGHT, 9.6], [DONOR_RIGHT, 0], face)).toBeGreaterThan(0.95);
    // And it is in view from the doorway in the middle of the front wall.
    expect(facing([DONOR_RIGHT, 9.6], [0, -9.6], face)).toBeGreaterThan(0.7);
  });

  it('clock and calendar on the back wall face the room and the door', () => {
    const face = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, DONOR_BOARD_YAW, 0));
    expect(facing([CLOCK_RIGHT, 9.6], [CLOCK_RIGHT, 0], face)).toBeGreaterThan(0.95);
    expect(facing([CLOCK_RIGHT, 9.6], [0, -9.6], face)).toBeGreaterThan(0.7);
  });

  it('bounty board on the front wall faces the counter, clear of the switch and the sconce', () => {
    const face = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, BOUNTY_BOARD_YAW, 0));
    expect(facing([BOUNTY_RIGHT, -9.6], [BOUNTY_RIGHT, 0], face)).toBeGreaterThan(0.95);
    // The switch is about a metre wide at −2.7, the sconce 0.35 m at −7.2.
    expect(BOUNTY_RIGHT + BOUNTY_W / 2).toBeLessThan(-3.2);
    expect(BOUNTY_RIGHT - BOUNTY_W / 2).toBeGreaterThan(-7);
  });

  it('dartboard on the west wall shows its rings, not its backing', () => {
    const face = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(0, 0, DARTS_BOARD_ROLL));
    expect(facing([-4.8, 0], [0, 0], face)).toBeGreaterThan(0.95);
  });

  it('star charts beside the dartboard face into the room', () => {
    const face = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, STAR_CHART_YAW, 0));
    expect(facing([STAR_CHART_RIGHT, STAR_CHART_FORWARD], [0, STAR_CHART_FORWARD], face)).toBeGreaterThan(0.95);
    // Readable from the middle of the room too.
    expect(facing([STAR_CHART_RIGHT, STAR_CHART_FORWARD], [0, 0], face)).toBeGreaterThan(0.7);
  });

  it('star charts hang to the left of the dartboard as you face it, clear of it and the sconce', () => {
    // Facing the west wall from inside, your left is toward the front (−forward).
    const dartsForward = -3;
    const dartsR = 0.34;
    const halfW = STAR_GRID_HALF;
    expect(STAR_CHART_FORWARD + halfW).toBeLessThan(dartsForward - dartsR - 0.3);
    // West wall sconce at forward −5 (2.75 m up) and the front wall at −9.75.
    expect(STAR_CHART_FORWARD + halfW).toBeLessThan(-5.2);
    expect(STAR_CHART_FORWARD - halfW).toBeGreaterThan(-9.75 + 0.5);
  });

  it('the quiz on the counter faces the room, between two stools, clear of the drinks menu', () => {
    const face = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, Math.PI, 0));
    expect(facing([BAR_QUIZ_RIGHT, 7.4], [BAR_QUIZ_RIGHT, 0], face)).toBeGreaterThan(0.95);
    expect(BAR_QUIZ_RIGHT - 0.75).toBeGreaterThan(MENU_W / 2);
    expect(Math.min(...barStoolOffsets(COUNTER_LEN).map((r) => Math.abs(r - BAR_QUIZ_RIGHT)))).toBeGreaterThan(0.5);
  });

  it('the quiz never takes the place of a stool: it answers only when asked for by name', () => {
    const block = getBuilderBlockEngine().placeBlock({ id: 'quiz-near', kind: 'facing-test', anchorPeerId: 'facing-peer', rightOffset: 0, forwardOffset: 0, upOffset: 1 });
    const off = registerPubAnchor({ key: 'quiz-near', tag: BAR_QUIZ_TAG, bodyId: block.bodyId, tableId: BAR_QUIZ_TABLE });
    const here = blockWorldBasis(block).worldPos;
    expect(findNearbyAnchor(here)).toBeNull();
    expect(findNearbyAnchor(here, BAR_QUIZ_TABLE)?.interaction.label).toBe('Pick up the quiz');
    off();
  });
});
