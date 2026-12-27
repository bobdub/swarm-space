/**
 * villagerGeometry — one skinned, vertex-coloured mesh for a whole villager,
 * built from its body plan: face, hair, clothes, hands with fingers and feet
 * with toes. One mesh is one draw call, where the six plain slots are six.
 *
 * It is modelled at rest, standing with the arms at its sides, so Base mode
 * draws it as it is and Game mode bends it at the joints `pose.ts` numbers.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BodyPlan, LimbPlan } from '@/lib/brain/npc/rig/bodyPlan';
import { BALL } from '@/lib/brain/npc/rig/gait';
import { HEAD, HIPS, LIDS, TRUNK, jointCount, limbJoint } from '@/lib/brain/npc/rig/pose';

/** Shares of a vertex between two joints, by its place in the rest body. */
type Weigh = (v: THREE.Vector3) => readonly [a: number, b: number, shareOfB: number];

const smooth = (a: number, b: number, v: number) => {
  const u = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

class Sculpt {
  private parts: THREE.BufferGeometry[] = [];
  private v = new THREE.Vector3();

  add(g: THREE.BufferGeometry, color: string, weigh: number | Weigh): this {
    g.deleteAttribute('uv');
    const pos = g.getAttribute('position');
    const n = pos.count;
    const c = new THREE.Color(color);
    const colors = new Float32Array(n * 3);
    const joints = new Uint16Array(n * 4);
    const shares = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      colors.set([c.r, c.g, c.b], i * 3);
      const [a, b, t] = typeof weigh === 'number' ? [weigh, weigh, 0] as const : weigh(this.v.fromBufferAttribute(pos, i));
      joints.set([a, b, 0, 0], i * 4);
      shares.set([1 - t, t, 0, 0], i * 4);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(shares, 4));
    this.parts.push(g);
    return this;
  }

  finish(): THREE.BufferGeometry {
    const out = mergeGeometries(this.parts);
    this.parts.forEach((g) => g.dispose());
    return out;
  }
}

/** A ball stretched to `rx, ry, rz` at `x, y, z`. */
function ball(x: number, y: number, z: number, rx: number, ry = rx, rz = rx, w = 10, h = 8): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz).translate(x, y, z);
}

/** A turned shape round the y axis through `[radius, y]`, flattened front to back. */
function turned(profile: ReadonlyArray<readonly [number, number]>, deep: number, around = 14): THREE.BufferGeometry {
  // Lathes face outward when their profile climbs.
  const points = [...profile].sort((a, b) => a[1] - b[1]).map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(points, around).scale(1, 1, deep);
}

/** A limb from its root down through `[distance, radius]`, closed at both ends. */
function tube(l: LimbPlan, stops: ReadonlyArray<readonly [number, number]>): THREE.BufferGeometry {
  const points = stops.map(([d, r]) => new THREE.Vector2(r, -d)).reverse();
  return new THREE.LatheGeometry(points, 9).translate(l.root[0], l.root[1], l.root[2]);
}

/** A round head that narrows to a jaw, with the chin a little forward. */
function skull(R: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 22, 18);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const low = smooth(0.05, -1, pos.getY(i));
    pos.setXYZ(i, pos.getX(i) * 0.92 * (1 - 0.2 * low) * R, pos.getY(i) * R, (pos.getZ(i) * 0.94 + 0.12 * low) * R);
  }
  g.computeVertexNormals();
  return g;
}

function head(s: Sculpt, plan: BodyPlan): void {
  const { headR: R, headY: Y, palette, face } = plan;
  const { skin, hair } = palette;
  s.add(skull(R).translate(0, Y, 0), skin, HEAD);
  s.add(ball(0, Y - R * 0.12, R * 0.93, face.nose * 0.75, face.nose * 1.15, face.nose, 8, 6), skin, HEAD);

  const e = face.eye;
  const eyeY = Y + R * 0.08;
  const eyeZ = R * 0.83;
  for (const side of [1, -1]) {
    const x = side * R * 0.36;
    s.add(ball(x, eyeY, eyeZ - e * 0.25, e, e, e * 0.8, 10, 8), '#f7f5f0', HEAD);
    s.add(ball(x, eyeY, eyeZ + e * 0.42, e * 0.55, e * 0.55, e * 0.2, 10, 6), palette.iris, HEAD);
    s.add(ball(x, eyeY, eyeZ + e * 0.56, e * 0.29, e * 0.29, e * 0.12, 8, 6), '#0d0b0a', HEAD);
    // Eyelid: a cap that rests up and back over the eye and rolls down in front of it.
    s.add(new THREE.SphereGeometry(e * 1.13, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)
      .rotateX(-0.85).translate(x, eyeY, eyeZ - e * 0.3), skin, LIDS);
    s.add(new THREE.CapsuleGeometry(R * 0.035, e * 1.5, 2, 6).rotateZ(Math.PI / 2 - side * 0.12)
      .translate(x, eyeY + e * 1.5, eyeZ + e * 0.1), hair, HEAD);
    s.add(ball(side * R * 0.93, Y - R * 0.02, -R * 0.02, face.ear * 0.35, face.ear, face.ear * 0.68, 8, 6), skin, HEAD);
  }
  // A mouth that turns up a little at the ends.
  s.add(new THREE.TorusGeometry(face.mouth, R * 0.032, 5, 9, 1.25).rotateZ(-Math.PI / 2 - 0.625).rotateX(-0.12)
    .translate(0, Y - R * 0.45 + face.mouth * 0.92, R * 0.9), '#8f3f3a', HEAD);
  if (face.beard) {
    s.add(ball(0, Y - R * 0.78, R * 0.4, R * 0.56, R * 0.36, R * 0.52, 14, 10), hair, HEAD);
  }
  hairdo(s, plan);
}

