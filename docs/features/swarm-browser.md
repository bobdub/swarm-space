# Swarm Browser

A desktop app for Windows and Linux, in `desktop/`. It is built on
[Electron](https://www.electronjs.org) (open source, on Chromium), because SWARM
needs a full WebRTC engine. People get it from `/download`.

## What it does

- Opens SWARM (`https://swarm-space.lovable.app`) as its home page, under an
  address bar with Back, Forward, Refresh and Home.
- The address bar (`src/address.cjs`) takes `home`, `home/wallet`, a full SWARM
  link, or a member's site such as `garden`, shown as `swarm://garden` and opened at
  `/sites/garden` (a "not open yet" page until member sites land). Ordinary web addresses open in the person's own web browser.
- Typed pages go to the running app's router (a `swarm:open` event), not a fresh load,
  so peers and meetings stay connected (`browserWindow.cjs`).

## Always current, and offline too

The live site is used as it is, so ordinary releases need no new installer. When the
site can't be reached, `connection.cjs` answers the same address from a copy on the
device. Because the address is the same, so are the account and everything stored.
The next refresh that finds the site returns to it.

The copy comes with the app and is then kept up to date: every build of the site
writes `offline-files.json` (`build/offlineFiles.ts`), a list of its files with their
SHA-256. After each page load the app fetches that list and saves the release if it is
newer. A copy counts only when every file matched. This matters: running an old build
over newer data on the device could go wrong.

## Safety

- The page has no line to the computer: sandbox on, no Node, no preload. Only the
  toolbar and the screen picker have small preloads of their own.
- The window never leaves SWARM. Other links go to the system browser, and only
  `https`, `http`, `mailto` and `tel` are passed on.
- Permissions are a fixed list in `address.cjs`. Frames inside a page never get the
  microphone, camera, screen, clipboard contents or files.
- Screen sharing asks what to share every time (`screenPicker/`).
- An AppImage on Ubuntu 24.04 or later runs without Chromium's sandbox, because Ubuntu
  blocks it there. The `.deb` installs an AppArmor profile and keeps it.

## Building

`npx vite build` in the repo root, then in `desktop/`: `npm ci`, `npm test`, and
`npm run dist:linux`, `dist:win` or `dist:mac`. `npm start` runs it unpackaged, and
`--smoke-test` opens the offline copy, reports by exit code and never touches the
member's data.

`.github/workflows/desktop.yml` builds and starts it on Windows and Linux when
`desktop/` changes, and on `main` replaces the files of the fixed release
`swarm-browser`. Raise `version` in `desktop/package.json` with each change, and take
new Electron versions regularly: they carry Chromium's security fixes. The app does not
update itself, and nothing is code signed yet. macOS has a build setup but no build.
