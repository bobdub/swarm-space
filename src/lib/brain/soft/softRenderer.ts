import * as THREE from 'three';
import { Openings } from './openings';
import { cell, Raster, type Picture } from './raster';

/**
 * Draws the Brain's own scene with the processor, for a browser that has no WebGL.
 *
 * It stands where three's WebGLRenderer would: the world, its movement and everything in it stay as they are, and only the
 * drawing differs. Every triangle has one colour, from the material, the vertex colours and the lights. What a shader paints
 * is not known here: the sky and the ground are redone by hand, the rest gets the plain colour of its material.
 */

const PI = Math.PI;
const NEAR_W = 0.1;
const START_ROWS = 270, MIN_ROWS = 160, MAX_ROWS = 540;
/** Above the first the picture gets smaller, below the second larger. Far enough apart that it does not go to and fro. */
const SLOW_MS = 26, QUICK_MS = 12;
const PACE_FRAMES = 40;
/** How far off the ground still has its pattern (m, as 1/w). */
const PATTERN_W = 0.016;
/** Nearness times this is before all else. */
const ON_TOP = 1e4;
/** The ground from underneath: dark rock, as its shader has it. */
const UNDERGROUND = 0xff0e0c0d;

interface Faces {
  version: number;
  /** Corners, three numbers each. */
  points: Float32Array;
  index: ArrayLike<number> | null;
  corners: number;
  /** Normal of each triangle, in the object's own space. */
  normals: Float32Array;
  /** Linear colour of each triangle, or null where the geometry has none. */
  colours: Float32Array | null;
}

interface Light { x: number; y: number; z: number; r: number; g: number; b: number; decay: number; reach: number; point: boolean }

const toDisplay = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) {
  const c = i / 4096;
  toDisplay[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
}
const display = (c: number) => toDisplay[c <= 0 ? 0 : c >= 1 ? 4096 : (c * 4096) | 0];
const pack = (r: number, g: number, b: number) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
const byte = (c: number) => (c <= 0 ? 0 : c >= 1 ? 255 : (c * 255) | 0);
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** three's ACES curve, with the exposure of 1 that the Canvas has. */
function film(r: number, g: number, b: number): number {
  r /= 0.6; g /= 0.6; b /= 0.6;
  const x = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const y = 0.076 * r + 0.90834 * g + 0.01566 * b;
  const z = 0.0284 * r + 0.13383 * g + 0.83777 * b;
  const u = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081);
  const v = (y * (y + 0.0245786) - 0.000090537) / (y * (0.983729 * y + 0.432951) + 0.238081);
  const w = (z * (z + 0.0245786) - 0.000090537) / (z * (0.983729 * z + 0.432951) + 0.238081);
  return pack(
    display(1.60475 * u - 0.53108 * v - 0.07367 * w),
    display(-0.10208 * u + 1.10813 * v - 0.00605 * w),
    display(-0.00327 * u - 0.07276 * v + 1.07602 * w),
  );
}

/** A line of letters in the world, as troika keeps it. */
type Words = THREE.Mesh & { text: string; fontSize: number; color: THREE.ColorRepresentation | null; anchorX: number | string; anchorY: number | string; outlineWidth: number | string; outlineColor: THREE.ColorRepresentation };

/** What a shader's globe looks like from its two ends, dark and light, for a drawing that can't run the shader. */
export interface SoftGlobe { dark: number[]; light: number[] }

/** Light that a changed shader gives a surface in its own colours, on `material.userData.softGlow`: how much, and what turns it up and down. */
export interface SoftGlow { colour: readonly [number, number, number]; power: { value: number } }

type Uniforms = Record<string, { value: unknown }>;
const globeOf = (material: THREE.Material) => material.userData.softGlobe as SoftGlobe | undefined;
const uniformsOf = (material: THREE.Material): Uniforms | null => (material as THREE.ShaderMaterial).uniforms ?? null;

export interface SoftStats { ms: number; triangles: number; considered: number; objects: number; drawn: number; faces: number }

export class SoftRenderer {
  readonly isSoftRenderer = true;
  readonly domElement: HTMLCanvasElement;
  readonly stats: SoftStats = { ms: 0, triangles: 0, considered: 0, objects: 0, drawn: 0, faces: 0 };
  /** What React Three Fiber and the scene set on a renderer. Nothing here reads them. */
  shadowMap = { enabled: false, type: THREE.PCFShadowMap, autoUpdate: false, needsUpdate: false };
  xr = { enabled: false, isPresenting: false, addEventListener() {}, removeEventListener() {}, setAnimationLoop() {} };
  capabilities = { isWebGL2: false, getMaxAnisotropy: () => 1, maxTextureSize: 4096 };
  info = { render: { calls: 0, triangles: 0, frame: 0 }, memory: { geometries: 0, textures: 0 }, programs: [], autoReset: true, reset() {} };
  outputColorSpace: string = THREE.SRGBColorSpace;
  toneMapping: THREE.ToneMapping = THREE.ACESFilmicToneMapping;
  toneMappingExposure = 1;
  autoClear = true;
  sortObjects = true;
  localClippingEnabled = false;
  /** Rows the picture has. The page stretches it. Fewer when the drawing takes long, more when there is time (`pace`). */
  rows: number;
  private readonly fixed: boolean;
  private page = { width: 300, height: 150 };
  private spent = 0;
  private frames = 0;

