/**
 * Keeps 3D scenes working when a dev tool tags every JSX element.
 *
 * Some preview environments (the Lovable editor preview among them) add
 * source-location attributes such as `data-tsd-source` or `data-lov-id` to
 * every JSX element, including react-three-fiber's `<mesh>`, `<group>` and
 * materials. R3F reads a dashed prop as a path into the object
 * (`data-tsd-source` -> `object.data.tsd.source`), and three.js objects have
 * no `data`, so creating the first element threw
 * "can't access property 'tsd' of undefined" and the whole Brain screen
 * failed to open.
 *
 * Here every three.js class R3F builds gets a hidden `data` that swallows
 * any such path: reads return the sink again, and R3F's final `set()` call
 * does nothing. A class that really stores `data` (or code that assigns it)
 * still gets a plain own property on assignment, so nothing real is shadowed.
 */
import * as THREE from 'three';

type Sink = ((...args: unknown[]) => void) & Record<string, unknown>;

const sink: Sink = new Proxy(function devAttributeSink() { /* no-op */ } as Sink, {
  get: (_target, key) => {
    if (key === Symbol.toPrimitive) return () => '';
    if (key === 'toString' || key === 'valueOf') return () => '';
    if (key === 'isColor' || key === 'copy' || key === 'setScalar') return undefined;
    return sink;
  },
  set: () => true,
  apply: () => undefined,
});

export function isDevAttributeSink(value: unknown): boolean {
  return value === sink;
}

const SHIELDED = [
  THREE.Object3D,
  THREE.Material,
  THREE.BufferGeometry,
  THREE.BufferAttribute,
  THREE.Texture,
  THREE.Fog,
  THREE.FogExp2,
  THREE.Color,
] as const;

let installed = false;

export function installDevAttributeShield(): void {
  if (installed) return;
  installed = true;
  for (const ctor of SHIELDED) {
    const proto = ctor.prototype as object;
    if (Object.prototype.hasOwnProperty.call(proto, 'data')) continue;
    Object.defineProperty(proto, 'data', {
      configurable: true,
      enumerable: false,
      get() { return sink; },
      set(value: unknown) {
        Object.defineProperty(this, 'data', { value, writable: true, configurable: true, enumerable: true });
      },
    });
  }
}

installDevAttributeShield();
