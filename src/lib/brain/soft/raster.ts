/** Smooth noise from 0 to 1 over a grid of whole numbers. */
export function cell(x: number, y: number, z: number): number {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  let u = x - X, v = y - Y, w = z - Z;
  u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); w *= w * (3 - 2 * w);
  const h = (Math.imul(X, 374761393) + Math.imul(Y, 668265263) + Math.imul(Z, 2147483647 - 1274126177)) | 0;
  const at = (n: number) => { n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const DX = 374761393, DY = 668265263, DZ = 2147483647 - 1274126177;
  const a = at(h), b = at((h + DX) | 0), c = at((h + DY) | 0), d = at((h + DX + DY) | 0);
  const e = at((h + DZ) | 0), f = at((h + DX + DZ) | 0), g = at((h + DY + DZ) | 0), i = at((h + DX + DY + DZ) | 0);
  const near = a + (b - a) * u + (c + (d - c) * u - a - (b - a) * u) * v;
  const far = e + (f - e) * u + (g + (i - g) * u - e - (f - e) * u) * v;
  return near + (far - near) * w;
}

/**
 * Fills triangles with the processor: one colour for each, a depth for every point.
 *
 * Points on the screen come as x, y in pixels and 1/w. 1/w runs straight across a triangle on the screen, so it can be
 * stepped along a row, and the nearer point has the larger one.
 */
export class Raster {
  width = 0;
  height = 0;
  /** Little-endian RGBA, as ImageData keeps it. */
  colour = new Uint32Array(0);
  depth = new Float32Array(0);
  image: ImageData | null = null;
  triangles = 0;

  resize(width: number, height: number) {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const bytes = new ArrayBuffer(width * height * 4);
    this.colour = new Uint32Array(bytes);
    this.depth = new Float32Array(width * height);
    this.image = typeof ImageData === 'undefined' ? null : new ImageData(new Uint8ClampedArray(bytes), width, height);
  }

  clear(rgba: number) {
    this.colour.fill(rgba);
    this.depth.fill(0);
    this.triangles = 0;
  }