function hairdo(s: Sculpt, plan: BodyPlan): void {
  const { headR: R, headY: Y, hair: style, palette: { hair } } = plan;
  if (style === 'bald') {
    s.add(new THREE.TorusGeometry(R * 0.84, R * 0.15, 6, 14, Math.PI * 1.15).rotateX(Math.PI / 2).rotateY(-Math.PI * 0.075)
      .translate(0, Y + R * 0.05, -R * 0.04), hair, HEAD);
    return;
  }
  // A cap over the crown, tipped back off the brow.
  s.add(new THREE.SphereGeometry(R * 1.06, 16, 9, 0, Math.PI * 2, 0, Math.PI * 0.53).rotateX(-0.56).translate(0, Y + R * 0.04, -R * 0.05), hair, HEAD);
  if (style === 'curly') {
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4;
      const up = 0.98 - (i / 16) * 0.95;
      const out = Math.sqrt(Math.max(0, 1 - up * up));
      const z = Math.cos(a) * out;
      if (z > 0.5 && up < 0.7) continue;
      s.add(ball(Math.sin(a) * out * R, Y + R * (0.08 + up), z * R - R * 0.08, R * 0.3, R * 0.3, R * 0.3, 7, 5), hair, HEAD);
    }
  } else if (style === 'bun') {
    s.add(ball(0, Y + R * 0.78, -R * 0.78, R * 0.42, R * 0.4, R * 0.4), hair, HEAD);
  } else if (style === 'bob' || style === 'long') {
    const drop = style === 'bob' ? 0.95 : 1.75;
    s.add(ball(0, Y - R * (drop - 0.95) * 0.62, -R * 0.42, R * 1.02, R * drop * 0.88, R * 0.62, 14, 10), hair, HEAD);
    for (const side of [1, -1]) s.add(ball(side * R * 0.88, Y - R * 0.2, -R * 0.06, R * 0.2, R * 0.72, R * 0.36, 8, 7), hair, HEAD);
  }
}

