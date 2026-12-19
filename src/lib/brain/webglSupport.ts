/**
 * Can this browser create a WebGL context at all?
 *
 * Some browsers (sandboxed or automated browsers, remote desktops, machines
 * with GPU acceleration turned off or a blocklisted driver) cannot. The Brain
 * Canvas then throws "Error creating WebGL context" while mounting, so the
 * Brain checks first and keeps chat, voice and the invite connection running
 * without the 3D world.
 */
let cached: boolean | null = null;

export function detectWebGLSupport(createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')): boolean {
  try {
    const canvas = createCanvas();
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return false;
    // Hand the probe context back at once so it does not count against the
    // browser's limit on live contexts before the real Canvas asks for one.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Probed once per page load; the answer does not change while the tab lives. */
export function hasWebGLSupport(): boolean {
  if (cached === null) cached = typeof document !== 'undefined' && detectWebGLSupport();
  return cached;
}

/** True when an error thrown by the Canvas means the 3D context could not be made. */
export function isWebGLContextError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /webgl/i.test(message);
}
