import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MintMeMinerServerSection } from "./MintMeMinerServerSection";
import type { PersonalServer } from "@/lib/storage/providers/personalServerStore";

const server = (url: string): PersonalServer => ({
  id: "s1", name: "Home", kind: "https-blob", url, scope: "private", capBytes: 1, usedBytes: 0, paused: false, createdAt: 0,
});

describe("MintMe miner in Personal Servers", () => {
  beforeEach(() => localStorage.clear());

  it("renders nothing without a personal server", () => {
    const { container } = render(<MintMeMinerServerSection servers={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("starts off and shows the bridge for the attached server", () => {
    render(<MintMeMinerServerSection servers={[server("https://files.example.org")]} />);
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/wss:\/\/files\.example\.org\/mintme-bridge/)).toBeInTheDocument();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("cannot be turned on for a local server", () => {
    render(<MintMeMinerServerSection servers={[server("http://localhost:8787")]} />);
    expect(screen.getByRole("switch")).toBeDisabled();
  });

  it("cannot be turned on for SwarmOS's Personal Server in an ordinary browser, and says what is needed", () => {
    render(<MintMeMinerServerSection servers={[server("http://localhost:7777")]} />);
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByText(/Expose it over public HTTPS to mine/)).toBeInTheDocument();
    expect(screen.queryByText(/swarm:\/\/ local bridge/)).toBeNull();
  });

  it("mines locally through SwarmOS's Personal Server in Swarm Browser, and shares nothing", () => {
    vi.stubGlobal("location", { hostname: "swarm.localhost" });
    render(<MintMeMinerServerSection servers={[{ ...server("http://localhost:7777"), sharePublic: true }]} />);
    expect(screen.getByRole("switch")).toBeEnabled();
    expect(screen.getByText(/Bridge: swarm:\/\/local\/mintme-bridge/)).toBeInTheDocument();
    expect(screen.getByText(/Mines locally via Swarm Browser \(swarm:\/\/ local bridge\).*not shared with peers/)).toBeInTheDocument();
    expect(screen.queryByText(/connected peers can mine through this bridge/)).toBeNull();
    expect(screen.queryByText(/Expose it over public HTTPS/)).toBeNull();
  });
});
