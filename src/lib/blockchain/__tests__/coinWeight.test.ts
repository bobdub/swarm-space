import { describe, expect, it } from "vitest";
import { addHandover, averagePace, coinWeight, readTravel, SLOWEST_PACE, STARTING_PACE } from "../coinWeight";

const MB = 1_000_000;

describe("a sealed coin's weight", () => {
  it("is its sealed data until it has travelled, and a hollow coin's is nothing", () => {
    expect(coinWeight(200 * MB)).toBe(200);
    expect(coinWeight(0)).toBe(0);
  });

  it("stays between the data and the limit from the 200 MB test", () => {
    const after = (minutes: number, size = 200) => coinWeight(size * MB, addHandover(undefined, size * MB, minutes * 60));
    expect(after(10)).toBe(200);
    expect(after(12.5)).toBe(200);
    expect(after(15)).toBeCloseTo(240, 9);
    expect(after(24 * 60)).toBeCloseTo(240, 9);
    expect(after(0)).toBe(200);
    expect(after(1000, 500)).toBeCloseTo(600, 9);
    // Fast coins elsewhere can't push one past the limit.
    expect(coinWeight(200 * MB, { n: 1, pace: 4 }, 0.1)).toBeCloseTo(240, 9);
  });

  it("averages the time as the coin changes hands", () => {
    let t = addHandover(undefined, 200 * MB, 600);
    t = addHandover(t, 200 * MB, 900);
    expect(t).toEqual({ n: 2, pace: 3.75 });
    t = addHandover(t, 200 * MB, 900);
    expect(t!.pace).toBeCloseTo(4, 9);
    expect(coinWeight(200 * MB, t)).toBeCloseTo(200 * 4 / 3.75, 9);
  });

  it("does not time tiny coins or broken clocks", () => {
    expect(addHandover(undefined, 1000, 5)).toBeUndefined();
    expect(addHandover(undefined, 5 * MB, -1)).toBeUndefined();
    expect(addHandover(undefined, 5 * MB, NaN)).toBeUndefined();
  });

  it("compares with the average of the coins received, which starts at the test's middle", () => {
    expect(averagePace([])).toBe(STARTING_PACE);
    expect(averagePace([{}, { travel: { n: 9, pace: 2.75 } }])).toBe(3.25);
  });

  it("takes from a peer only a travel that is possible", () => {
    expect(readTravel({ n: 2, pace: 3 }, 2)).toEqual({ n: 2, pace: 3 });
    for (const bad of [undefined, null, "x", { n: 3, pace: 3 }, { n: 0, pace: 3 }, { n: 1.5, pace: 3 }, { n: 1, pace: SLOWEST_PACE + 1 }, { n: 1, pace: -1 }, { n: 1, pace: NaN }]) {
      expect(readTravel(bad, 2)).toBeUndefined();
    }
  });
});
