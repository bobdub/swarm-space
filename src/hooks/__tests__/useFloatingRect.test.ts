import { describe, expect, it } from 'vitest';
import { clampFloatingRect, resizeFloatingRect, type ResizeCorner } from '../useFloatingRect';

describe('clampFloatingRect', () => {
  it('keeps a dragged window on screen', () => {
    Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
    expect(clampFloatingRect({ x: 2000, y: -50, w: 600, h: 400 }, 520, 360)).toEqual({ x: 592, y: 8, w: 600, h: 400 });
  });

  it('never shrinks below the minimum size', () => {
    Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
    expect(clampFloatingRect({ x: 10, y: 10, w: 100, h: 100 }, 520, 360)).toMatchObject({ w: 520, h: 360 });
  });
});

describe('clampFloatingRect in a short window', () => {
  it('lets the viewport win over the minimum height', () => {
    Object.assign(window, { innerWidth: 1280, innerHeight: 320 });
    const r = clampFloatingRect({ x: 100, y: 100, w: 600, h: 500 }, 520, 360);
    expect(r.y + r.h).toBeLessThanOrEqual(320 - 8);
  });
});

describe('resizeFloatingRect', () => {
  const r = { x: 300, y: 200, w: 600, h: 400 };
  const by = (corner: ResizeCorner, dx: number, dy: number) => {
    Object.assign(window, { innerWidth: 1280, innerHeight: 800 });
    return resizeFloatingRect(r, corner, dx, dy, 340, 300);
  };

  it('grows from every corner and leaves the one across in place', () => {
    expect(by('nw', -50, -40)).toEqual({ x: 250, y: 160, w: 650, h: 440 });
    expect(by('ne', 50, -40)).toEqual({ x: 300, y: 160, w: 650, h: 440 });
    expect(by('sw', -50, 40)).toEqual({ x: 250, y: 200, w: 650, h: 440 });
    expect(by('se', 50, 40)).toEqual({ x: 300, y: 200, w: 650, h: 440 });
  });

  it('stops at the smallest size and at the edge of the screen without moving the far corner', () => {
    expect(by('nw', 900, 900)).toEqual({ x: 560, y: 300, w: 340, h: 300 });
    expect(by('nw', -900, -900)).toEqual({ x: 8, y: 8, w: 892, h: 592 });
    expect(by('ne', 900, -900)).toEqual({ x: 300, y: 8, w: 972, h: 592 });
  });
});