  readonly raster = new Raster();
  private readonly openings = new Openings();
  private readonly paper: CanvasRenderingContext2D | null;
  private width = 300;
  private height = 150;
  private readonly faces = new WeakMap<THREE.BufferGeometry, Faces>();
  private readonly averages = new WeakMap<THREE.Texture, { version: number; colour: [number, number, number, number] }>();
  private at = new Float32Array(4096 * 3);
  private lights: Light[] = [];
  private ambient = [0, 0, 0];
  private hemis: { sky: THREE.Color; ground: THREE.Color; up: THREE.Vector3 }[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly seen = new THREE.Matrix4();
  private readonly full = new THREE.Matrix4();
  private readonly world = new THREE.Matrix4();
  private readonly instance = new THREE.Matrix4();
  private readonly ball = new THREE.Sphere();
  private readonly eye = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly at3 = new THREE.Vector3();
  private fog: { near: number; far: number; density: number; r: number; g: number; b: number } | null = null;
  private clearColour = new THREE.Color(0);

  constructor(canvas: HTMLCanvasElement, { rows }: { rows?: number } = {}) {
    this.domElement = canvas;
    this.fixed = rows !== undefined;
    this.rows = rows ?? START_ROWS;
    // See-through, for the web player that lies behind the canvas (filmWindow.tsx).
    this.paper = canvas.getContext('2d');
  }

  /** Keeps the drawing near a quarter of what a person needs to walk about, by drawing fewer or more rows. */
  private pace(ms: number) {
    if (this.fixed) return;
    this.spent += ms;
    if (++this.frames < PACE_FRAMES) return;
    const each = this.spent / this.frames;
    this.spent = this.frames = 0;
    // For a test or a person asking why it is slow: rows drawn, and what one picture takes.
    this.domElement.dataset.soft = `${this.rows} rows, ${each.toFixed(1)} ms`;
    const rows = each > SLOW_MS ? Math.max(MIN_ROWS, Math.round(this.rows * 0.8)) : each < QUICK_MS ? Math.min(MAX_ROWS, Math.round(this.rows * 1.2)) : this.rows;
    if (rows === this.rows) return;
    this.rows = rows;
    this.setSize(this.page.width, this.page.height);
  }

  setPixelRatio() {}
  getPixelRatio() { return 1; }
  setSize(width: number, height: number) {
    this.page = { width, height };
    this.height = Math.max(1, Math.min(this.rows, Math.round(height)));
    this.width = Math.max(1, Math.round((this.height * width) / Math.max(1, height)));
    this.domElement.width = this.width;
    this.domElement.height = this.height;
    this.domElement.style.width = `${width}px`;
    this.domElement.style.height = `${height}px`;
  }
  getSize(into: THREE.Vector2) { return into.set(this.width, this.height); }
  getDrawingBufferSize(into: THREE.Vector2) { return into.set(this.width, this.height); }
  getContext() { return { getExtension: () => null, getContextAttributes: () => ({ alpha: false }), isContextLost: () => false }; }
  getRenderTarget() { return null; }
  setRenderTarget() {}
  getClearColor(into: THREE.Color) { return into.copy(this.clearColour); }
  setClearColor(colour: THREE.ColorRepresentation) { this.clearColour.set(colour); }
  getClearAlpha() { return 1; }
  setClearAlpha() {}
  clear() {}
  clearDepth() {}
  compile() { return new Set(); }
  compileAsync(scene: THREE.Object3D) { return Promise.resolve(scene); }
  setAnimationLoop() {}
  forceContextLoss() {}
  resetState() {}
  dispose() {}
  renderLists = { dispose() {} };

  render(scene: THREE.Object3D, camera: THREE.Camera) {
    const began = performance.now();
    const { raster, stats } = this;
    raster.resize(this.width, this.height);
    scene.updateMatrixWorld();
    if (!camera.parent) camera.updateMatrixWorld();
    this.seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.seen);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    const behind = (scene as THREE.Scene).background;
    const back = behind instanceof THREE.Color ? behind : this.clearColour;
    raster.clear(pack(display(back.r), display(back.g), display(back.b)));
    const fog = (scene as THREE.Scene).fog as (THREE.Fog & THREE.FogExp2) | null;
    this.fog = fog ? { near: fog.near ?? 0, far: fog.far ?? 0, density: fog.density ?? 0, r: fog.color.r, g: fog.color.g, b: fog.color.b } : null;
    stats.objects = stats.drawn = stats.considered = stats.faces = 0;

    const solid: THREE.Mesh[] = [];
    const clear: { mesh: THREE.Mesh; far: number }[] = [];
    const dots: THREE.Points[] = [];
    const words: Words[] = [];
    const lines: THREE.Line[] = [];
    const signs: THREE.Sprite[] = [];
    this.lights = [];
    this.ambient = [0, 0, 0];
    this.hemis = [];
    let sky: Uniforms | null = null;
    const visit = (object: THREE.Object3D) => {
      if (!object.visible) return;
      if (object.layers.test(camera.layers)) {
        const mesh = object as THREE.Mesh;
        if ((object as THREE.Light).isLight) this.light(object as THREE.Light);
        else if (mesh.isMesh) {
          stats.objects++;
          const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          const uniforms = material && uniformsOf(material);
          if (typeof (object as Words).text === 'string' && 'fontSize' in object) words.push(object as Words);
          else if (uniforms?.uAtmosTint) sky = uniforms;
          else if (material && this.inView(mesh)) {
            // What a thing does just before it is drawn, such as a clock painting the time on its face.
            mesh.onBeforeRender(this as unknown as THREE.WebGLRenderer, scene as THREE.Scene, camera, mesh.geometry, material, null as unknown as THREE.Group);
            if (material.transparent) clear.push({ mesh, far: this.v.setFromMatrixPosition(mesh.matrixWorld).distanceToSquared(this.eye) });
            else solid.push(mesh);
          }
        } else if ((object as THREE.Points).isPoints) dots.push(object as THREE.Points);
        else if ((object as THREE.Line).isLine) lines.push(object as THREE.Line);
        else if ((object as THREE.Sprite).isSprite) signs.push(object as THREE.Sprite);
      }
      for (const child of object.children) visit(child);
    };
    visit(scene);
    if (sky) this.sky(sky, camera as THREE.PerspectiveCamera);
    for (const each of dots) this.points(each);
    for (const mesh of solid) this.mesh(mesh);
    clear.sort((a, b) => b.far - a.far);
    for (const { mesh } of clear) this.mesh(mesh);
    for (const each of lines) this.line(each);
    for (const each of signs) this.sign(each, camera as THREE.PerspectiveCamera);
    if (raster.image) this.paper?.putImageData(raster.image, 0, 0);
    for (const text of words) this.text(text);
    stats.triangles = raster.triangles;
    this.info.render.frame++;
    this.info.render.triangles = raster.triangles;
    stats.ms = performance.now() - began;
    this.pace(stats.ms);
  }

