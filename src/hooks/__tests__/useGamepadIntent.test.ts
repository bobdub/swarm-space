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
});