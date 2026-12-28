import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/lib/auth", () => ({ getStoredAccounts: async () => [], restoreLocalAccount: async () => null }));
vi.mock("@/lib/blockchain/accountMerge", () => ({ getRetiredRecord: async () => null, removeRetiredAccountFromDevice: async () => {} }));
vi.mock("@/config/featureFlags", () => ({ setFeatureFlag: () => {} }));
vi.mock("@/lib/p2p/connectionState", () => ({ loadConnectionState: () => ({ mode: "swarm" }), updateConnectionState: () => {} }));
vi.mock("@/contexts/PreviewContext", () => ({ usePreview: () => ({ pendingReferral: null, processReferralAfterSignup: async () => {} }) }));
vi.mock("@/hooks/useAuthReady", () => ({ useAuthReady: () => ({ user: null, isReady: true }) }));
vi.mock("@/components/onboarding/SignupWizard", () => ({
  SignupWizard: ({ open, defaultUsername }: { open: boolean; defaultUsername?: string }) => (
    <div data-testid="signup">{`${open}|${defaultUsername}`}</div>
  ),
}));
vi.mock("@/lib/routing/canonicalHome", () => ({ resolvePostAuthTarget: () => "/brain" }));
vi.mock("@/lib/preview/guestAccess", () => ({ isGuestUser: () => false }));

import Auth from "../Auth";

// The page reads the address itself, so the address is set where the browser keeps it.
const signupAt = (address: string) => {
  cleanup();
  window.history.replaceState({}, "", address);
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/auth" element={<Auth />} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByTestId("signup").textContent;
};

afterEach(() => window.history.replaceState({}, "", "/"));

describe("a link that opens the sign-up", () => {
  it("fills in the user name it brings, as SwarmOS's set-up does with the computer's name", () => {
    expect(signupAt("/auth?signup=1&name=Ravens_Nest")).toBe("true|Ravens_Nest");
  });

  it("takes nothing that is not a user name", () => {
    expect(signupAt("/auth?signup=1&name=%3Cb%3Ename")).toBe("true|");
    expect(signupAt("/auth?signup=1&name=ab")).toBe("true|");
  });

  it("opens nothing by a name alone", () => {
    expect(signupAt("/auth?name=Ravens_Nest")).toBe("false|Ravens_Nest");
  });
});