  private light(light: THREE.Light) {
    const { color, intensity } = light;
    if (!(intensity > 0)) return;
    const r = color.r * intensity / PI, g = color.g * intensity / PI, b = color.b * intensity / PI;
    if ((light as THREE.AmbientLight).isAmbientLight) { this.ambient[0] += r; this.ambient[1] += g; this.ambient[2] += b; return; }
    const e = light.matrixWorld.elements;
    if ((light as THREE.HemisphereLight).isHemisphereLight) {
      this.hemis.push({
        sky: color.clone().multiplyScalar(intensity / PI),
        ground: (light as THREE.HemisphereLight).groundColor.clone().multiplyScalar(intensity / PI),
        up: new THREE.Vector3(e[12], e[13], e[14]).normalize(),
      });
      return;
    }
    if ((light as THREE.DirectionalLight).isDirectionalLight) {
      const to = (light as THREE.DirectionalLight).target.matrixWorld.elements;
      const x = e[12] - to[12], y = e[13] - to[13], z = e[14] - to[14];
      const l = Math.hypot(x, y, z) || 1;
      this.lights.push({ x: x / l, y: y / l, z: z / l, r, g, b, decay: 0, reach: 0, point: false });
      return;
    }
    const lamp = light as THREE.PointLight;
    if (lamp.isPointLight || (light as THREE.SpotLight).isSpotLight) {
      this.lights.push({ x: e[12], y: e[13], z: e[14], r, g, b, decay: lamp.decay, reach: lamp.distance, point: true });
    }
  }

  private inView(mesh: THREE.Mesh): boolean {
    const geometry = mesh.geometry;
    if (!geometry?.attributes.position) return false;
    if (!mesh.frustumCulled) return true;
    const many = mesh as THREE.InstancedMesh;
    let own: THREE.Sphere | null;
    if (many.isInstancedMesh) { if (!many.boundingSphere) many.computeBoundingSphere(); own = many.boundingSphere; }
    else if ((mesh as THREE.SkinnedMesh).boundingSphere) own = (mesh as THREE.SkinnedMesh).boundingSphere;
    else { if (!geometry.boundingSphere) geometry.computeBoundingSphere(); own = geometry.boundingSphere; }
    if (!own) return true;
    return this.frustum.intersectsSphere(this.ball.copy(own).applyMatrix4(mesh.matrixWorld));
  }

  /** The triangles of a geometry with what never changes about them worked out once. */
  private facesOf(geometry: THREE.BufferGeometry, material: THREE.Material): Faces {
    const position = geometry.attributes.position as THREE.BufferAttribute;
    const version = (position.version ?? 0) + ((geometry.attributes.color as THREE.BufferAttribute)?.version ?? 0) * 1e6;
    const kept = this.faces.get(geometry);
    if (kept && kept.version === version && kept.points.length === position.count * 3) return kept;
    const count = position.count;
    const points = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { points[i * 3] = position.getX(i); points[i * 3 + 1] = position.getY(i); points[i * 3 + 2] = position.getZ(i); }
    const uniforms = uniformsOf(material);
    const ground = uniforms?.uColLand && geometry.attributes.aContinents ? uniforms : null;
    const globe = globeOf(material);
    const drawn = ground ? this.sea(points, geometry, ground) : globe ? this.globe(points, globe) : null;
    const index = geometry.index?.array ?? null;
    const corners = index ? index.length : count;
    const triangles = (corners / 3) | 0;
    const normals = new Float32Array(triangles * 3);
    const paint = drawn ? null : geometry.attributes.color as THREE.BufferAttribute | undefined;
    const colours = drawn || paint ? new Float32Array(triangles * 3) : null;
    for (let t = 0; t < triangles; t++) {
      const a = index ? index[t * 3] : t * 3, b = index ? index[t * 3 + 1] : t * 3 + 1, c = index ? index[t * 3 + 2] : t * 3 + 2;
      this.across(points, index, t, normals);
      if (!colours) continue;
      for (let k = 0; k < 3; k++) {
        colours[t * 3 + k] = drawn ? (drawn[a * 3 + k] + drawn[b * 3 + k] + drawn[c * 3 + k]) / 3
          : (paint!.getComponent(a, k) + paint!.getComponent(b, k) + paint!.getComponent(c, k)) / 3;
      }
    }
    const made = { version, points, index, corners, normals, colours };
    this.faces.set(geometry, made);
    return made;
  }

