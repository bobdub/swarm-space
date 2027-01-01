/**
 * stillParts: joins meshes that stand still against one another into one mesh
 * per kind of surface (`components/brain/Still.tsx` says what for).
 *
 * The colour of each part goes onto its corners, so parts that differ only in
 * colour share a mesh. Everything else about a surface must be the same.
 */
import * as THREE from 'three';

/** Frames without a change before parts are joined: a scene mounts bit by bit, and each join costs a few ms. */
export const SETTLE_FRAMES = 20;

type Surface = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
type Part = THREE.Mesh<THREE.BufferGeometry, Surface>;

const TEXTURES = ['map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap', 'specularMap'];
const plainCompile = THREE.Material.prototype.onBeforeCompile;
const plainKey = THREE.Material.prototype.customProgramCacheKey;

function joinable(o: THREE.Object3D): o is Part {
  const mesh = o as Part;
  if (!mesh.isMesh || mesh.type !== 'Mesh' || mesh.children.length > 0 || !mesh.visible || !mesh.frustumCulled || mesh.renderOrder !== 0) return false;
  const m = mesh.material;
  if (Array.isArray(m) || (m.type !== 'MeshStandardMaterial' && m.type !== 'MeshBasicMaterial')) return false;
  if (!m.visible || m.transparent || m.opacity !== 1 || m.alphaTest > 0 || m.vertexColors || m.wireframe || !m.depthTest || !m.depthWrite || m.polygonOffset) return false;
  if (m.onBeforeCompile !== plainCompile || m.customProgramCacheKey !== plainKey) return false;
  if (TEXTURES.some((t) => (m as unknown as Record<string, unknown>)[t])) return false;
  const g = mesh.geometry;
  return !!g.attributes.position && !!g.attributes.normal && Object.keys(g.morphAttributes).length === 0
    && g.drawRange.start === 0 && g.drawRange.count === Infinity;
}

/** Everything about a part's surface but its colour. */
function surfaceKey({ material: m, castShadow, receiveShadow, layers }: Part): string {
  const lit = m as THREE.MeshStandardMaterial;
  return [
    m.type, m.side, m.shadowSide, m.toneMapped, m.fog, m.dithering, m.blending, m.colorWrite, castShadow, receiveShadow, layers.mask,
    ...(lit.isMeshStandardMaterial
      ? [lit.roughness, lit.metalness, lit.flatShading, lit.emissiveIntensity && lit.emissive.getHex() ? `${lit.emissive.toArray()}*${lit.emissiveIntensity}` : '']
      : []),
  ].join('|');
}

/** One geometry of all `parts`, in the frame whose inverse world matrix is `into`. */
export function joinParts(parts: readonly Part[], into: THREE.Matrix4): THREE.BufferGeometry {
  let corners = 0;
  let count = 0;
  for (const { geometry: g } of parts) {
    corners += g.attributes.position.count;
    count += g.index?.count ?? g.attributes.position.count;
  }
  const position = new Float32Array(corners * 3);
  const normal = new Float32Array(corners * 3);
  const color = new Float32Array(corners * 3);
  const index = corners > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  const place = new THREE.Matrix4();
  const turn = new THREE.Matrix3();
  const v = new THREE.Vector3();
  let at = 0;
  let next = 0;
  for (const part of parts) {
    const { geometry: g, material } = part;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    place.multiplyMatrices(into, part.matrixWorld);
    turn.getNormalMatrix(place);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(place).toArray(position, (at + i) * 3);
      v.fromBufferAttribute(n, i).applyMatrix3(turn).normalize().toArray(normal, (at + i) * 3);
      material.color.toArray(color, (at + i) * 3);
    }
    const from = next;
    const corner = (i: number) => at + (g.index ? g.index.getX(i) : i);
    for (let i = 0, l = g.index?.count ?? p.count; i < l; i++) index[next++] = corner(i);
    // A mirrored part is wound the other way round.
    if (place.determinant() < 0) for (let i = from; i + 2 < next; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
    at += p.count;
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.BufferAttribute(position, 3));
  joined.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  joined.setAttribute('color', new THREE.BufferAttribute(color, 3));
  joined.setIndex(new THREE.BufferAttribute(index, 1));
  return joined;
}

/** Joined surfaces by kind, for good: there are few, and each has a graphics program to build. */
const surfaces = new Map<string, Surface>();
function surfaceOf(part: Part, key: string): Surface {
  let m = surfaces.get(key);
  if (!m) {
    m = part.material.clone() as Surface;
    m.color.setRGB(1, 1, 1);
    m.vertexColors = true;
    surfaces.set(key, m);
  }
  return m;
}

