import { describe, expect, it, vi } from 'vitest';
import { detectWebGLSupport, isWebGLContextError } from '../webglSupport';

const fakeCanvas = (getContext: (kind: string) => unknown) => () => ({ getContext } as unknown as HTMLCanvasElement);

describe('detectWebGLSupport', () => {
  it('is false when the browser cannot create any WebGL context', () => {
    expect(detectWebGLSupport(fakeCanvas(() => null))).toBe(false);
  });

  it('is false when asking for a context throws', () => {
    expect(detectWebGLSupport(fakeCanvas(() => { throw new Error('blocked'); }))).toBe(false);
  });

  it('is true with WebGL 1 only, and releases the probe context', () => {
    const loseContext = vi.fn();
    const gl = { getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null) };
    expect(detectWebGLSupport(fakeCanvas(kind => (kind === 'webgl' ? gl : null)))).toBe(true);
    expect(loseContext).toHaveBeenCalledOnce();
  });
});

describe('isWebGLContextError', () => {
  it('recognises the renderer error three.js throws', () => {
    expect(isWebGLContextError(new Error('Error creating WebGL context.'))).toBe(true);
    expect(isWebGLContextError(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});
