/**
 * shaderQueue — graphics programs are built a few at a time, never all in one frame.
 *
 * three.js builds the program of a material when something wearing it is first drawn, and then waits for it. On entering
 * the Brain that was every material at once: one frame that took seconds, in which the page answered nothing. Firefox
 * calls that "this page is slowing down Firefox". Here a frame builds programs until `BUDGET_MS` is spent, and whatever
 * still waits for its own is left out of the picture until a later frame: the world appears piece by piece instead.
 *
 * Nothing but the drawing knows of this. What is left out is only put on no layer while the frame is drawn, so it is
 * there for physics, clicks and everything else, and its children are still drawn.
 *
 * The same pass leaves out what nobody can see (`sight.ts`): what the planet hides, and what is too small from here. The
 * programs of those, and of what is beside or behind the camera, are built only once nothing in view waits for its own.
 */
import * as THREE from 'three';
import { Sight, type Globe } from './sight';

/** Time a frame may spend on building programs (ms). It always builds at least one. */
export const BUDGET_MS = 24;

type Drawn = THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
type Program = { getUniforms(): unknown };
/** What three keeps about a material: one program for each way it is drawn. */
type Kept = { programs?: Map<string, Program> };

const materialsOf = (object: Drawn): THREE.Material[] => (!object.material ? [] : Array.isArray(object.material) ? object.material : [object.material]);

const queues = new WeakMap<THREE.WebGLRenderer, ShaderQueue>();

class ShaderQueue {
  /** Materials that have their programs: on the screen, and in a picture such as the water mirror, which takes others. */
  private readonly ready = { screen: new WeakSet<THREE.Material>(), picture: new WeakSet<THREE.Material>() };
  private later: Drawn[] = [];
  /** What is in `later` because a camera passed it by, so that it is put there once. */
  private readonly noted = new WeakSet<THREE.Object3D>();
  private readonly sight = new Sight();
  private readonly size = new THREE.Vector2();

  constructor(private readonly gl: THREE.WebGLRenderer, private readonly globe: () => Globe | null, private readonly now: () => number) {
    const draw = gl.render.bind(gl);
    gl.render = (scene, camera) => {
      // Where things are now, not where they were drawn last. three need not work it out a second time.
      const moves = scene.matrixWorldAutoUpdate;
      if (moves) scene.updateMatrixWorld();
      if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
      const held = this.hold(scene, camera);
      scene.matrixWorldAutoUpdate = false;
      try { draw(scene, camera); } finally {
        scene.matrixWorldAutoUpdate = moves;
        for (const [object, mask] of held) object.layers.mask = mask;
      }
    };
  }

  /** Have the programs of these ready before they are first seen, once nothing in view waits. */
  prepare(root: THREE.Object3D): void { root.traverse((object) => { if ((object as Drawn).material) this.later.push(object); }); }

  /** Build what the budget allows, and take the rest and what can't be seen off its layers. Returns what was taken, with the layers it had. */
  private hold(scene: THREE.Object3D, camera: THREE.Camera): [THREE.Object3D, number][] {
    const target = this.gl.getRenderTarget();
    const onScreen = target === null;
    this.sight.aim(camera, target ? target.height : this.gl.getDrawingBufferSize(this.size).y, this.globe());
    const ready = onScreen ? this.ready.screen : this.ready.picture;
    const held: [THREE.Object3D, number][] = [];
    const began = this.now();
    let built = false;
    let waits = false;
    const mayBuild = () => !built || this.now() - began < BUDGET_MS;
    const build = (object: Drawn) => {
      built = true;
      this.build(object, camera, scene);
      for (const material of materialsOf(object)) ready.add(material);
    };
    const visit = (object: Drawn) => {
      if (!object.visible) return;
      if (object.material && object.layers.test(camera.layers)) {
        const unseen = this.sight.hides(object);
        let leaveOut = unseen;
        if (!materialsOf(object).every((m) => ready.has(m))) {
          if (unseen || !this.sight.faces(object)) {
            if (onScreen && !this.noted.has(object)) { this.noted.add(object); this.later.push(object); }
          } else if (mayBuild()) build(object);
          else leaveOut = waits = true;
        }
        if (leaveOut) { held.push([object, object.layers.mask]); object.layers.mask = 0; }
      }
      for (const child of object.children) visit(child);
    };
    visit(scene);
    while (onScreen && !waits && this.later.length > 0 && mayBuild()) {
      const next = this.later.shift()!;
      if (!materialsOf(next).every((m) => ready.has(m))) build(next);
    }
    return held;
  }

  /** Build the programs of one object, without its children, in the lights of the scene, and wait for them. */
  private build(object: Drawn, camera: THREE.Camera, scene: THREE.Object3D): void {
    try {
      const alone = { traverse: (see: (o: THREE.Object3D) => void) => see(object), traverseVisible: () => {} } as unknown as THREE.Object3D;
      this.gl.compile(alone, camera, scene as THREE.Scene);
      // Asking for the uniforms is what waits, and what three would do at the first draw.
      for (const material of materialsOf(object)) {
        for (const program of (this.gl.properties.get(material) as Kept).programs?.values() ?? []) program.getUniforms();
      }
    } catch { /* three builds it again when it draws it, and says what is wrong */ }
  }
}

/** Let this renderer build its programs a few a frame, and pass over what `globe` hides. Once for each renderer; the one without WebGL has none to build. */
export function queueShaders(gl: THREE.WebGLRenderer, globe: () => Globe | null = () => null, now: () => number = () => performance.now()): void {
  if (!queues.has(gl) && !('isSoftRenderer' in gl)) queues.set(gl, new ShaderQueue(gl, globe, now));
}

/** Have the programs of everything under `root` built before it is first seen. */
export function prepareShaders(gl: THREE.WebGLRenderer, root: THREE.Object3D): void { queues.get(gl)?.prepare(root); }
