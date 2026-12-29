import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainCanvasBoundary, RESTORE_WAIT_MS, RETRY_EVERY_MS } from './BrainCanvasBoundary';

const webgl = vi.hoisted(() => ({ allowed: true }));
vi.mock('@/lib/brain/webglSupport', async (original) => ({
  ...(await original<typeof import('@/lib/brain/webglSupport')>()),
  detectWebGLSupport: () => webgl.allowed,
}));

const canvas = () => screen.queryByTestId('world');
const tell = (name: string) => act(() => { canvas()!.dispatchEvent(new Event(name)); });
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('BrainCanvasBoundary when the graphics are lost', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); webgl.allowed = true; });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('leaves the canvas alone when the browser restores them', () => {
    render(<BrainCanvasBoundary><canvas data-testid="world" /></BrainCanvasBoundary>);
    const first = canvas();
    tell('webglcontextlost');
    tell('webglcontextrestored');
    pass(RESTORE_WAIT_MS * 3);
    expect(canvas()).toBe(first);
  });

  it('makes a new canvas once 3D is allowed again', () => {
    webgl.allowed = false;
    render(<BrainCanvasBoundary><canvas data-testid="world" /></BrainCanvasBoundary>);
    const first = canvas();
    tell('webglcontextlost');
    pass(RESTORE_WAIT_MS);
    expect(canvas()).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('The 3D world is coming back');
    pass(RETRY_EVERY_MS * 3);
    expect(canvas()).toBeNull();
    webgl.allowed = true;
    pass(RETRY_EVERY_MS);
    expect(canvas()).not.toBeNull();
    expect(canvas()).not.toBe(first);
  });

  it('recovers a second time, and stops asking when it is closed', () => {
    const { unmount } = render(<BrainCanvasBoundary fallback={<i>none</i>}><canvas data-testid="world" /></BrainCanvasBoundary>);
    for (let time = 0; time < 2; time++) {
      tell('webglcontextlost');
      pass(RESTORE_WAIT_MS);
      expect(screen.getByText('none')).toBeInTheDocument();
      pass(RETRY_EVERY_MS);
      expect(canvas()).not.toBeNull();
    }
    tell('webglcontextlost');
    const last = canvas()!;
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    // three.js gives the graphics up only after the canvas is gone.
    last.dispatchEvent(new Event('webglcontextlost'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