function trunk(s: Sculpt, plan: BodyPlan): void {
  const { hipY, waistY, neckY, girth: g, shoulderHalf, hipHalf, headR, palette, limbs } = plan;
  const shoulderY = limbs.find((l) => l.kind === 'arm')?.root[1] ?? neckY;
  const tall = neckY - hipY;
  const waist: Weigh = (v) => [HIPS, TRUNK, smooth(hipY - tall * 0.05, waistY + tall * 0.18, v.y)];
  const wide = Math.max(g * 1.05, shoulderHalf * 0.98);
  s.add(turned([
    [0, hipY - tall * 0.12], [g * 0.95, hipY - tall * 0.1], [g * 1.06, hipY], [g * 0.94, waistY + tall * 0.1],
    [g * 1.04, waistY + tall * 0.34], [wide, shoulderY - tall * 0.16], [wide * 0.86, shoulderY + tall * 0.02],
    [headR * 0.55, neckY], [0, neckY + tall * 0.01],
  ], 0.74, 16), palette.tunic, waist);
  s.add(new THREE.CylinderGeometry(headR * 0.42, headR * 0.5, headR * 0.7, 10).translate(0, neckY + headR * 0.12, 0), palette.skin, TRUNK);
  // Collar and belt.
  s.add(new THREE.TorusGeometry(headR * 0.56, headR * 0.1, 6, 14).rotateX(Math.PI / 2).translate(0, neckY - tall * 0.012, 0), palette.trim, TRUNK);
  s.add(new THREE.CylinderGeometry(g * 1.07, g * 1.12, tall * 0.075, 18, 1, true).scale(1, 1, 0.82).translate(0, waistY + tall * 0.05, 0), palette.sandal, waist);
  s.add(new THREE.BoxGeometry(tall * 0.1, tall * 0.09, tall * 0.03).translate(0, waistY + tall * 0.05, g * 0.9), palette.trim, waist);

  // The tunic's skirt goes with the thigh on its own side, more so lower down.
  const left = limbs.findIndex((l) => l.kind === 'leg' && l.side === 1);
  const right = limbs.findIndex((l) => l.kind === 'leg' && l.side === -1);
  const hem = hipY - tall * 0.42;
  const skirt = (top: number, low: number, r0: number, r1: number, color: string) => s.add(
    new THREE.CylinderGeometry(r0, r1, top - low, 18, 3, true).scale(1, 1, 0.82).translate(0, (top + low) / 2, 0), color,
    (v) => (left < 0 || right < 0 ? [HIPS, HIPS, 0]
      : [HIPS, limbJoint(v.x >= 0 ? left : right), (v.z >= 0 ? 0.95 : 0.6) * smooth(hipY + tall * 0.04, hipY - tall * 0.24, v.y) * smooth(0, hipHalf * 0.6, Math.abs(v.x))]),
  );
  const flare = g * 1.32;
  skirt(waistY + tall * 0.02, hem, g * 1.02, flare, palette.tunic);
  skirt(hem + tall * 0.05, hem - tall * 0.008, flare * 0.985 + 0.002, flare + 0.003, palette.trim);
}

function leg(s: Sculpt, plan: BodyPlan, l: LimbPlan, i: number): void {
  const { palette } = plan;
  const j = limbJoint(i);
  const [x, hipY, z0] = l.root;
  const t = l.thick;
  const kneeY = hipY - l.upper;
  const ankleY = kneeY - l.lower;
  const knee: Weigh = (v) => [j, j + 1, smooth(kneeY + t * 0.8, kneeY - t * 0.8, v.y)];
  const long = l.upper + l.lower;
  // Trousers to the calf, bare below.
  s.add(tube(l, [
    [-t * 0.7, 0], [-t * 0.4, t * 0.8], [l.upper * 0.3, t * 1.08], [l.upper * 0.8, t * 0.86], [l.upper, t * 0.84],
    [l.upper * 1.2, t * 0.84], [l.upper + l.lower * 0.42, t * 0.88], [l.upper + l.lower * 0.6, t * 0.84], [l.upper + l.lower * 0.6, 0],
  ]), palette.legs, knee);
  s.add(tube(l, [[l.upper + l.lower * 0.5, 0], [l.upper + l.lower * 0.52, t * 0.7], [long * 0.93, t * 0.5], [long, t * 0.5], [long + t * 0.35, 0]]), palette.skin, j + 1);

  const F = l.end;
  const wide = F * 0.23;
  const top = l.ankle;
  const ballZ = z0 + F * BALL;
  s.add(ball(x, ankleY, z0, t * 0.55, t * 0.55, t * 0.6, 8, 6), palette.skin, j + 2);
  s.add(ball(x, top * 0.5, z0 - F * 0.1, wide * 0.8, top * 0.55, F * 0.2, 9, 7), palette.skin, j + 2);
  s.add(ball(x, top * 0.46, z0 + F * 0.24, wide * 0.95, top * 0.5, F * 0.36, 10, 7), palette.skin, j + 2);
  // Sandal: a sole that bends at the ball, and two straps.
  const sole: Weigh = (v) => [j + 2, j + 3, smooth(ballZ - F * 0.05, ballZ + F * 0.05, v.z)];
  s.add(new THREE.CylinderGeometry(1, 1, top * 0.16, 14, 1).scale(wide * 1.12, 1, F * 0.54).translate(x, top * 0.08, z0 + F * 0.27), palette.sandal, sole);
  s.add(new THREE.TorusGeometry(wide * 0.92, F * 0.03, 5, 10, Math.PI).scale(1, (top * 0.98) / (wide * 0.92), 1).translate(x, top * 0.08, z0 + F * 0.34), palette.sandal, j + 2);
  s.add(new THREE.TorusGeometry(t * 0.58, F * 0.03, 5, 10).rotateX(Math.PI / 2).translate(x, ankleY + t * 0.1, z0), palette.sandal, j + 2);
  // Five toes, the big one on the inside.
  for (let k = 0; k < 5; k++) {
    const u = k / 4;
    const r = F * (0.075 - 0.032 * u);
    const tx = x - l.side * wide * (0.74 - 1.5 * u);
    s.add(ball(tx, top * 0.16 + r * 0.8, ballZ + F * (0.2 - 0.12 * u * u), r, r * 0.85, F * (0.11 - 0.03 * u), 7, 5), palette.skin, j + 3);
  }
}

