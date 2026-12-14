import { describe, expect, it } from "vitest";
import type { QcmSeriesPoint } from "@/types";
import {
  ACTIVITY_SERIES,
  ACTIVITY_WEIGHTS,
  aggregateDaily,
  countBySeries,
  dayKey,
  nextTier,
  tiersCrossed,
} from "../activityMetrics";

/** ISO timestamp for a LOCAL wall-clock time, so day buckets agree in every time zone. */
function local(y: number, mo: number, d: number, h: number, mi = 0, sec = 0, ms = 0): string {
  return new Date(y, mo - 1, d, h, mi, sec, ms).toISOString();
}

function point(series: string, value: number, recordedAt: string): QcmSeriesPoint {
  return { id: crypto.randomUUID(), userId: "u1", series, value, recordedAt, source: "activity" };
}

describe("activity weights", () => {
  it("uses the agreed weights for each action", () => {
    expect(ACTIVITY_WEIGHTS.post_text).toBe(1);
    expect(ACTIVITY_WEIGHTS.post_media).toBe(2);
    expect(ACTIVITY_WEIGHTS.comment).toBe(0.05);
    expect(ACTIVITY_WEIGHTS.block_mined).toBe(0.01);
    expect(ACTIVITY_WEIGHTS.brain_peer).toBe(0.02);
  });

  it("maps each action to its chart series", () => {
    expect(ACTIVITY_SERIES.post_text).toBe("posts");
    expect(ACTIVITY_SERIES.post_media).toBe("posts");
    expect(ACTIVITY_SERIES.comment).toBe("comments");
    expect(ACTIVITY_SERIES.block_mined).toBe("mining");
    expect(ACTIVITY_SERIES.brain_peer).toBe("brain");
  });
});

describe("dayKey", () => {
  it("buckets by local calendar day", () => {
    expect(dayKey(local(2026, 10, 19, 0, 8))).toBe("2026-10-19");
    expect(dayKey(local(2026, 10, 18, 13))).toBe("2026-10-18");
  });

  it("splits at local midnight, not UTC midnight", () => {
    expect(dayKey(local(2026, 10, 18, 23, 59, 59, 999))).toBe("2026-10-18");
    expect(dayKey(local(2026, 10, 19, 0, 0, 0, 0))).toBe("2026-10-19");
    // Month and year rollover.
    expect(dayKey(local(2026, 12, 31, 23, 59, 59, 999))).toBe("2026-12-31");
    expect(dayKey(local(2027, 1, 1, 0, 0))).toBe("2027-01-01");
  });
});

describe("aggregateDaily", () => {
  it("sums weighted scores per series per day and computes D", () => {
    const points = [
      point("posts", 1, local(2026, 10, 18, 0, 0)),
      point("posts", 2, local(2026, 10, 18, 12)),
      point("comments", 0.05, local(2026, 10, 18, 23, 59, 59, 999)),
      point("mining", 0.01, local(2026, 10, 19, 0, 0)),
      // legacy series must be ignored
      point("content", 25, local(2026, 10, 18, 10)),
    ];
    const daily = aggregateDaily(points);
    expect(daily).toHaveLength(2);
    expect(daily.map((d) => d.day)).toEqual(["2026-10-18", "2026-10-19"]);
    const d18 = daily.find((d) => d.day === "2026-10-18")!;
    expect(d18.series.posts).toBe(3);
    expect(d18.series.comments).toBeCloseTo(0.05);
    expect(d18.total).toBeCloseTo(3.05);
    const d19 = daily.find((d) => d.day === "2026-10-19")!;
    expect(d19.series.mining).toBeCloseTo(0.01);
    expect(d19.total).toBeCloseTo(0.01);
  });
});

describe("countBySeries", () => {
  it("counts actions, not weighted points", () => {
    const points = [
      point("posts", 1, "2026-10-18T10:00:00Z"),
      point("posts", 2, "2026-10-18T11:00:00Z"),
      point("comments", 0.05, "2026-10-18T12:00:00Z"),
    ];
    const counts = countBySeries(points);
    expect(counts.posts).toBe(2);
    expect(counts.comments).toBe(1);
  });
});

describe("tiers", () => {
  it("reports the next unreached tier", () => {
    expect(nextTier(0)).toBe(25);
    expect(nextTier(24)).toBe(25);
    expect(nextTier(25)).toBe(50);
    expect(nextTier(1000)).toBeNull();
  });

  it("detects tier crossings between two counts", () => {
    expect(tiersCrossed(24, 25)).toEqual([25]);
    expect(tiersCrossed(24, 26)).toEqual([25]);
    expect(tiersCrossed(25, 26)).toEqual([]);
    expect(tiersCrossed(49, 101)).toEqual([50, 100]);
  });
});

describe("Axe (A) line source", () => {
  it("the mesh announces each block this node mines, which is what the A line counts", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const mesh = readFileSync(resolve(__dirname, "../p2p/swarmMesh.standalone.ts"), "utf8");
    const minedAt = mesh.indexOf("private async mineChainBlock(");
    const body = mesh.slice(minedAt, mesh.indexOf("private dropRound(", minedAt));
    expect(body).toContain("new CustomEvent('swarm-block-mined'");
  });
});
