import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Download from "../Download";

vi.mock("@/components/TopNavigationBar", () => ({ TopNavigationBar: () => null }));

const BROWSER = "https://github.com/bobdub/swarm-space/releases/download/swarm-browser";
const OS = "https://github.com/bobdub/swarm-space/releases/download/swarmos";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (path = "/download", userAgent = LINUX) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  render(<MemoryRouter initialEntries={[path]}><Download /></MemoryRouter>);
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

it("sends the bootable image to its release page, never to a file whose name changes", () => {
  open("/download?what=os&kind=bootable");
  expect(screen.getByRole("link", { name: "Open the release page" }).getAttribute("href")).toBe("https://github.com/bobdub/swarm-space/releases/tag/swarmos");
  expect(links().filter((href) => href?.endsWith(".iso"))).toEqual([]);
});

it("picks the system it is open on, where the browser tells", () => {
  open("/download?what=browser", "Mozilla/5.0 (Linux; Android 14; Pixel 8)");
  expect(links()).toContain(`${BROWSER}/Swarm-Browser.apk`);
  cleanup();
  open("/download?what=browser", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
  expect(links()).toContain(`${BROWSER}/Swarm-Browser-arm64.dmg`);
});