function arm(s: Sculpt, plan: BodyPlan, l: LimbPlan, i: number): void {
  const { palette } = plan;
  const j = limbJoint(i);
  const [x, y, z] = l.root;
  const t = l.thick;
  const elbowY = y - l.upper;
  const wristY = elbowY - l.lower;
  const elbow: Weigh = (v) => [j, j + 1, smooth(elbowY + t * 0.8, elbowY - t * 0.8, v.y)];
  const long = l.upper + l.lower;
  s.add(tube(l, [[-t * 1.05, 0], [-t * 0.75, t * 0.85], [0, t * 1.18], [l.upper * 0.45, t * 1.12], [l.upper * 0.8, t * 1.2], [l.upper * 0.8, 0]]), palette.tunic, j);
  s.add(new THREE.TorusGeometry(t * 1.18, t * 0.13, 5, 18).rotateX(Math.PI / 2).translate(x, y - l.upper * 0.8, z), palette.trim, j);
  s.add(tube(l, [[l.upper * 0.7, 0], [l.upper * 0.72, t * 0.84], [l.upper, t * 0.8], [l.upper * 1.2, t * 0.84], [long * 0.94, t * 0.58], [long, t * 0.6], [long + t * 0.3, 0]]), palette.skin, elbow);

  // The palm turns in to the body; the thumb is at the front.
  const H = l.end;
  const palmY = wristY - H * 0.28;
  s.add(ball(x, palmY, z, H * 0.17, H * 0.36, H * 0.29, 9, 7), palette.skin, j + 2);
  const knuckleY = wristY - H * 0.5;
  for (let k = 0; k < 4; k++) {
    const r = H * (0.082 - 0.008 * Math.abs(k - 1.2));
    const len = H * (0.4 - 0.05 * Math.abs(k - 1.3));
    s.add(new THREE.CapsuleGeometry(r, len, 2, 6).translate(x, knuckleY - len / 2, z + H * (0.2 - 0.135 * k)), palette.skin, j + 3);
  }
  s.add(new THREE.CapsuleGeometry(H * 0.088, H * 0.26, 2, 6).rotateX(-0.75).translate(x - l.side * H * 0.04, palmY - H * 0.08, z + H * 0.34), palette.skin, j + 2);
}

/** Where every joint of the rest body is, in the order `pose.ts` numbers them, and the joint it hangs from. */
export function restJoints(plan: BodyPlan): Array<{ at: [number, number, number]; parent: number }> {
  const out: Array<{ at: [number, number, number]; parent: number }> = new Array(jointCount(plan));
  out[HIPS] = { at: [0, plan.hipY, 0], parent: -1 };
  out[TRUNK] = { at: [0, plan.waistY, 0], parent: HIPS };
  out[HEAD] = { at: [0, plan.neckY, 0], parent: TRUNK };
  const R = plan.headR;
  out[LIDS] = { at: [0, plan.headY + R * 0.08, R * 0.83 - plan.face.eye * 0.3], parent: HEAD };
  plan.limbs.forEach((l, i) => {
    const j = limbJoint(i);
    const [x, y, z] = l.root;
    const end = y - l.upper - l.lower;
    out[j] = { at: [x, y, z], parent: l.kind === 'leg' ? HIPS : TRUNK };
    out[j + 1] = { at: [x, y - l.upper, z], parent: j };
    out[j + 2] = { at: [x, end, z], parent: j + 1 };
    out[j + 3] = {
      at: l.kind === 'leg' ? [x, 0, z + l.end * BALL] : [x, end - l.end * 0.5, z],
      parent: j + 2,
    };
  });
  return out;
}

export function villagerGeometry(plan: BodyPlan): THREE.BufferGeometry {
  const s = new Sculpt();
  head(s, plan);
  trunk(s, plan);
  plan.limbs.forEach((l, i) => (l.kind === 'leg' ? leg : arm)(s, plan, l, i));
  const g = s.finish();
  g.computeBoundingSphere();
  return g;
}

/** Where the right hand holds things, from its wrist joint. */
export function gripAt(plan: BodyPlan): THREE.Vector3 {
  const l = plan.limbs.find((x) => x.kind === 'arm' && x.side === -1);
  return l ? new THREE.Vector3(l.end * 0.16, -l.end * 0.42, l.end * 0.02) : new THREE.Vector3();
}
