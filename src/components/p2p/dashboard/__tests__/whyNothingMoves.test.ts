import { describe, expect, it } from "vitest";
import { whyNothingMoves } from "../TorrentSwarmPanel";
import type { AssetWaitReason } from "@/lib/p2p/swarmMesh.standalone";

const file = (waitingFor: AssetWaitReason, paused = false) => ({ waitingFor, transferState: null, prefs: { paused } });

describe("whyNothingMoves", () => {
  it("names the reason", () => {
    expect(whyNothingMoves([file("offline")])).toMatch(/Nobody is connected/);
    expect(whyNothingMoves([file("no-source"), file("on-server")])).toMatch(/could send these files/);
    expect(whyNothingMoves([file("no-source"), file("soon")])).toMatch(/starts in a moment/);
    expect(whyNothingMoves([file("soon", true)])).toMatch(/paused/);
    expect(whyNothingMoves([file("on-server")])).toMatch(/your own server/);
  });
});
