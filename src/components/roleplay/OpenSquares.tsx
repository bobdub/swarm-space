import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import danger from '@/assets/roleplay/danger.svg';
import gold from '@/assets/roleplay/gold.svg';
import key from '@/assets/roleplay/key.svg';
import shards from '@/assets/roleplay/shards.svg';
import tobacco from '@/assets/roleplay/tobacco.svg';
import vault from '@/assets/roleplay/vault.svg';
import water from '@/assets/roleplay/water.svg';
import { openSquares, type Find, type Opened, type Square } from '@/lib/roleplay/squares';
import { pictureGeometry, squareGeometry } from './squareShapes';

/** The picture of each find, and the ground it lies on. Water covers its whole square. */
const LOOKS: Record<Find['found'], { picture: string; ground: string | null }> = {
  empty: { picture: water, ground: null },
  danger: { picture: danger, ground: '#7f1d1d' },
  gold: { picture: gold, ground: '#5b3a0a' },
  shards: { picture: shards, ground: '#3b1d6e' },
  tobacco: { picture: tobacco, ground: '#14432a' },
  key: { picture: key, ground: '#3f3a36' },
  vault: { picture: vault, ground: '#0f4f45' },
};

/** Every square already unlocked, showing what was on it. */
export function OpenSquares({ opened }: { opened: Opened }) {
  const squares = useMemo(() => openSquares(opened), [opened]);
  return (
    <>
      {(Object.keys(LOOKS) as Array<Find['found']>).map((found) => {
        const alike = squares.filter((s) => s.found === found);
        return alike.length > 0 && <Alike key={found} found={found} squares={alike} />;
      })}
    </>
  );
}

/** The squares with one kind of find, drawn together. */
function Alike({ found, squares }: { found: Find['found']; squares: Square[] }) {
  const { invalidate } = useThree();
  const { picture, ground } = LOOKS[found];
  const texture = useMemo(() => {
    const loaded = new THREE.TextureLoader().load(picture, () => invalidate());
    loaded.colorSpace = THREE.SRGBColorSpace;
    loaded.anisotropy = 4;
    return loaded;
  }, [picture, invalidate]);
  useEffect(() => () => texture.dispose(), [texture]);
  const [tiles, pictures] = useMemo(() => {
    const joined = (parts: THREE.BufferGeometry[]) => { const all = mergeGeometries(parts); parts.forEach((p) => p.dispose()); return all; };
    return [joined(squares.map((s) => squareGeometry(s, 1.001))), ground ? joined(squares.map(pictureGeometry)) : null];
  }, [squares, ground]);
  useEffect(() => {
    invalidate();
    return () => { tiles.dispose(); pictures?.dispose(); invalidate(); };
  }, [tiles, pictures, invalidate]);
  // Under everything else see-through on the globe: the ground, then a danger's red, then the pictures.
  return (
    <>
      <mesh geometry={tiles} raycast={() => null} renderOrder={-3}>
        <meshBasicMaterial map={ground ? null : texture} color={ground ?? '#ffffff'} transparent opacity={0.9} depthWrite={false} toneMapped={false} />
      </mesh>
      {pictures && (
        <mesh geometry={pictures} raycast={() => null} renderOrder={-1}>
          <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </>
  );
}
