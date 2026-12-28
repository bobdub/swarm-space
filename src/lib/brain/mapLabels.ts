/** Where the mini map writes its place names, so that no name covers another. */
export interface MapLabel {
  text: string;
  /** The icon's centre and how far the name stands off it. */
  x: number;
  y: number;
  gap: number;
  width: number;
}

export interface PlacedLabel { text: string; left: number; y: number }

const HALF_HEIGHT = 6;

/**
 * Names are placed in the order given, most important first: right of the
 * icon, else left of it, else below or above. One with no free spot is left
 * out; its icon still shows, and zooming in makes room.
 */
export function placeLabels(labels: readonly MapLabel[], size: number): PlacedLabel[] {
  const placed: (PlacedLabel & { right: number })[] = [];
  for (const { text, x, y, gap, width } of labels) {
    const spots: [number, number][] = [
      [x + gap, y],
      [x - gap - width, y],
      [x - width / 2, y + gap + HALF_HEIGHT],
      [x - width / 2, y - gap - HALF_HEIGHT],
    ];
    const free = spots.find(([left, cy]) =>
      left >= 0 && left + width <= size && cy >= HALF_HEIGHT && cy <= size - HALF_HEIGHT
      && placed.every((p) => left >= p.right || left + width <= p.left || Math.abs(cy - p.y) >= HALF_HEIGHT * 2));
    if (free) placed.push({ text, left: free[0], y: free[1], right: free[0] + width });
  }
  return placed;
}
