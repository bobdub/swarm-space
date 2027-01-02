import { describe, expect, it, vi } from "vitest";
import { coalesced } from "../coalesced";

describe("coalesced", () => {
  it("runs once more, not once for each, when asked again during a run", async () => {
    let runs = 0;
    const run = coalesced("test", async () => { runs++; await Promise.resolve(); });
    await Promise.all(Array.from({ length: 50 }, run));
    expect(runs).toBe(2);
    await run();
    expect(runs).toBe(3);
  });

  it("never loses a call that comes just as a run ends", async () => {
    for (let wait = 0; wait < 8; wait++) {
      let asked = 0;
      let seen = 0;
      const run = coalesced("test", async () => { seen = asked; });
      asked = 1;
      const first = run();
      for (let i = 0; i < wait; i++) await Promise.resolve();
      asked = 2;
      await run();
      await first;
      expect(seen).toBe(2);
    }
  });

  it("carries on after a run that failed, and still does the run asked for meanwhile", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let runs = 0;
    const run = coalesced("test", async () => { if (++runs === 1) throw new Error("busy"); });
    await Promise.all([run(), run()]);
    expect(runs).toBe(2);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