  /** `alpha` below 1 mixes with what is there, and leaves the depth alone. */
  fill(
    ax: number, ay: number, aw: number,
    bx: number, by: number, bw: number,
    cx: number, cy: number, cw: number,
    rgba: number, alpha: number,
  ) {
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) return;
    let t: number;
    // By height, the top one first.
    if (by < ay) { t = ax; ax = bx; bx = t; t = ay; ay = by; by = t; t = aw; aw = bw; bw = t; }
    if (cy < ay) { t = ax; ax = cx; cx = t; t = ay; ay = cy; cy = t; t = aw; aw = cw; cw = t; }
    if (cy < by) { t = bx; bx = cx; cx = t; t = by; by = cy; cy = t; t = bw; bw = cw; cw = t; }
    const { width, height, colour, depth } = this;
    const y0 = Math.max(0, Math.ceil(ay - 0.5));
    const y1 = Math.min(height - 1, Math.ceil(cy - 0.5) - 1);
    if (y0 > y1) return;
    const turned = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    const dwdx = ((bw - aw) * (cy - ay) - (cw - aw) * (by - ay)) / turned;
    const dwdy = ((cw - aw) * (bx - ax) - (bw - aw) * (cx - ax)) / turned;
    const long = (cx - ax) / (cy - ay);
    const upper = by > ay ? (bx - ax) / (by - ay) : 0;
    const lower = cy > by ? (cx - bx) / (cy - by) : 0;
    this.triangles++;
    const mix = alpha < 1;
    const a = (alpha * 256) | 0;
    const na = 256 - a;
    const rb = (rgba & 0xff00ff) * a;
    const g = ((rgba >>> 8) & 0xff) * a;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      const xl = ax + (py - ay) * long;
      const xs = py < by ? ax + (py - ay) * upper : bx + (py - by) * lower;
      let from = Math.ceil((xl < xs ? xl : xs) - 0.5);
      let to = Math.ceil((xl < xs ? xs : xl) - 0.5);
      if (from < 0) from = 0;
      if (to > width) to = width;
      if (from >= to) continue;
      let w = aw + (from + 0.5 - ax) * dwdx + (py - ay) * dwdy;
      const row = y * width;
      if (mix) {
        for (let i = row + from, end = row + to; i < end; i++, w += dwdx) {
          if (w > depth[i]) {
            const was = colour[i];
            const mrb = ((rb + (was & 0xff00ff) * na) >>> 8) & 0xff00ff;
            const mg = ((g + ((was >>> 8) & 0xff) * na) >>> 8) & 0xff;
            colour[i] = (0xff000000 | (mg << 8) | mrb) >>> 0;
          }
        }
      } else {
        for (let i = row + from, end = row + to; i < end; i++, w += dwdx) {
          if (w > depth[i]) { depth[i] = w; colour[i] = rgba; }
        }
      }
    }
  }

  /**
   * Ground close by, with grass and dirt on it. `place` holds the three corners in the ground's own metres, so the pattern
   * stays where it lies while the eye moves, and `r`, `g`, `b` is the plain colour, 0 to 255. Without `dirt` it has no pattern, and
   * nothing is drawn where `open` says the ground is cut away.
   */
  ground(corners: number[], place: number[], r: number, g: number, b: number, dirt: number[] | null, open: ((x: number, y: number, z: number) => boolean) | null = null) {
    const [ax, ay, aw, bx, by, bw, cx, cy, cw] = corners;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) return;
    const { width, colour, depth } = this;
    const stepX = (a: number, b: number, c: number) => ((b - a) * (cy - ay) - (c - a) * (by - ay)) / area;
    const stepY = (a: number, b: number, c: number) => ((c - a) * (bx - ax) - (b - a) * (cx - ax)) / area;
    const wx = stepX(aw, bw, cw), wy = stepY(aw, bw, cw);
    // Measured from the first corner: the ground's own numbers are too large to keep a hand's breadth apart in.
    const [ox, oy, oz] = place;
    const bpx = (place[3] - ox) * bw, bpy = (place[4] - oy) * bw, bpz = (place[5] - oz) * bw;
    const cpx = (place[6] - ox) * cw, cpy = (place[7] - oy) * cw, cpz = (place[8] - oz) * cw;
    const xx = stepX(0, bpx, cpx), xy = stepY(0, bpx, cpx), yx = stepX(0, bpy, cpy), yy = stepY(0, bpy, cpy), zx = stepX(0, bpz, cpz), zy = stepY(0, bpz, cpz);
    const plain = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    this.triangles++;
    for (let y = this.top(corners); y < this.bottom(corners); y++) {
      this.span(corners, y + 0.5);
      const dx = this.from + 0.5 - ax, dy = y + 0.5 - ay;
      let w = aw + dx * wx + dy * wy, px = dx * xx + dy * xy, py = dx * yx + dy * yy, pz = dx * zx + dy * zy;
      for (let i = y * width + this.from, end = y * width + this.to; i < end; i++, w += wx, px += xx, py += yx, pz += zx) {
        if (w <= depth[i]) continue;
        const o = 1 / w, X = px * o + ox, Y = py * o + oy, Z = pz * o + oz;
        if (open?.(X, Y, Z)) continue;
        depth[i] = w;
        // Past this the pattern is finer than the picture.
        if (!dirt || w < 0.016) { colour[i] = plain; continue; }
        const large = cell(X * 0.9, Y * 0.9, Z * 0.9), small = cell(X * 3.1, Y * 3.1, Z * 3.1);
        const fade = w > 0.05 ? 1 : (w - 0.016) / 0.034;
        const k = 1 + ((large * 0.5 + small * 0.5) - 0.5) * 0.7 * fade;
        const bare = large > 0.7 ? fade * Math.min(0.45, (large - 0.7) * 4) : 0;
        const R = (r + (dirt[0] - r) * bare) * k, G = (g + (dirt[1] - g) * bare) * k, B = (b + (dirt[2] - b) * bare) * k;
        colour[i] = (0xff000000 | ((B > 255 ? 255 : B) << 16) | ((G > 255 ? 255 : G) << 8) | (R > 255 ? 255 : R)) >>> 0;
      }
    }
  }

  /** A line one point wide, between two places on the picture. */
  line(ax: number, ay: number, aw: number, bx: number, by: number, bw: number, rgba: number, alpha: number) {
    const { width, height, colour, depth } = this;
    const dx = bx - ax, dy = by - ay;
    // One point for each column, or for each row where it is steep, taken in the middle of it so that none is missed.
    const flat = Math.abs(dx) >= Math.abs(dy);
    const start = flat ? ax : ay, long = flat ? dx : dy;
    if (long === 0) return;
    const first = Math.max(0, Math.ceil(Math.min(start, start + long) - 0.5));
    const last = Math.min(flat ? width : height, Math.ceil(Math.max(start, start + long) - 0.5));
    for (let n = first; n < last; n++) {
      const k = (n + 0.5 - start) / long;
      const x = flat ? n : Math.floor(ax + dx * k), y = flat ? Math.floor(ay + dy * k) : n;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const i = y * width + x, w = aw + (bw - aw) * k;
      if (w <= depth[i]) continue;
      const was = colour[i], mix = (shift: number) => ((was >>> shift) & 255) + (((rgba >>> shift) & 255) - ((was >>> shift) & 255)) * alpha;
      colour[i] = (0xff000000 | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
    }
  }

  private from = 0;
  private to = 0;
  private top(c: number[]) { return Math.max(0, Math.ceil(Math.min(c[1], c[4], c[7]) - 0.5)); }
  private bottom(c: number[]) { return Math.min(this.height, Math.ceil(Math.max(c[1], c[4], c[7]) - 0.5)); }
  /** The part of a row that lies in the triangle, into `from` and `to`. */
  private span(c: number[], py: number) {
    let left = Infinity, right = -Infinity;
    for (let e = 0; e < 9; e += 3) {
      const f = (e + 3) % 9, qy = c[e + 1], ey = c[f + 1];
      if (qy <= py === ey <= py) continue;
      const x = c[e] + ((py - qy) / (ey - qy)) * (c[f] - c[e]);
      if (x < left) left = x;
      if (x > right) right = x;
    }
    this.from = left === Infinity ? 0 : Math.max(0, Math.ceil(left - 0.5));
    this.to = left === Infinity ? 0 : Math.min(this.width, Math.ceil(right - 0.5));
  }

  /**
   * The same with a picture on it. `uv` holds u and v of the three corners, each in points of the picture, and `r`, `g`, `b`
   * how much of each colour the light leaves, of 256. See-through points of the picture are left out.
   */
  picture(corners: number[], uv: number[], picture: Picture, r: number, g: number, b: number) {
    const [ax, ay, aw, bx, by, bw, cx, cy, cw] = corners;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) return;
    const { width, colour, depth } = this;
    const step = (a: number, b: number, c: number) => [((b - a) * (cy - ay) - (c - a) * (by - ay)) / area, ((c - a) * (bx - ax) - (b - a) * (cx - ax)) / area];
    const [wx, wy] = step(aw, bw, cw);
    const ua = uv[0] * aw, va = uv[1] * aw;
    const [ux, uy] = step(ua, uv[2] * bw, uv[4] * cw);
    const [vx, vy] = step(va, uv[3] * bw, uv[5] * cw);
    const { width: pw, height: ph, data } = picture;
    this.triangles++;
    for (let y = this.top(corners); y < this.bottom(corners); y++) {
      this.span(corners, y + 0.5);
      const { from, to } = this;
      const dx = from + 0.5 - ax, dy = y + 0.5 - ay;
      let w = aw + dx * wx + dy * wy, u = ua + dx * ux + dy * uy, v = va + dx * vx + dy * vy;
      for (let i = y * width + from, end = y * width + to; i < end; i++, w += wx, u += ux, v += vx) {
        if (w <= depth[i]) continue;
        let tx = Math.floor(u / w) % pw, ty = Math.floor(v / w) % ph;
        if (tx < 0) tx += pw;
        if (ty < 0) ty += ph;
        const c = data[ty * pw + tx];
        if (c >>> 24 < 128) continue;
        depth[i] = w;
        colour[i] = (0xff000000 | ((((c >>> 16) & 255) * b) >> 8 << 16) | ((((c >>> 8) & 255) * g) >> 8 << 8) | (((c & 255) * r) >> 8)) >>> 0;
      }
    }
  }
}

export interface Picture { width: number; height: number; data: Uint32Array }
