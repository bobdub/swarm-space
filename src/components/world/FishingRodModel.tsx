/**
 * FishingRodModel — the Fishing Rod's shape, tip along +Y with the hand at
 * the origin: held over the water (`HeldToolMesh`) and stood on the pond's
 * rack (`PondRodRack`).
 */
const LENGTH = 1.7;
/** How far the butt reaches below the hand, and the tip above it (m). */
export const ROD_BUTT_M = 0.3;
export const ROD_TIP_M = LENGTH - 0.25;

export function FishingRodModel() {
  return (
    <>
      <mesh position={[0, LENGTH / 2 - 0.25, 0]} castShadow>
        <cylinderGeometry args={[0.006, 0.018, LENGTH, 8]} />
        <meshStandardMaterial color="#b98a4a" roughness={0.7} />
      </mesh>
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[0.024, 0.026, 0.24, 10]} />
        <meshStandardMaterial color="#5a3a22" roughness={0.9} />
      </mesh>
      <mesh position={[0, -0.02, 0.04]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.035, 0.035, 0.03, 14]} />
        <meshStandardMaterial color="#8d949c" metalness={0.7} roughness={0.35} />
      </mesh>
    </>
  );
}
