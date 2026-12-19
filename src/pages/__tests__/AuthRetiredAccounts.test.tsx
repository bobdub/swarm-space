import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const h = vi.hoisted(() => ({ removed: [] as string[], restored: [] as string[] }));

vi.mock("@/lib/auth", () => ({
  getStoredAccounts: async () => [
    { id: "bbbbbbbbbbbbbbbb", username: "OldMe", wrappedKeyRef: "w1" },
    { id: "cccccccccccccccc", username: "Other", wrappedKeyRef: "w2" },
  ],
  restoreLocalAccount: async (id: string) => { h.restored.push(id); return null; },
}));
vi.mock("@/lib/blockchain/accountMerge", () => ({
  getRetiredRecord: async (id: string) => (id === "bbbbbbbbbbbbbbbb"
    ? { retiringId: id, masterId: "aaaaaaaaaaaaaaaa", masterUsername: "BotTheCat", retiredAt: "2026-12-19T01:30:00.000Z", tombstoned: true }
    : null),
  removeRetiredAccountFromDevice: async (id: string) => { h.removed.push(id); },
}));
vi.mock("@/config/featureFlags", () => ({ setFeatureFlag: () => {} }));
vi.mock("@/lib/p2p/connectionState", () => ({ loadConnectionState: () => ({ mode: "swarm" }), updateConnectionState: () => {} }));
vi.mock("@/contexts/PreviewContext", () => ({ usePreview: () => ({ pendingReferral: null, processReferralAfterSignup: async () => {} }) }));
vi.mock("@/hooks/useAuthReady", () => ({ useAuthReady: () => ({ user: null, isReady: true }) }));
vi.mock("@/components/onboarding/SignupWizard", () => ({ SignupWizard: () => null }));
vi.mock("@/lib/routing/canonicalHome", () => ({ resolvePostAuthTarget: () => "/brain" }));
vi.mock("@/lib/preview/guestAccess", () => ({ isGuestUser: () => false }));

import Auth from "../Auth";

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

const renderAuth = () => render(
  <MemoryRouter initialEntries={["/auth"]}>
    <Routes>
      <Route path="/auth" element={<Auth />} />
      <Route path="/recover" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { h.removed.length = 0; h.restored.length = 0; });

describe("sign-in list after a merge", () => {
  it("offers the master instead of signing back in to a retired account", async () => {
    renderAuth();
    expect(await screen.findByText(/@OldMe is retired: it was merged into @BotTheCat/)).toBeInTheDocument();
    // Only the account that was not retired keeps a plain Continue.
    expect(screen.getAllByRole("button", { name: "Continue" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Sign in as @BotTheCat" }));
    expect((await screen.findByTestId("where")).textContent).toBe("/recover?id=aaaaaaaaaaaaaaaa");
    expect(h.restored).toEqual([]);
  });

  it("removes a retired account from this browser", async () => {
    renderAuth();
    fireEvent.click(await screen.findByRole("button", { name: "Remove from this browser" }));
    await waitFor(() => expect(screen.queryByText(/@OldMe is retired/)).toBeNull());
    expect(h.removed).toEqual(["bbbbbbbbbbbbbbbb"]);
  });
});
