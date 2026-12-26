import '@testing-library/jest-dom';
import { configure } from '@testing-library/dom';
import { afterEach, vi } from 'vitest';

// How long a wait for something to happen may take before it fails. Passing
// waits end at once, so this costs nothing; the default of 1 s fails on a busy
// machine. Kept under the test timeout, so the failure says what was awaited.
const WAIT_MS = 15_000;
configure({ asyncUtilTimeout: WAIT_MS });
const { waitFor, waitUntil } = vi;
const patient = <T extends { timeout?: number }>(options?: number | T) =>
  (typeof options === 'number' ? options : { timeout: WAIT_MS, ...options });
vi.waitFor = (callback, options) => waitFor(callback, patient(options));
vi.waitUntil = (callback, options) => waitUntil(callback, patient(options));

// A pause between tests. In a file of long calculations the runner otherwise
// hears nothing until the last one ends, and after 60 s it fails the whole run
// ("Timeout calling onTaskUpdate") though every test passed.
const nextTurn = globalThis.setImmediate; // kept real when a test fakes the timers
afterEach(() => new Promise<void>((resolve) => { nextTurn(() => resolve()); }));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// jsdom has no ResizeObserver; every supported browser does. Components
// such as the OTP input (input-otp) observe their own size on mount.
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}
