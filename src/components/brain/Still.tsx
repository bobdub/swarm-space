/**
 * Still: things that stand still, drawn as a few meshes instead of hundreds.
 *
 * Every mesh costs a draw call, and every draw call costs the page time
 * however small the mesh. Wrap what never moves in `<Still>`, and everything
 * `<Still>` under one `<StillYard>` is joined into one mesh per kind of
 * surface. The parts stay in the scene, hidden, for React to change as usual;
 * the joined mesh stands in for them only once it has really been drawn, so
 * nothing blinks.
 *
 * What may go in a `Still`: meshes that don't move against the other parts of
 * the yard (the whole yard may ride the planet), and whose components never
 * change what they draw by themselves. Name what they do depend on in `of`:
 * when it changes, the parts are shown again and joined anew. Anything with a
 * picture on it, glass, instances, lights and text are left as they are.
 *
 * Without WebGL nothing is joined: that renderer pays by the triangle, and
 * small parts are what it can leave out.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Joiner } from '@/lib/brain/stillParts';

const Yard = createContext<Joiner | null>(null);

export function StillYard({ children }: { children: ReactNode }) {
  const soft = useThree(({ gl }) => 'isSoftRenderer' in gl);
  const joiner = useMemo(() => (soft ? null : new Joiner()), [soft]);
  useFrame(() => joiner?.frame());
  useEffect(() => () => joiner?.clear(), [joiner]);
  return <Yard.Provider value={joiner}>{children}</Yard.Provider>;
}

export function Still({ of = '', children }: { of?: unknown; children: ReactNode }) {
  const joiner = useContext(Yard);
  const ref = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const group = ref.current;
    if (!joiner || !group) return;
    joiner.add(group);
    return () => joiner.remove(group);
  }, [joiner, of]);
  return <group ref={ref}>{children}</group>;
}
