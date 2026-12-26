import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useGamepadIntent } from "../useGamepadIntent";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("useGamepadIntent", () => {
  it("stops optional polling when Permissions Policy denies access and preserves touch input", () => {
    let frame: FrameRequestCallback | undefined;
    const request = vi.fn((callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal("requestAnimationFrame", request);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const getGamepads = vi.fn(() => { throw new DOMException("Denied", "SecurityError"); });
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: getGamepads });
    const targets = { moveInput: { fwd: 0.5, right: 0.25 }, lookInput: { yaw: 1, pitch: 2 } };
    renderHook(() => useGamepadIntent(targets));
    expect(frame).toBeTypeOf("function");
    expect(() => frame?.(0)).not.toThrow();
    expect(getGamepads).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(targets.moveInput).toEqual({ fwd: 0.5, right: 0.25 });
    expect(targets.lookInput).toEqual({ yaw: 1, pitch: 2 });
  });

  it("says once each time a stick or button is taken up, and nothing while it is held or at rest", () => {
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const pad = { axes: [0, 0, 0, 0], buttons: [{ pressed: false }] };
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [null, pad] });
    const onTouch = vi.fn();
    renderHook(() => useGamepadIntent({ moveInput: { fwd: 0, right: 0 }, lookInput: { yaw: 0, pitch: 0 }, onTouch }));
    const after = (axes: number[], pressed = false) => { pad.axes = axes; pad.buttons[0].pressed = pressed; frame?.(0); return onTouch.mock.calls.length; };
    expect(after([0.05, 0, 0, 0])).toBe(0);
    expect(after([0, -1, 0, 0])).toBe(1);
    expect(after([0, -0.8, 0, 0])).toBe(1);
    expect(after([0, 0, 0, 0])).toBe(1);
    expect(after([0, 0, 0.6, 0])).toBe(2);
    expect(after([0, 0, 0, 0])).toBe(2);
    expect(after([0, 0, 0, 0], true)).toBe(3);
  });
});
