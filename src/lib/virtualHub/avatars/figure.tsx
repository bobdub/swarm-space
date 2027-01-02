import type { JSX } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { AvatarRenderProps } from "../avatars";
import { limbBetween } from "./raven";

/**
 * People are built from many small parts (buttons, lapels, a hat's trim), so
 * their parts are joined into one mesh for each finish. A whole person costs
 * three draws, and everyone wearing the same form shares the same geometry.
 */
export type Vec3 = [number, number, number];

/** cloth: matt, in its own colour. metal: shiny, in its own colour. tint: takes the wearer's colour. */
export type Finish = "cloth" | "metal" | "tint";

export interface Part {
  geometry: THREE.BufferGeometry;
  finish: Finish;
  color: string;
}

interface Pose {
  at?: Vec3;
  turn?: Vec3;
  size?: Vec3;
}

/** One part, put in its place. Rotation is Euler XYZ, as on a mesh. */
export function part(geometry: THREE.BufferGeometry, color: string, pose: Pose = {}, finish: Finish = "cloth"): Part {
  const { at = [0, 0, 0], turn = [0, 0, 0], size = [1, 1, 1] } = pose;
  geometry.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)),
    new THREE.Vector3(...size),
  ));
  return { geometry, finish, color };
}

export function ball(at: Vec3, radius: number, color: string, size: Vec3 = [1, 1, 1], finish: Finish = "cloth", turn?: Vec3): Part {
  return part(new THREE.SphereGeometry(radius, 20, 14), color, { at, size, turn }, finish);
}

/** A rounded rod from one point to another. */
export function rod(from: Vec3, to: Vec3, radius: number, color: string, finish: Finish = "cloth"): Part {
  const limb = limbBetween(from, to, radius);
  return part(new THREE.CapsuleGeometry(radius, limb.length, 5, 12), color, { at: limb.position, turn: limb.rotation }, finish);
}

/** A cord that bends smoothly through the points. */
export function cord(points: Vec3[], radius: number, color: string, finish: Finish = "cloth", closed = false): Part {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed);
  return part(new THREE.TubeGeometry(curve, points.length * 6, radius, 6, closed), color, {}, finish);
}

/** [radius, height] from the hem up. */
export type Profile = [number, number][];

/** Turned cloth: `gap` radians stay open at the front (+Z), `depth` flattens it front to back and `forward` shifts it ahead, clear of a coat's back. */
export function garment(profile: Profile, color: string, { gap = 0, depth = 1, forward = 0, finish = "cloth" as Finish } = {}): Part {
  const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return part(new THREE.LatheGeometry(points, 28, gap / 2, Math.PI * 2 - gap), color, { at: [0, 0, forward], size: [1, 1, depth] }, finish);
}

/** The two front edges of a garment with that gap, for lapels and braid. */
export function garmentEdges(profile: Profile, gap: number, depth: number, radius: number, color: string, finish: Finish = "cloth"): Part[] {
  return [-1, 1].map((side) => cord(
    profile.map(([r, y]): Vec3 => [side * r * Math.sin(gap / 2), y, r * Math.cos(gap / 2) * depth]),
    radius, color, finish,
  ));
}

export type Figure = Partial<Record<Finish, THREE.BufferGeometry>>;

/** Join the parts, one geometry for each finish, with each part's colour on its vertices. */
export function joinParts(parts: Part[]): Figure {
  const figure: Figure = {};
  for (const finish of ["cloth", "metal", "tint"] as const) {
    const ready = parts.filter((p) => p.finish === finish).map(({ geometry, color }) => {
      geometry.deleteAttribute("uv");
      const { r, g, b } = new THREE.Color(color);
      const count = geometry.getAttribute("position").count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) colors.set([r, g, b], i * 3);
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      return geometry;
    });
    if (ready.length === 0) continue;
    const joined = mergeGeometries(ready);
    if (!joined) throw new Error(`The ${finish} parts of an avatar could not be joined`);
    ready.forEach((g) => g.dispose());
    figure[finish] = joined;
  }
  return figure;
}

/** Build on first use and keep: the parts never change. */
export function figureOf(build: () => Part[]): () => Figure {
  let figure: Figure | null = null;
  return () => (figure ??= joinParts(build()));
}

export function FigureMesh({ figure, scale = 1, color }: AvatarRenderProps & { figure: Figure }): JSX.Element {
  return (
    <group scale={scale}>
      {figure.cloth && (
        <mesh geometry={figure.cloth} castShadow>
          <meshStandardMaterial vertexColors roughness={0.7} side={THREE.DoubleSide} />
        </mesh>
      )}
      {figure.metal && (
        <mesh geometry={figure.metal} castShadow>
          <meshStandardMaterial vertexColors roughness={0.25} metalness={0.35} side={THREE.DoubleSide} />
        </mesh>
      )}
      {figure.tint && (
        <mesh geometry={figure.tint} castShadow>
          <meshStandardMaterial color={color} roughness={0.6} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

/** People stand taller than the animals, so the picker shows them a little smaller to fit the hat in. */
export const PERSON_PREVIEW_SCALE = 0.76;
