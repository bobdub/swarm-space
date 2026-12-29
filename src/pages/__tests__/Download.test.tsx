import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import Download from "../Download";

vi.mock("@/components/TopNavigationBar", () => ({ TopNavigationBar: () => null }));

const BROWSER = "https://github.com/bobdub/swarm-space/releases/download/swarm-browser";
const OS = "https://github.com/bobdub/swarm-space/releases/download/swarmos";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path = "/download", userAgent = LINUX) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><Download /></MemoryRouter></QueryClientProvider>);
};
const pick = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const links = () => within(screen.getByRole("region", { name: /^(Swarm Browser|SwarmOS|Bootable)/ })).getAllByRole("link").map((a) => a.getAttribute("href"));

it("asks what somebody is looking for before it offers a file", () => {
  open();
  expect(screen.getByRole("heading", { name: "SWARM Software" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /download/i })).toBeNull();
});

it.each([
  [/^Android/, ["Swarm-Browser.apk", "Swarm-Browser.apk.sha256"]],
  [/^Windows/, ["Swarm-Browser-Setup.exe", "Swarm-Browser-Portable.exe", "Swarm-Browser-Setup-arm64.exe", "Swarm-Browser-Portable-arm64.exe", "SHA256SUMS.txt"]],
  [/^Mac/, ["Swarm-Browser-arm64.dmg", "Swarm-Browser-x64.dmg", "SHA256SUMS.txt"]],
  [/^Linux \(\.deb\)/, ["Swarm-Browser.deb", "Swarm-Browser-arm64.deb", "SHA256SUMS.txt"]],
  [/^Linux \(\.rpm\)/, ["Swarm-Browser.rpm", "Swarm-Browser-arm64.rpm", "SHA256SUMS.txt"]],
  [/^Linux \(Other\)/, ["Swarm-Browser.AppImage", "Swarm-Browser-arm64.AppImage", "SHA256SUMS.txt"]],
])("offers the browser for %s", (system, files) => {
  open();
  pick(/^Browser/);
  pick(system);
  expect(links()).toEqual(files.map((file) => `${BROWSER}/${file}`));
});

it("offers the whole SwarmOS for Windows, and only the desktop for ARM, which needs Swarm Browser first", () => {
  open();
  pick(/^OS(?! App)/);
  pick(/^OS App/);
  pick(/^Windows/);
  expect(links()).toEqual(
    expect.arrayContaining([`${OS}/SwarmOS.exe`, `${OS}/SwarmOS.exe.sha256`, `${OS}/SwarmOS-Overlay-arm64.exe`, `${OS}/SwarmOS-Overlay-arm64.exe.sha256`]),
  );
  // The file for Intel and AMD is the image in a window. The desktop over Windows is not offered beside it.
  expect(links()).not.toContain(`${OS}/SwarmOS-Overlay.exe`);
  expect(screen.getByRole("region", { name: "SwarmOS for Windows" }).textContent).toMatch(/the same system as on a USB stick/);
  fireEvent.click(screen.getByRole("link", { name: "Swarm Browser for Windows" }));
  expect(links()).toContain(`${BROWSER}/Swarm-Browser-Setup.exe`);

  pick(/^OS(?! App)/);
  pick(/^OS App/);
  pick(/^Mac/);
  expect(links()).toEqual(expect.arrayContaining([`${OS}/SwarmOS.dmg`, `${OS}/SwarmOS.dmg.sha256`]));
  fireEvent.click(screen.getByRole("link", { name: "Get Swarm Browser for Mac" }));
  expect(links()).toContain(`${BROWSER}/Swarm-Browser-arm64.dmg`);

  pick(/^OS(?! App)/);
  pick(/^OS App/);
  pick(/^Linux \(\.deb\)/);
  expect(links()).toEqual(expect.arrayContaining([`${OS}/SwarmOS.deb`, `${OS}/SHA256SUMS.txt`]));
  pick(/^Linux \(\.rpm\)/);
  expect(links()).toEqual(expect.arrayContaining([`${OS}/SwarmOS.rpm`, `${OS}/SwarmOS-arm64.rpm`, `${OS}/SHA256SUMS.txt`]));
});

/** What GitHub says is on the release, or `null` when it can't be asked. */
const release = (names: string[] | null) =>
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (!names) throw new Error("offline");
    return new Response(JSON.stringify({ assets: names.map((name) => ({ name, size: 1_817_522_176 })) }));
  }));
const PUBLISHED = ["SwarmOS.iso", "SwarmOS-2026.12.29.0053.iso", "SwarmOS.deb"];

it("asks which computer a bootable SwarmOS is for, then gives the newest image itself", async () => {
  release(PUBLISHED);
  open("/download?what=os&kind=bootable");
  expect(screen.queryByRole("link", { name: /download/i })).toBeNull();
  pick(/^Intel or AMD/);
  const file = await screen.findByRole("link", { name: "Download .iso" });
  expect(file.getAttribute("href")).toBe(`${OS}/SwarmOS-2026.12.29.0053.iso`);
  expect(links()).toContain(`${OS}/SHA256SUMS.txt`);
  // The plain SwarmOS.iso is left behind by no publishing step, so it is never offered.
  expect(links()).not.toContain(`${OS}/SwarmOS.iso`);
});

it("gives ARM computers their own image, and says so while there is none", async () => {
  release(PUBLISHED);
  open("/download?what=os&kind=bootable&system=arm");
  await screen.findByText("Not published yet");
  expect(screen.queryByRole("link", { name: "Download .iso" })).toBeNull();
  cleanup();

  release([...PUBLISHED, "SwarmOS-2026.12.30.0100-arm64.iso"]);
  open("/download?what=os&kind=bootable&system=arm");
  const file = await screen.findByRole("link", { name: "Download .iso" });
  expect(file.getAttribute("href")).toBe(`${OS}/SwarmOS-2026.12.30.0100-arm64.iso`);
  expect(links()).toContain(`${OS}/SHA256SUMS-arm64.txt`);
});

it("falls back to the release page when GitHub can't be asked", async () => {
  release(null);
  open("/download?what=os&kind=bootable&system=intel");
  const page = await screen.findByRole("link", { name: "Open the release page" });
  expect(page.getAttribute("href")).toBe("https://github.com/bobdub/swarm-space/releases/tag/swarmos");
});

it("picks the system it is open on, where the browser tells", () => {
  open("/download?what=browser", "Mozilla/5.0 (Linux; Android 14; Pixel 8)");
  expect(links()).toContain(`${BROWSER}/Swarm-Browser.apk`);
  cleanup();
  open("/download?what=browser", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
  expect(links()).toContain(`${BROWSER}/Swarm-Browser-arm64.dmg`);
});