  /** A body as its bones hold it now. Worked out each time, because one geometry can be worn by several. */
  private bent(mesh: THREE.SkinnedMesh, rest: Faces): Faces {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    mesh.skeleton?.update();
    const bones = mesh.skeleton?.boneMatrices;
    if (!bones || !skinIndex || !skinWeight) return rest;
    // From the body at rest to the body as it stands, once for each bone.
    const moved = new Float32Array(bones.length), whole = new THREE.Matrix4();
    for (let b = 0; b < bones.length; b += 16) whole.fromArray(bones, b).premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix).toArray(moved, b);
    const { index, corners, points: from } = rest;
    const points = new Float32Array(from.length), normals = new Float32Array(rest.normals.length);
    for (let i = 0; i < from.length / 3; i++) {
      const vx = from[i * 3], vy = from[i * 3 + 1], vz = from[i * 3 + 2];
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 4; k++) {
        const share = skinWeight.getComponent(i, k);
        if (share === 0) continue;
        const b = skinIndex.getComponent(i, k) * 16;
        x += share * (moved[b] * vx + moved[b + 4] * vy + moved[b + 8] * vz + moved[b + 12]);
        y += share * (moved[b + 1] * vx + moved[b + 5] * vy + moved[b + 9] * vz + moved[b + 13]);
        z += share * (moved[b + 2] * vx + moved[b + 6] * vy + moved[b + 10] * vz + moved[b + 14]);
      }
      points[i * 3] = x; points[i * 3 + 1] = y; points[i * 3 + 2] = z;
    }
    for (let t = 0; t < (corners / 3 | 0); t++) this.across(points, index, t, normals);
    return { ...rest, points, normals };
  }

  /** The way triangle `t` faces, into `normals`. */
  private across(points: Float32Array, index: ArrayLike<number> | null, t: number, normals: Float32Array) {
    const a = (index ? index[t * 3] : t * 3) * 3, b = (index ? index[t * 3 + 1] : t * 3 + 1) * 3, c = (index ? index[t * 3 + 2] : t * 3 + 2) * 3;
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const wx = points[c] - points[a], wy = points[c + 1] - points[a + 1], wz = points[c + 2] - points[a + 2];
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    const l = Math.hypot(x, y, z) || 1;
    normals[t * 3] = x / l; normals[t * 3 + 1] = y / l; normals[t * 3 + 2] = z / l;
  }

  /** The planet's colours as its shader mixes them (EarthBody.tsx), a corner at a time, and the sea as a lid over its bed. */
  private sea(points: Float32Array, geometry: THREE.BufferGeometry, u: Uniforms): Float32Array {
    const land = geometry.attributes.aContinents, lift = geometry.attributes.aVolcano;
    const [shore, grass, rock, ice] = ['uColShore', 'uColLand', 'uColVolc', 'uColIce'].map((name) => {
      const v = u[name].value as THREE.Vector3 & THREE.Color;
      return v.isColor ? [v.r, v.g, v.b] : [v.x, v.y, v.z];
    });
    const level = u.uEarthR.value as number;
    const top = (u.uBeachTop?.value as number) ?? 1;
    const out = new Float32Array(points.length);
    for (let i = 0; i < points.length / 3; i++) {
      const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
      const r = Math.hypot(x, y, z);
      const high = r - level;
      const isLand = smooth(0.48, 0.55, land.getX(i)), isRock = smooth(2, 8, lift?.getX(i) ?? 0), isIce = smooth(0.78, 0.92, Math.abs(y / r));
      const isBeach = (1 - smooth(top - 0.12, top + 0.12, high)) * (1 - isRock) * (1 - isIce);
      const depth = Math.max(-high, 0);
      const deep = smooth(0, 12, depth);
      const wet = smooth(0, 0.3, depth);
      for (let k = 0; k < 3; k++) {
        let c = shore[k] + (grass[k] * 0.9 - shore[k]) * isLand;
        c += (rock[k] - c) * isRock;
        c += (shore[k] * 1.12 - c) * isBeach;
        const sea = [0.16, 0.42, 0.5][k] * (1 - deep) + [0.03, 0.14, 0.27][k] * deep;
        c += (sea - c) * wet;
        c += (ice[k] - c) * isIce;
        out[i * 3 + k] = c;
      }
      if (depth > 0) {
        const lid = (r + depth) / r;
        points[i * 3] *= lid; points[i * 3 + 1] *= lid; points[i * 3 + 2] *= lid;
      }
    }
    return out;
  }

  private globe(points: Float32Array, { dark, light }: SoftGlobe): Float32Array {
    const out = new Float32Array(points.length);
    for (let i = 0; i < points.length; i += 3) {
      const r = Math.hypot(points[i], points[i + 1], points[i + 2]) || 1;
      const x = points[i] / r, y = points[i + 1] / r, z = points[i + 2] / r;
      const shade = cell(x * 6 + 7, y * 6 + 7, z * 6 + 7) * 0.6 + cell(x * 20, y * 20, z * 20) * 0.4;
      for (let k = 0; k < 3; k++) out[i + k] = dark[k] + (light[k] - dark[k]) * shade;
    }
    return out;
  }

  /** One colour for a whole picture. */
  private average(texture: THREE.Texture): [number, number, number, number] {
    const kept = this.averages.get(texture);
    if (kept && kept.version === texture.version) return kept.colour;
    let colour: [number, number, number, number] = [1, 1, 1, 1];
    const image = texture.image as (CanvasImageSource & { data?: ArrayLike<number>; width: number; height: number }) | null;
    try {
      let data: ArrayLike<number> | null = image?.data ?? null;
      if (image && !data && !(texture as THREE.VideoTexture).isVideoTexture) {
        const small = document.createElement('canvas');
        small.width = small.height = 8;
        const paper = small.getContext('2d', { willReadFrequently: true })!;
        paper.drawImage(image, 0, 0, 8, 8);
        data = paper.getImageData(0, 0, 8, 8).data;
      }
      if (data && data.length >= 4 && data instanceof Object) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        const step = Math.max(4, ((data.length / 256) | 0) * 4);
        for (let i = 0; i + 3 < data.length; i += step) { const w = data[i + 3] / 255; r += data[i] * w; g += data[i + 1] * w; b += data[i + 2] * w; a += w; n++; }
        if (a > 0) {
          const c = new THREE.Color().setRGB(r / a / 255, g / a / 255, b / a / 255, texture.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace);
          colour = [c.r, c.g, c.b, a / n];
        } else if (n > 0) colour = [0, 0, 0, 0];
      }
    } catch { /* a picture from elsewhere may not be read */ }
    if (image) this.averages.set(texture, { version: texture.version, colour });
    return colour;
  }

  private readonly pictures = new WeakMap<THREE.Texture, { version: number; picture: Picture | null }>();

  /** A still picture small enough to draw with, or null for a film and for what may not be read. */
  private pictureOf(texture: THREE.Texture): Picture | null {
    const kept = this.pictures.get(texture);
    const film = (texture as THREE.VideoTexture).isVideoTexture;
    // A film has a new picture all the time. A small one, a few times a second, is what there is time for.
    if (kept && (film ? this.info.render.frame - kept.version < 4 : kept.version === texture.version)) return kept.picture;
    let picture: Picture | null = null;
    const image = texture.image as (CanvasImageSource & { data?: unknown; width: number; height: number }) | null;
    const own = image as (typeof image & Partial<HTMLVideoElement>) | null;
    const wide = own?.videoWidth || image?.width || 0, tall = own?.videoHeight || image?.height || 0;
    if (image && !image.data && wide > 0) {
      try {
        const shrink = Math.min(1, (film ? 160 : 256) / Math.max(wide, tall));
        const small = document.createElement('canvas');
        small.width = Math.max(1, Math.round(wide * shrink));
        small.height = Math.max(1, Math.round(tall * shrink));
        const paper = small.getContext('2d', { willReadFrequently: true })!;
        paper.drawImage(image, 0, 0, small.width, small.height);
        picture = { width: small.width, height: small.height, data: new Uint32Array(paper.getImageData(0, 0, small.width, small.height).data.buffer) };
      } catch { /* a picture from elsewhere may not be read */ }
    }
    if (picture || image) this.pictures.set(texture, { version: film ? this.info.render.frame : texture.version, picture });
    return picture;
  }

  private sky(u: Uniforms, camera: THREE.PerspectiveCamera) {
    const { width, height, colour } = this.raster;
    const tint = u.uAtmosTint.value as THREE.Vector3, centre = u.uPlanetCenter.value as THREE.Vector3, sun = u.uSunPos.value as THREE.Vector3;
    const day = (u.uDaylight.value as number) * (1 - (u.uSpaceMix.value as number)), dusk = (u.uTwilight.value as number) * (1 - (u.uSpaceMix.value as number));
    const cover = u.uAtmosOpacity.value as number;
    if (cover <= 0.001) return;
    const up = this.v.copy(this.eye).sub(centre).normalize().clone();
    const toSun = this.v.copy(sun).sub(this.eye).normalize().clone();
    const e = camera.matrixWorld.elements, p = camera.projectionMatrix.elements;
    const STEP = 6;
    for (let y = 0; y < height; y += STEP) {
      for (let x = 0; x < width; x += STEP) {
        const nx = (((x + STEP / 2) / width) * 2 - 1) / p[0], ny = (1 - ((y + STEP / 2) / height) * 2) / p[5];
        let dx = e[0] * nx + e[4] * ny - e[8], dy = e[1] * nx + e[5] * ny - e[9], dz = e[2] * nx + e[6] * ny - e[10];
        const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
        const high = dx * up.x + dy * up.y + dz * up.z;
        const alpha = smooth(-0.2, 0.08, high) * cover;
        if (alpha <= 0.001) continue;
        const near = Math.max(0, dx * toSun.x + dy * toSun.y + dz * toSun.z);
        const halo = near ** 3.5, glow = near ** 22, zenith = smooth(0, 0.98, high) ** 0.7, band = (1 - smooth(-0.02, 0.34, high)) * halo * dusk * 0.7;
        const one = (t: number, h: number, z: number, warm: number, white: number) => {
          let c = h + (t * 1.05 - h) * day;
          c += (z + (t * 0.55 - z) * day - c) * zenith;
          c += (warm - c) * band;
          return (c + warm * halo * 0.16 * day + white * glow * 0.5 * day) * alpha;
        };
        const c = pack(byte(one(tint.x, 0.05, 0.01, 0.98, 1)), byte(one(tint.y, 0.08, 0.02, 0.72, 0.92)), byte(one(tint.z, 0.16, 0.05, 0.36, 0.78)));
        const right = Math.min(width, x + STEP), low = Math.min(height, y + STEP);
        for (let row = y; row < low; row++) colour.fill(c, row * width + x, row * width + right);
      }
    }
  }

  private points(dots: THREE.Points) {
    const { width, height, colour, depth } = this.raster;
    const position = dots.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (!position) return;
    const material = dots.material as THREE.PointsMaterial;
    const uniforms = uniformsOf(material);
    const c = material.color ?? (uniforms?.uTint?.value as THREE.Color | undefined) ?? new THREE.Color(1, 1, 1);
    const strength = Math.min(1, (uniforms?.uOpacity ? (uniforms.uOpacity.value as number) * 0.6 : 1) * (material.opacity ?? 1));
    if (strength < 0.03) return;
    const [cr, cg, cb] = [display(c.r), display(c.g), display(c.b)];
    const m = this.full.multiplyMatrices(this.seen, dots.matrixWorld).elements;
    const count = Math.min(position.count, dots.geometry.drawRange.count);
    for (let i = 0; i < count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= NEAR_W) continue;
      const sx = ((((m[0] * x + m[4] * y + m[8] * z + m[12]) / w) + 1) * 0.5 * width) | 0;
      const sy = ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5 * height) | 0;
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      const at = sy * width + sx;
      if (1 / w <= depth[at]) continue;
      const was = colour[at], r = was & 255, g = (was >>> 8) & 255, b = (was >>> 16) & 255;
      colour[at] = pack(r + (cr - r) * strength, g + (cg - g) * strength, b + (cb - b) * strength);
    }
  }

  private line(line: THREE.Line) {
    const { width, height } = this.raster;
    const position = line.geometry.attributes.position as THREE.BufferAttribute | undefined;
    const material = line.material as THREE.LineBasicMaterial;
    if (!position || !material.visible) return;
    const c = material.color ?? (uniformsOf(material)?.uTint?.value as THREE.Color | undefined);
    const alpha = material.transparent ? material.opacity : 1;
    if (!c || alpha < 0.03) return;
    const rgba = pack(display(c.r), display(c.g), display(c.b));
    // A line on the ground would sink into it here and there.
    const nearer = material.depthTest ? 1.004 : ON_TOP;
    const m = this.full.multiplyMatrices(this.seen, line.matrixWorld).elements;
    const index = line.geometry.index, range = line.geometry.drawRange;
    const last = Math.min(index ? index.count : position.count, range.start + range.count);
    const place = (n: number) => {
      const i = index ? index.getX(n) : n, x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[3] * x + m[7] * y + m[11] * z + m[15]];
    };
    const stretch = (a: number[], b: number[]) => {
      if (a[2] <= NEAR_W && b[2] <= NEAR_W) return;
      const ends = [a, b].map((end, i) => {
        const other = i ? a : b;
        // Cut off just in front of the eye.
        const k = end[2] < NEAR_W ? (NEAR_W - end[2]) / (other[2] - end[2]) : 0;
        const w = 1 / (end[2] + (other[2] - end[2]) * k);
        return [((end[0] + (other[0] - end[0]) * k) * w + 1) * 0.5 * width, (1 - (end[1] + (other[1] - end[1]) * k) * w) * 0.5 * height, w * nearer];
      });
      this.raster.line(ends[0][0], ends[0][1], ends[0][2], ends[1][0], ends[1][1], ends[1][2], rgba, alpha);
    };
    const pairs = (line as THREE.LineSegments).isLineSegments;
    for (let n = range.start; n + 1 < last; n += pairs ? 2 : 1) stretch(place(n), place(n + 1));
    if ((line as THREE.LineLoop).isLineLoop && last - range.start > 2) stretch(place(last - 1), place(range.start));
  }

  /** A small sign that always faces the eye. */
  private sign(sign: THREE.Sprite, camera: THREE.PerspectiveCamera) {
    const { material, center } = sign;
    const picture = material.visible && material.opacity > 0.3 && material.map ? this.pictureOf(material.map) : null;
    if (!picture) return;
    const w = sign.matrixWorld.elements, e = this.seen.elements, p = camera.projectionMatrix.elements;
    const far = e[3] * w[12] + e[7] * w[13] + e[11] * w[14] + e[15];
    if (far <= NEAR_W) return;
    const { width, height } = this.raster;
    const x = ((e[0] * w[12] + e[4] * w[13] + e[8] * w[14] + e[12]) / far + 1) * 0.5 * width;
    const y = (1 - (e[1] * w[12] + e[5] * w[13] + e[9] * w[14] + e[13]) / far) * 0.5 * height;
    const k = material.sizeAttenuation ? 1 / far : 1;
    const wide = Math.hypot(w[0], w[1], w[2]) * p[0] * k * 0.5 * width, tall = Math.hypot(w[4], w[5], w[6]) * p[5] * k * 0.5 * height;
    const left = x - wide * center.x, right = left + wide, low = y + tall * center.y, high = low - tall;
    const near = (material.depthTest ? 1 : ON_TOP) / far;
    const { width: pw, height: ph } = picture, { r, g, b } = material.color;
    const light = [display(r), display(g), display(b)] as const;
    this.raster.picture([left, high, near, right, high, near, left, low, near], [0, 0, pw, 0, 0, ph], picture, ...light);
    this.raster.picture([right, high, near, right, low, near, left, low, near], [pw, 0, pw, ph, 0, ph], picture, ...light);
  }

  private mesh(mesh: THREE.Mesh) {
    const many = mesh as THREE.InstancedMesh;
    const list = Array.isArray(mesh.material) ? mesh.material : null;
    const range = mesh.geometry.drawRange;
    const pieces = list && mesh.geometry.groups.length ? mesh.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
    for (const { start, count, materialIndex = 0 } of pieces) {
      const material = list ? list[materialIndex] : mesh.material as THREE.Material;
      if (!material || !material.visible || material.colorWrite === false) continue;
      const from = Math.max(start, range.start), to = Math.min(start + count, range.start + range.count);
      if (!many.isInstancedMesh) { this.one(mesh, material, mesh.matrixWorld, from, to, null); continue; }
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      for (let i = 0; i < many.count; i++) {
        many.getMatrixAt(i, this.instance);
        this.world.multiplyMatrices(mesh.matrixWorld, this.instance);
        if (!this.frustum.intersectsSphere(this.ball.copy(mesh.geometry.boundingSphere!).applyMatrix4(this.world))) continue;
        const paint = many.instanceColor;
        this.one(mesh, material, this.world, from, to, paint ? [paint.getX(i), paint.getY(i), paint.getZ(i)] : null);
      }
    }
  }

  private one(mesh: THREE.Mesh, material: THREE.Material, world: THREE.Matrix4, from: number, to: number, tint: number[] | null) {
    const { raster, stats } = this;
    const { width, height } = raster;
    const w = world.elements;
    const plain = material as THREE.MeshStandardMaterial;
    const uniforms = uniformsOf(material);
    const earth = !!uniforms?.uColLand;
    const ground = earth || !!globeOf(material);
    // Blending that only adds light, and the water's own surface, are nothing a flat colour could stand for.
    const water = material.userData.softWater as number[] | undefined;
    if (material.blending === THREE.CustomBlending && !water) return;
    // The window to a web player behind the canvas.
    const hole = material.blending === THREE.NoBlending && !!uniforms;
    const sphere = mesh.geometry.boundingSphere;
    if (sphere && mesh.frustumCulled) {
      this.ball.copy(sphere).applyMatrix4(world);
      const far = this.ball.center.distanceTo(this.eye) - this.ball.radius;
      // Smaller than a point of the picture.
      if (far > 0 && (this.ball.radius / far) * height < 0.6) return;
    }
    let r = 1, g = 1, b = 1, alpha = material.transparent ? material.opacity : 1;
    if (water) { [r, g, b, alpha] = water; }
    else if (plain.color) ({ r, g, b } = plain.color);
    else if (uniforms?.uHeat && !uniforms.uFeed) { r = 1; g = 0.3; b = 0.05; } // magma
    else if (uniforms && !ground && !hole) {
      const named = Object.values(uniforms).find(({ value }) => (value as THREE.Color)?.isColor)?.value as THREE.Color | undefined;
      if (!named) return;
      ({ r, g, b } = named);
      if (material.transparent) alpha *= 0.5;
    }
    const uv = mesh.geometry.attributes.uv as THREE.BufferAttribute | undefined;
    const picture = plain.map && uv && !uniforms ? this.pictureOf(plain.map) : null;
    const mean = plain.map ? this.average(plain.map) : null;
    if (mean && !picture) { r *= mean[0]; g *= mean[1]; b *= mean[2]; if (material.transparent) alpha *= mean[3]; }
    if (tint) { r *= tint[0]; g *= tint[1]; b *= tint[2]; }
    if (material.blending === THREE.AdditiveBlending) alpha *= 0.4;
    if (alpha < 0.03) return;
    const rest = this.facesOf(mesh.geometry, material);
    const faces = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? this.bent(mesh as THREE.SkinnedMesh, rest) : rest;
    const painted = ground || material.vertexColors ? faces.colours : null;
    const lit = ground || !!plain.emissive;
    let er = 0, eg = 0, eb = 0;
    if (!ground && plain.emissive) { const s = plain.emissiveIntensity ?? 1; er = plain.emissive.r * s; eg = plain.emissive.g * s; eb = plain.emissive.b * s; }

    // The lights as this object sees them, turned into its own space, so its triangles need no turning.
    let ar = this.ambient[0], ag = this.ambient[1], ab = this.ambient[2];
    // A surface that glows in its own colours has that much more light on it, whichever way it faces.
    const glow = material.userData.softGlow as SoftGlow | 'emissive' | undefined;
    if (glow === 'emissive' || plain.emissiveMap) { ar += er; ag += eg; ab += eb; er = eg = eb = 0; }
    else if (glow) { const k = glow.power.value; ar += glow.colour[0] * k; ag += glow.colour[1] * k; ab += glow.colour[2] * k; }
    const L: number[] = [];
    const sx = 1 / (Math.hypot(w[0], w[1], w[2]) || 1), sy = 1 / (Math.hypot(w[4], w[5], w[6]) || 1), sz = 1 / (Math.hypot(w[8], w[9], w[10]) || 1);
    const turn = (x: number, y: number, z: number) => [(w[0] * x + w[1] * y + w[2] * z) * sx, (w[4] * x + w[5] * y + w[6] * z) * sy, (w[8] * x + w[9] * y + w[10] * z) * sz];
    if (ground) {
      const toSun = uniforms!.uToSun?.value as THREE.Vector3 | undefined;
      const d = toSun ? this.v.copy(toSun) : this.v.copy(uniforms!.uSunPos.value as THREE.Vector3).sub(earth ? this.eye : this.at3.set(w[12], w[13], w[14])).normalize();
      L.push(...turn(d.x, d.y, d.z), 1.1, 1.1, 1.1);
      ar = ag = ab = earth ? 0.25 : 0.14;
    } else if (lit) {
      const c = sphere && !((mesh as THREE.InstancedMesh).isInstancedMesh && sphere.radius > 50) ? this.v.copy(sphere.center).applyMatrix4(world) : this.v.set(w[12], w[13], w[14]);
      for (const light of this.lights) {
        let { x, y, z } = light, k = 1;
        if (light.point) {
          x -= c.x; y -= c.y; z -= c.z;
          const d = Math.hypot(x, y, z) || 1;
          if (light.reach > 0 && d > light.reach) continue;
          x /= d; y /= d; z /= d;
          if (light.decay > 0) k = 1 / Math.max(d ** light.decay, 0.5);
          if (light.reach > 0) k *= (1 - (d / light.reach) ** 4) ** 2;
          if (k * (light.r + light.g + light.b) < 0.01) continue;
        }
        L.push(...turn(x, y, z), light.r * k, light.g * k, light.b * k);
      }
      for (const { sky, ground: low, up } of this.hemis) {
        // Half of both everywhere, and the difference by the way a side faces.
        ar += (sky.r + low.r) / 2; ag += (sky.g + low.g) / 2; ab += (sky.b + low.b) / 2;
        const [x, y, z] = turn(up.x, up.y, up.z);
        L.push(x, y, z, (sky.r - low.r) / 2, (sky.g - low.g) / 2, (sky.b - low.b) / 2);
      }
    }

    const m = this.full.multiplyMatrices(this.seen, world).elements;
    const { points, index, normals } = faces;
    const count = points.length;
    if (this.at.length < count) this.at = new Float32Array(count * 2);
    const at = this.at;
    const halfW = width / 2, halfH = height / 2;
    for (let i = 0; i < count; i += 3) {
      const x = points[i], y = points[i + 1], z = points[i + 2];
      const pw = m[3] * x + m[7] * y + m[11] * z + m[15];
      // Behind the eye x and y stay as they are before the division, for the cut below.
      const px = m[0] * x + m[4] * y + m[8] * z + m[12], py = m[1] * x + m[5] * y + m[9] * z + m[13];
      if (pw > NEAR_W) { const o = 1 / pw; at[i] = (px * o + 1) * halfW; at[i + 1] = (1 - py * o) * halfH; at[i + 2] = o; }
      else { at[i] = px; at[i + 1] = py; at[i + 2] = pw > 0 ? -1e-6 : pw - 1e-6; }
    }
    // What asks to be seen through everything is as near as can be.
    if (!material.depthTest) for (let i = 2; i < count; i += 3) if (at[i] > 0) at[i] *= ON_TOP;
    // Pulled towards the eye, as what lies flat on the ground asks to be.
    if (material.polygonOffset && material.polygonOffsetFactor < 0) {
      const nearer = 1 + Math.min(0.02, -material.polygonOffsetFactor * 0.002);
      for (let i = 2; i < count; i += 3) if (at[i] > 0) at[i] *= nearer;
    }
    const mirrored = world.determinant() < 0;
    const side = material.side === THREE.DoubleSide ? 0 : (material.side === THREE.BackSide) !== mirrored ? -1 : 1;
    const fog = this.fog && (plain as THREE.Material & { fog?: boolean }).fog !== false && !uniforms ? this.fog : null;
    // The planet's own surface, not the crater and the beds that are drawn in its openings.
    const defines = (material as THREE.ShaderMaterial).defines;
    const whole = earth && !defines?.CRATER_PATCH && !defines?.POND_PATCH;
    if (whole) this.openings.read(uniforms!, (faces.corners / 3) | 0);
    const last = Math.min(to, faces.corners);
    stats.drawn++;
    stats.faces += (last - from) / 3;
    for (let c = from; c + 2 < last; c += 3) {
      const ia = (index ? index[c] : c) * 3, ib = (index ? index[c + 1] : c + 1) * 3, ic = (index ? index[c + 2] : c + 2) * 3;
      const aw = at[ia + 2], bw = at[ib + 2], cw = at[ic + 2];
      const behind = (aw <= 0 ? 1 : 0) + (bw <= 0 ? 1 : 0) + (cw <= 0 ? 1 : 0);
      if (behind === 3) continue;
      const ax = at[ia], ay = at[ia + 1], bx = at[ib], by = at[ib + 1], cx = at[ic], cy = at[ic + 1];
      let facing = 0;
      if (behind === 0) {
        if ((ax < 0 && bx < 0 && cx < 0) || (ay < 0 && by < 0 && cy < 0) || (ax > width && bx > width && cx > width) || (ay > height && by > height && cy > height)) continue;
        // y runs down here, so a side that faces the eye has a negative one.
        facing = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (facing === 0 || (side === 1 && facing > 0) || (side === -1 && facing < 0)) continue;
      }
      stats.considered++;
      const t = (c / 3) | 0;
      let nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2];
      if (behind === 0 ? facing > 0 !== mirrored : false) { nx = -nx; ny = -ny; nz = -nz; }
      let fr = r, fg = g, fb = b;
      if (picture && behind && mean) { fr *= mean[0]; fg *= mean[1]; fb *= mean[2]; }
      if (painted) { fr *= painted[t * 3]; fg *= painted[t * 3 + 1]; fb *= painted[t * 3 + 2]; }
      if (lit) {
        let lr = ar, lg = ag, lb = ab;
        for (let k = 0; k < L.length; k += 6) {
          const d = nx * L[k] + ny * L[k + 1] + nz * L[k + 2];
          if (d > 0) { lr += L[k + 3] * d; lg += L[k + 4] * d; lb += L[k + 5] * d; }
        }
        fr = fr * lr + er; fg = fg * lg + eg; fb = fb * lb + eb;
      }
      if (fog) {
        const d = 1 / Math.max(aw, bw, cw, 1e-6);
        const k = fog.density > 0 ? 1 - Math.exp(-((fog.density * d) ** 2)) : Math.min(1, Math.max(0, (d - fog.near) / (fog.far - fog.near)));
        fr += (fog.r - fr) * k; fg += (fog.g - fg) * k; fb += (fog.b - fb) * k;
      }
      // The ground's shader works in the colours of the screen; everything else in light.
      const rgba = hole ? 0 : whole && behind === 0 && facing > 0 !== mirrored ? UNDERGROUND : ground ? pack(byte(fr), byte(fg), byte(fb))
        : material.toneMapped === false ? pack(display(fr), display(fg), display(fb)) : film(fr, fg, fb);
      const open = whole && this.openings.touches(t, points, ia, ib, ic) ? this.openings.at : null;
      const dirt = earth && rgba !== UNDERGROUND && (behind > 0 || Math.max(aw, bw, cw) > PATTERN_W) && painted![t * 3 + 1] > painted![t * 3 + 2] ? this.bare(uniforms!, fg, painted![t * 3 + 1]) : null;
      if ((dirt || open) && behind === 0) {
        raster.ground([ax, ay, aw, bx, by, bw, cx, cy, cw],
          [points[ia], points[ia + 1], points[ia + 2], points[ib], points[ib + 1], points[ib + 2], points[ic], points[ic + 1], points[ic + 2]],
          rgba & 255, (rgba >>> 8) & 255, (rgba >>> 16) & 255, dirt, open);
      } else if (picture && behind === 0 && uv && plain.map) {
        const { repeat, offset, flipY } = plain.map;
        const at2: number[] = [];
        for (const i of [ia / 3, ib / 3, ic / 3]) {
          const v = uv.getY(i) * repeat.y + offset.y;
          at2.push((uv.getX(i) * repeat.x + offset.x) * picture.width, (flipY ? 1 - v : v) * picture.height);
        }
        // The light on it, in the colours of the screen.
        raster.picture([ax, ay, aw, bx, by, bw, cx, cy, cw], at2, picture, rgba & 255, (rgba >>> 8) & 255, (rgba >>> 16) & 255);
      } else if (behind === 0) raster.fill(ax, ay, aw, bx, by, bw, cx, cy, cw, rgba, alpha);
      else this.cut(points, m, ia, ib, ic, side, rgba, alpha, dirt, open);
    }
  }

  /** Bare earth between the grass, in the light that falls there. */
  private bare(u: Uniforms, lit: number, plain: number): number[] {
    const shore = u.uColShore.value as THREE.Vector3 & THREE.Color;
    const k = (255 * lit) / Math.max(plain, 1e-3);
    return shore.isColor ? [shore.r * k, shore.g * k, shore.b * k] : [shore.x * k, shore.y * k, shore.z * k];
  }

  /** Letters, set on the finished picture where they stand in the world, unless something is in front of them. */
  private text(words: Words) {
    const { paper, width, height } = this;
    if (!paper || !words.text.trim()) return;
    const m = this.full.multiplyMatrices(this.seen, words.matrixWorld).elements;
    const w = m[15];
    if (w <= NEAR_W) return;
    const x = (m[12] / w + 1) * 0.5 * width, y = (1 - m[13] / w) * 0.5 * height;
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    // One metre to the right and one up, on the screen.
    const rx = ((m[0] - (m[12] / w) * m[3]) / w) * 0.5 * width, ry = (-(m[1] - (m[13] / w) * m[3]) / w) * 0.5 * height;
    const ux = ((m[4] - (m[12] / w) * m[7]) / w) * 0.5 * width, uy = (-(m[5] - (m[13] / w) * m[7]) / w) * 0.5 * height;
    // From behind the letters would run backwards, and there the board they are on covers them.
    if (rx * uy - ry * ux >= 0) return;
    const size = words.fontSize || 0.1;
    if (Math.hypot(ux, uy) * size < 4) return;
    if (this.raster.depth[(y | 0) * width + (x | 0)] > (1 / w) * 1.02) return;
    const GRAIN = 32;
    const s = size / GRAIN;
    paper.save();
    paper.setTransform(rx * s, ry * s, -ux * s, -uy * s, x, y);
    paper.font = `600 ${GRAIN}px sans-serif`;
    paper.textAlign = words.anchorX === 'center' || words.anchorX === 'right' ? words.anchorX : 'left';
    paper.textBaseline = words.anchorY === 'middle' ? 'middle' : words.anchorY === 'bottom' || words.anchorY === 'bottom-baseline' ? 'bottom' : 'top';
    const css = (c: THREE.ColorRepresentation | null | undefined, or: string) => (c === null || c === undefined ? or : `#${new THREE.Color(c).getHexString()}`);
    if (words.outlineWidth) {
      paper.lineWidth = GRAIN * 0.18;
      paper.lineJoin = 'round';
      paper.strokeStyle = css(words.outlineColor, '#000');
      paper.strokeText(words.text, 0, 0);
    }
    paper.fillStyle = css(words.color, '#fff');
    paper.fillText(words.text, 0, 0);
    paper.restore();
  }

  /** A triangle that reaches behind the eye, cut off just in front of it. */
  private cut(points: Float32Array, m: number[], ia: number, ib: number, ic: number, side: number, rgba: number, alpha: number, dirt: number[] | null, open: Openings['at'] | null) {
    const { width, height } = this.raster;
    const inside: number[] = [];
    const place: number[] = [];
    const corner = [ia, ib, ic].map((i) => {
      const x = points[i], y = points[i + 1], z = points[i + 2];
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[3] * x + m[7] * y + m[11] * z + m[15], x, y, z];
    });
    for (let i = 0; i < 3; i++) {
      const a = corner[i], b = corner[(i + 1) % 3];
      if (a[2] > NEAR_W) { inside.push(a[0], a[1], a[2]); place.push(a[3], a[4], a[5]); }
      if ((a[2] > NEAR_W) !== (b[2] > NEAR_W)) {
        const k = (NEAR_W - a[2]) / (b[2] - a[2]);
        inside.push(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, NEAR_W);
        place.push(a[3] + (b[3] - a[3]) * k, a[4] + (b[4] - a[4]) * k, a[5] + (b[5] - a[5]) * k);
      }
    }
    const n = inside.length / 3;
    if (n < 3) return;
    for (let i = 0; i < n; i++) {
      const o = 1 / inside[i * 3 + 2];
      inside[i * 3] = (inside[i * 3] * o + 1) * width / 2;
      inside[i * 3 + 1] = (1 - inside[i * 3 + 1] * o) * height / 2;
      inside[i * 3 + 2] = o;
    }
    const facing = (inside[3] - inside[0]) * (inside[7] - inside[1]) - (inside[6] - inside[0]) * (inside[4] - inside[1]);
    if ((side === 1 && facing > 0) || (side === -1 && facing < 0)) return;
    for (let i = 1; i + 1 < n; i++) {
      if (dirt || open) {
        const fan = (from: number[]) => [...from.slice(0, 3), ...from.slice(i * 3, i * 3 + 6)];
        this.raster.ground(fan(inside), fan(place), rgba & 255, (rgba >>> 8) & 255, (rgba >>> 16) & 255, dirt, open);
        continue;
      }
      this.raster.fill(inside[0], inside[1], inside[2], inside[i * 3], inside[i * 3 + 1], inside[i * 3 + 2], inside[i * 3 + 3], inside[i * 3 + 4], inside[i * 3 + 5], rgba, alpha);
    }
  }
}
