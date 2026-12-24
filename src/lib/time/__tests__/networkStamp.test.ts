import { afterEach, describe, expect, it, vi } from "vitest";
import { setNetworkClockOffset } from "../networkClock";
import { epochDay, networkIso } from "../networkStamp";

const HOUR = 3_600_000;

afterEach(() => {
  vi.useRealTimers();
  setNetworkClockOffset(0);
});

describe("network stamps", () => {
  it("stamp the true time on a device whose clock is wrong", () => {
    const truth = Date.parse("2026-12-25T00:30:00.000Z");
    vi.useFakeTimers({ now: truth - 2 * HOUR, toFake: ["Date"] });
    setNetworkClockOffset(2 * HOUR);
    expect(networkIso()).toBe("2026-12-25T00:30:00.000Z");
    expect(epochDay()).toBe("2026-12-25"); // the device itself still says the 24th
  });

  it("turn the day at one instant, in any time zone", () => {
    expect(epochDay(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe("2026-12-31");
    expect(epochDay(Date.UTC(2027, 0, 1))).toBe("2027-01-01");
  });
});
