import { afterEach, describe, expect, it, vi } from 'vitest';

class FakeAudioContext {
  static constructed = 0;
  state: AudioContextState = 'suspended';
  resume = vi.fn(async () => { this.state = 'running'; });

  constructor() {
    FakeAudioContext.constructed += 1;
  }
}

async function loadAudioModule() {
  vi.resetModules();
  FakeAudioContext.constructed = 0;
  vi.stubGlobal('AudioContext', FakeAudioContext);
  return import('../sharedAudioContext');
}

afterEach(() => {
  // Also removes listeners from a test that intentionally checks pre-gesture state.
  window.dispatchEvent(new Event('pointerdown'));
  vi.unstubAllGlobals();
});

describe('shared call AudioContext', () => {
  it('does not construct or resume audio before the first user gesture', async () => {
    const audio = await loadAudioModule();

    expect(audio.getCallAudioContext()).toBeNull();
    audio.resumeCallAudio();
    expect(FakeAudioContext.constructed).toBe(0);

    window.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudioContext.constructed).toBe(1);
  });

  it('creates one context on interaction and shares it with later consumers', async () => {
    const audio = await loadAudioModule();
    const listener = vi.fn();
    audio.subscribeCallAudioContext(listener);

    window.dispatchEvent(new Event('keydown'));
    const first = audio.getCallAudioContext();
    const second = audio.getCallAudioContext();

    expect(FakeAudioContext.constructed).toBe(1);
    expect(second).toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(first);
  });
});
