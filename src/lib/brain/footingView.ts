/**
 * footingView — which way is up for the camera when you stand on something
 * other than the Earth (`footing.ts`), and the change from one to the other.
 *
 * Aboard a ship the view is measured from her bow. On the Moon, which has no
 * front, the direction it is measured from is carried along as you walk, so no
 * spot on it makes the view spin. Stepping from one kind of ground to another
 * keeps your eyes on what they were on and tips the horizon over gently.
 */
import * as THREE from 'three';
import type { EarthPose, Vec3 } from './earth';
import { quatRotate } from './earth';
import { dirFromFrame, dirToFrame, earthLocalPointToWorld, fromFrame, toFrame, worldToEarthLocal, type Footing } from './footing';

/** How long the horizon takes to settle (s, to about a third). */
const SETTLE_S = 0.35;
/** The eye is kept this far (m) over the ground. */
const EYE_CLEAR_M = 0.5;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function flat(v: Vec3, up: Vec3): Vec3 | null {
  const d = dot(v, up);
  const t: Vec3 = [v[0] - up[0] * d, v[1] - up[1] * d, v[2] - up[2] * d];
  const l = Math.hypot(...t);
  return l < 1e-4 ? null : [t[0] / l, t[1] / l, t[2] / l];
}

export class FootingView {
  private on: string | null = null;
  private changed = false;
  /** Frame direction the view is measured from, carried along. */
  private ahead: Vec3 = [1, 0, 0];
  private last: THREE.Quaternion | null = null;
  private tilt = new THREE.Quaternion();
  private at = 0;
  private catching = false;

  /** World "up" and the level way the view is measured from; null on the Earth. */
  look(f: Footing | null, eye: Vec3, pose: EarthPose): { up: Vec3; forward: Vec3 } | null {
    const id = f?.id ?? null;
    if (id !== this.on) {
      this.on = id;
      this.changed = this.last !== null;
      if (f && this.last) {
        const gaze = new THREE.Vector3(0, 0, -1).applyQuaternion(this.last);
        this.ahead = dirToFrame(f.drawn(pose), quatRotate(pose.invSpinQuat, [gaze.x, gaze.y, gaze.z]));
      }
    }
    if (!f) return null;
    const frame = f.drawn(pose);
    const up = f.up(toFrame(frame, worldToEarthLocal(eye, pose)));
    const ahead = f.ahead ?? flat(this.ahead, up) ?? flat([up[1], up[2], up[0]], up)!;
    this.ahead = ahead;
    const world = (v: Vec3) => quatRotate(pose.spinQuat, dirFromFrame(frame, v));
    return { up: world(up), forward: world(ahead) };
  }

  /** The yaw that keeps you looking where you were, once, when the ground under you has changed. */
  settle(up: Vec3, forward: Vec3, right: Vec3): number | null {
    if (!this.changed || !this.last) return null;
    this.changed = false;
    this.catching = true;
    const v = new THREE.Vector3(0, 0, -1).applyQuaternion(this.last);
    let gaze: Vec3 = [v.x, v.y, v.z];
    if (Math.abs(dot(gaze, up)) > 0.98) {
      // Looking straight up or down by the new ground: go by the top of the view.
      const t = new THREE.Vector3(0, dot(gaze, up) > 0 ? -1 : 1, 0).applyQuaternion(this.last);
      gaze = [t.x, t.y, t.z];
    }
    // The view looks along cos(yaw)·forward − sin(yaw)·right.
    return Math.atan2(-dot(gaze, right), dot(gaze, forward));
  }

  /** Tip the last of the old horizon over into the new one. */
  ease(q: THREE.Quaternion, now = performance.now()): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.at) / 1000));
    this.at = now;
    if (this.catching && this.last) {
      this.catching = false;
      this.tilt.copy(this.last).multiply(q.clone().invert());
    }
    if (Math.abs(this.tilt.w) < 0.9999995) {
      this.tilt.slerp(new THREE.Quaternion(), 1 - Math.exp(-dt / SETTLE_S));
      q.premultiply(this.tilt);
    }
    this.last = (this.last ?? new THREE.Quaternion()).copy(q);
  }

  /** How far (0..1) the boom may swing out before a wall. */
  reach(f: Footing, eye: Vec3, boom: Vec3, pose: EarthPose): number {
    if (!f.reach) return 1;
    const frame = f.drawn(pose);
    const at = (p: Vec3) => toFrame(frame, worldToEarthLocal(p, pose));
    return f.reach(at(eye), at([eye[0] + boom[0], eye[1] + boom[1], eye[2] + boom[2]]));
  }

  /** Is the body in a room too small for a camera `boom` behind it? */
  closeUp(f: Footing, eye: Vec3, boom: Vec3, held: boolean, pose: EarthPose): boolean {
    if (!f.closeUp) return false;
    const frame = f.drawn(pose);
    const at = (p: Vec3) => toFrame(frame, worldToEarthLocal(p, pose));
    return f.closeUp(at(eye), at([eye[0] + boom[0], eye[1] + boom[1], eye[2] + boom[2]]), held);
  }

  /** The eye, lifted clear of the ground when a slope behind you would swallow it. */
  clearOf(f: Footing, eye: Vec3, pose: EarthPose): Vec3 {
    const frame = f.drawn(pose);
    const c = toFrame(frame, worldToEarthLocal(eye, pose));
    const short = EYE_CLEAR_M - f.clearance(c);
    if (!(short > 0)) return eye;
    const up = f.up(c);
    return earthLocalPointToWorld(fromFrame(frame, [c[0] + up[0] * short, c[1] + up[1] * short, c[2] + up[2] * short]), pose);
  }
}
