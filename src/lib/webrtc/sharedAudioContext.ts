let context: AudioContext | null = null;
let gestureSeen = false;
const contextListeners = new Set<(context: AudioContext) => void>();

const UNLOCK_EVENTS = ['pointerdown', 'touchend', 'click', 'keydown'] as const;

function hasUserGesture(): boolean {
  if (gestureSeen) return true;
  try {
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    return activation?.hasBeenActive === true;
  } catch {
    return false;
  }
}

function notifyContext(context: AudioContext): void {
  for (const listener of contextListeners) {
    try { listener(context); } catch { /* one consumer cannot block another */ }
  }
}

/** One call AudioContext for capture, fallback playback and speaker meters. */
export function getCallAudioContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  if ((!context || context.state === 'closed') && !hasUserGesture()) return null;
  try {
    if (!context || context.state === 'closed') {
      context = new AudioContext();
      notifyContext(context);
    }
    return context;
  } catch { return null; }
}

export function resumeCallAudio(): void {
  const ctx = getCallAudioContext();
  if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
}

/** Lets speaker meters attach when the first gesture creates the context. */
export function subscribeCallAudioContext(listener: (context: AudioContext) => void): () => void {
  contextListeners.add(listener);
  if (context && context.state !== 'closed') {
    try { listener(context); } catch { /* ignore consumer failure */ }
  }
  return () => { contextListeners.delete(listener); };
}

if (typeof window !== 'undefined') {
  const onFirstGesture = () => {
    gestureSeen = true;
    for (const event of UNLOCK_EVENTS) window.removeEventListener(event, onFirstGesture, true);
    // Construction and resume both happen inside the browser's gesture event.
    resumeCallAudio();
  };
  for (const event of UNLOCK_EVENTS) {
    window.addEventListener(event, onFirstGesture, { capture: true, passive: true });
  }
}
