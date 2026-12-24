import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MintMeMiningCard, MINTME_TOGGLE_OFF_MESSAGE } from "./MintMeMiningCard";
import { MintMeBridgeSharing } from "@/lib/mining/mintmeSharedBridge";
import { getMintMeMinerEnabled, setMintMeMinerEnabled } from "@/lib/mining/mintmeMinerPreference";

let receive = (_peerId: string, _payload: unknown) => {};
let sharing: MintMeBridgeSharing;
beforeEach(() => {
  localStorage.clear();
  sharing = new MintMeBridgeSharing({
    getConnectedPeers: () => ["host"], send: async () => true, broadcast: () => {},
    onMessage: (_channel, handler) => { receive = handler; return () => {}; },
  });
});
afterEach(() => { act(() => { sharing.dispose(); setMintMeMinerEnabled(false); }); });

it("lets a member without a server turn mining on and off once a peer shares a bridge", () => {
  render(<MemoryRouter><MintMeMiningCard connectedPeers={1} /></MemoryRouter>);
  expect(screen.getByText(MINTME_TOGGLE_OFF_MESSAGE)).toBeInTheDocument();
  expect(screen.queryByRole("switch")).toBeNull();
  act(() => receive("host", { kind: "offer", url: "wss://files.example.org/mintme-bridge", owner: `0x${"1".repeat(40)}` }));
  expect(screen.getByText(/files\.example\.org, shared by a connected peer/)).toBeInTheDocument();
  expect(getMintMeMinerEnabled()).toBe(false);
  fireEvent.click(screen.getByRole("switch"));
  expect(getMintMeMinerEnabled()).toBe(true);
  expect(screen.getByText("Server owner").nextSibling).toHaveTextContent("85%");
  expect(screen.getByText("You").nextSibling).toHaveTextContent("10%");
  expect(screen.getByText("Community pool").nextSibling).toHaveTextContent("5%");
  act(() => receive("host", { kind: "withdraw" }));
  fireEvent.click(screen.getByRole("switch"));
  expect(getMintMeMinerEnabled()).toBe(false);
});
