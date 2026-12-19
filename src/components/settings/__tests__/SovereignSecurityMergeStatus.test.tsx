import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({
  retired: null as null | Record<string, unknown>,
  aliases: [] as Array<Record<string, unknown>>,
  removed: [] as string[],
  loggedOut: 0,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: () => ({ id: "bbbbbbbbbbbbbbbb", username: "DeviceB", publicKey: "pk-b", wrappedKeyRef: "w", createdAt: "2026-11-12T00:00:00.000Z" }),
  getCachedPrivateKey: async () => null,
  loginUser: async () => null,
  logoutUser: () => { h.loggedOut++; },
}));
vi.mock("@/lib/store", () => ({ get: async () => undefined, put: async () => undefined }));
vi.mock("@/lib/backup/vaultCustody", () => ({
  CUSTODY_EVENT: "custody", getCustodyAcks: async () => ({ version: 0, peers: {} }), getOwnVault: async () => null,
  followPasswordChange: async () => undefined, rotateRecoveryShell: async () => undefined,
}));
vi.mock("@/lib/blockchain/wallets/coldKey", () => ({ getColdKeyReceivingAddress: async () => { throw new Error("locked"); } }));
vi.mock("@/lib/p2p/swarmMesh.standalone", () => ({ getSwarmMeshStandalone: () => ({ getConnectedPeerIds: () => [], onPeersChange: () => () => {} }) }));
vi.mock("../AccountMergeWizard", () => ({ AccountMergeWizard: () => null }));
vi.mock("@/lib/blockchain/accountMerge", () => ({
  getRetiredRecord: async () => h.retired,
  getLinkedAliases: async () => h.aliases,
  removeRetiredAccountFromDevice: async (id: string) => { h.removed.push(id); },
}));

import { SovereignSecurityPanel } from "../SovereignSecurityPanel";

const renderPanel = () => render(<MemoryRouter><SovereignSecurityPanel /></MemoryRouter>);

beforeEach(() => {
  h.retired = null;
  h.aliases = [];
  h.removed.length = 0;
  h.loggedOut = 0;
});

describe("Settings merge status", () => {
  it("shows a retired account as retired after the wizard is gone, with a way to finish", async () => {
    h.retired = { retiringId: "bbbbbbbbbbbbbbbb", masterId: "aaaaaaaaaaaaaaaa", masterUsername: "DeviceA", retiredAt: "2026-12-19T01:30:00.000Z", tombstoned: true };
    const assign = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, assign }, writable: true });
    renderPanel();
    expect(await screen.findByText(/This account is retired/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Merge Account" })).toBeNull();
    expect(screen.getByRole("link", { name: /Install @DeviceA on this device/ }).getAttribute("href")).toBe("/recover?id=aaaaaaaaaaaaaaaa");
    fireEvent.click(screen.getByRole("button", { name: /Sign out and remove this account/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(h.removed).toEqual(["bbbbbbbbbbbbbbbb"]);
    expect(h.loggedOut).toBe(1);
  });

  it("lists the accounts merged into the master and still offers another merge", async () => {
    h.aliases = [{ retiringId: "cccccccccccccccc", username: "OldMe", mergedAt: "2026-12-19T01:30:00.000Z" }];
    renderPanel();
    expect(await screen.findByText(/@OldMe retired on/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge Account" })).toBeInTheDocument();
    expect(screen.queryByText(/This account is retired/)).toBeNull();
  });
});