const nothing = () => {};

/** A group that shifts this far against the others (m) did not stand still after all: the ground under it changed. */
const SHIFT_M = 0.002;
/** Two corners of a group, far enough apart to tell a turn as well as a move. */
const PROBES = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(3, 2, 1)];

export class Joiner {
  private readonly groups = new Set<THREE.Object3D>();
  private joined: THREE.Mesh[] = [];
  private hidden: THREE.Object3D[] = [];
  private asleep: THREE.Object3D[] = [];
  private quiet = 0;
  private stale = false;
  private home: THREE.Object3D | null = null;
  /** Where each group stood when it was joined, seen from home. */
  private stood: Array<{ at: THREE.Object3D; was: THREE.Vector3[] }> = [];
  private turn = 0;

  add(group: THREE.Object3D): void { this.groups.add(group); this.split(); }
  remove(group: THREE.Object3D): void { this.groups.delete(group); this.split(); }
  clear(): void { this.groups.clear(); this.split(); }

  /** Once a frame. Joins what there is once nothing has changed for a while. */
  frame(): void {
    if (!this.stale) this.check();
    else if (++this.quiet >= SETTLE_FRAMES) { this.stale = false; this.join(); }
  }

  /** One group a frame: does it still stand where it was joined? */
  private check(): void {
    const one = this.stood[this.turn++ % (this.stood.length || 1)];
    if (!one || !this.home) return;
    const now = this.seen(one.at, this.home);
    if (now.some((p, i) => p.distanceTo(one.was[i]) > SHIFT_M)) this.split();
  }

  private seen(at: THREE.Object3D, home: THREE.Object3D): THREE.Vector3[] {
    const m = home.matrixWorld.clone().invert().multiply(at.matrixWorld);
    return PROBES.map((p) => p.clone().applyMatrix4(m));
  }

  /** Show the parts themselves again. */
  private split(): void {
    this.stale = this.groups.size > 0;
    this.quiet = 0;
    for (const o of this.hidden) o.visible = true;
    for (const g of this.asleep) { g.visible = true; delete (g as Partial<THREE.Object3D>).updateMatrixWorld; }
    for (const mesh of this.joined) { mesh.removeFromParent(); mesh.geometry.dispose(); }
    this.hidden = [];
    this.asleep = [];
    this.joined = [];
    this.stood = [];
    this.home = null;
  }

  private join(): void {
    // All of them are where the last frame drew them, so against one another they are right.
    const home = [...this.groups].find((g) => g.parent)?.parent;
    if (!home) return;
    const kinds = new Map<string, Part[]>();
    const waiting = new Map<THREE.Object3D, number>();
    for (const group of this.groups) {
      let parts = 0;
      let others = false;
      group.traverse((o) => {
        if (joinable(o)) {
          parts++;
          const key = surfaceKey(o);
          const same = kinds.get(key);
          if (same) same.push(o); else kinds.set(key, [o]);
        } else if (o.type !== 'Group') others = true;
      });
      if (parts > 0 && !others) waiting.set(group, parts);
    }
    const groupOf = (o: THREE.Object3D): THREE.Object3D | undefined => {
      for (let p = o.parent; p; p = p.parent) if (this.groups.has(p)) return p;
    };
    this.home = home;
    this.stood = [...this.groups].filter((g) => g.parent).map((g) => ({ at: g.parent!, was: this.seen(g.parent!, home) }));
    const toHome = home.matrixWorld.clone().invert();
    const middle = new THREE.Vector3();
    for (const [key, parts] of kinds) {
      // Measured from one of the parts, so that the numbers stay small where home is the middle of the planet.
      middle.setFromMatrixPosition(parts[0].matrixWorld).applyMatrix4(toHome);
      const into = new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z).multiply(toHome);
      const mesh = new THREE.Mesh(joinParts(parts, into), surfaceOf(parts[0], key));
      mesh.position.copy(middle);
      mesh.castShadow = parts[0].castShadow;
      mesh.receiveShadow = parts[0].receiveShadow;
      mesh.layers.mask = parts[0].layers.mask;
      mesh.onAfterRender = () => {
        mesh.onAfterRender = nothing;
        for (const part of parts) {
          part.visible = false;
          this.hidden.push(part);
          const group = groupOf(part);
          const left = group && waiting.get(group);
          if (!group || !left) continue;
          waiting.set(group, left - 1);
          // Nothing of it is drawn any more: its places need not be worked out either.
          if (left === 1) { group.visible = false; group.updateMatrixWorld = nothing; this.asleep.push(group); }
        }
      };
      home.add(mesh);
      this.joined.push(mesh);
    }
  }
}
