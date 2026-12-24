/** How large and in what colour a body is drawn. Drawing only: the kernel never reads this. */
import { Color } from 'three';
import { DISPLAY_MAX_M, DISPLAY_MIN_M } from './constants';
import { D_CHEM, D_HET, D_LIGHT } from './model';
import { T_HUE, T_LIGHTNESS, T_SATURATION } from './traits';

/** Displayed radius (m) of a cell from its mass axis and how full of energy it is. */
export function displayRadius(mass: number, fullness: number): number {
  return (DISPLAY_MIN_M + (DISPLAY_MAX_M - DISPLAY_MIN_M) * Math.sqrt(mass)) * (0.8 + 0.3 * fullness);
}

/** The colour a body inherits, from its looks at `t[off…]`. */
export function ownColor(out: Color, t: ArrayLike<number>, off: number): Color {
  return out.setHSL(t[off + T_HUE], 0.1 + 0.8 * t[off + T_SATURATION], 0.2 + 0.55 * t[off + T_LIGHTNESS]);
}

/** Colour of a body in the sea: what it lives on (light green, chemicals amber, others magenta), and its own. */
export function seaColor(out: Color, d: ArrayLike<number>, o: number, own: Color): Color {
  const sP = d[o + D_LIGHT], sC = d[o + D_CHEM], sH = d[o + D_HET];
  const sum = sP + sC + sH + 1e-6;
  return out.setRGB(
    (0.25 * sP + 0.95 * sC + 0.9 * sH) / sum,
    (0.85 * sP + 0.62 * sC + 0.2 * sH) / sum,
    (0.35 * sP + 0.18 * sC + 0.75 * sH) / sum,
  ).lerp(own, 0.5);
}
