/**
 * GaugeBoard — her air, power and heat on a lit board on the bridge, across
 * the galley door from the clock. It reads the same for everyone aboard. When
 * the power is gone the ship's lamps burn low (`lamps`, read by her material).
 */
import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { getRaven } from '@/lib/raven/ship/flight';
import { GAUGE_BOARD } from '@/lib/raven/ship/shipLayout';
import { SUPPLIES, SUPPLY_LOW } from '@/lib/raven/ship/supplies';
import { canvasTexture } from './RavenShip';

/** Share of the lamps' light, for the ship's shader. */
export const lamps = { value: 1 };
const DARK = 0.25;
const LOOK_S = 1;

const W = 512;
const H = 388;
function draw(g: CanvasRenderingContext2D, levels: readonly number[]) {
  g.fillStyle = '#170f08';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';
  SUPPLIES.forEach((s, i) => {
    const y = 68 + i * 126;
    const low = levels[i] <= SUPPLY_LOW;
    g.fillStyle = '#ffc56a';
    g.font = '600 50px system-ui, sans-serif';
    g.textAlign = 'left';
    g.fillText(s.name, 30, y - 18);
    g.textAlign = 'right';
    g.fillStyle = low ? '#ff7a5c' : '#ffc56a';
    g.fillText(levels[i] === 0 ? 'EMPTY' : `${Math.ceil(levels[i] * 100)}%`, W - 30, y - 18);
    g.fillStyle = '#4a3a20';
    g.fillRect(30, y + 18, W - 60, 24);
    g.fillStyle = low ? '#ff7a5c' : '#5fe08a';
    g.fillRect(30, y + 18, (W - 60) * levels[i], 24);
  });
}

export function GaugeBoard() {
  const map = useMemo(() => canvasTexture(W, H, (g) => draw(g, [1, 1, 1])), []);
  const seen = useMemo(() => ({ next: 0, shown: '' }), []);
  useEffect(() => () => { map?.dispose(); lamps.value = 1; }, [map]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const raven = getRaven();
    if (!raven || t < seen.next) return;
    seen.next = t + LOOK_S;
    const levels = SUPPLIES.map((s) => raven.level(s.id));
    lamps.value = levels[SUPPLIES.findIndex((s) => s.id === 'power')] === 0 ? DARK : 1;
    const shown = levels.map((l) => Math.ceil(l * 100)).join();
    const g = (map?.image as HTMLCanvasElement | undefined)?.getContext('2d');
    if (!map || !g || shown === seen.shown) return;
    seen.shown = shown;
    draw(g, levels);
    map.needsUpdate = true;
  });
  return (
    <mesh position={[GAUGE_BOARD.x, GAUGE_BOARD.y, GAUGE_BOARD.z]} rotation-y={Math.PI} name="gauge-board">
      <planeGeometry args={[GAUGE_BOARD.width, GAUGE_BOARD.height]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </mesh>
  );
}
