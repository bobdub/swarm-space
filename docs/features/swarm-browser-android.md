# Swarm Browser for Android

An app for Android 9 and later, in `mobile/`, built with
[Capacitor](https://capacitorjs.com) around Android's own web view. People get the
`.apk` from `/download`; it is not in the Play Store.

## What it does

- Opens SWARM under a bar (`BrowserBar.java`) with the
  address, + (`/new-tab` in a new tab), the number of tabs, Home, Refresh and a menu. It is the desktop bar, leaner: Back is the
  phone's own, and Forward is in the menu. The address follows the desktop app's rules
  (`Address.java`, kept equal to `desktop/src/address.cjs`), so `garden`,
  `swarm://garden/about` and `home/wallet` all work.
- **Address bar at the bottom**, in the menu, moves the bar under the page and is kept on the
  phone. There it makes room for the page while the member types in it.
- The number of tabs opens a drawer with **tabs, bookmarks and history** (`LibraryDrawer.java`), its
  buttons at the end where the bar is. Tabs share the one running page and follow the desktop app's
  rules (`Tabs.java`, kept equal to `desktop/src/tabs.cjs`, with the same cases in both tests). The phone's Back
  goes back in the tab. A meeting or Roleplay game goes on in a small bar.
  Everything is kept on the phone only (`Library.java`), by the desktop app's rules.
- Always runs from the newest copy on the phone and never opens the hosted site
  (`Connection.java`, `OfflineCopy.java`), by the rules of the desktop app
  ([swarm-browser.md](swarm-browser.md)). An account from before version 1.7 is moved to
  the app's own address first (`Home.java`, `Move.java`, with the desktop app's page). The copy is renewed from the same signed GitHub release (`Updates.java`), on mobile data at
  most once a day.
- Finds other Swarm Browsers on the same Wi-Fi when no signaling server on the internet
  answers (`NearbyServer.java`, `NearbyNetwork.java`), by the rules of the desktop app. Only
  then does Android 17 ask the member about nearby devices.
- Asks for the camera and microphone when a member turns them on (`AppChrome.java`, over
  Capacitor's own). Embedded pages never get them.
- Saves files the page makes, such as backups, where the member chooses
  (`assets/swarm/page.js` and `SwarmFiles.java`), because a web view can't.
- Opens `swarm://` links from other apps, and offers them beside `https` on invite buttons
  ([invite links](swarm-browser.md#invite-links)).
- Opens SWARM links shared to it, moving through the app's router so that calls go on.
  Links for other apps (mail, phone, `app.link`) open there.
- Opens ordinary websites in tabs of their own, see below.

## What it doesn't do

- Share the screen: Android's web view has no way to.
- Keep the microphone on while the app is in the background: Android silences it.
- Install a new version of itself without being told to: that ends the app, and calls with it.
- Keep the account when it is removed. Installing a newer version over it does keep it.

## The app updates itself

`AppUpdate.java` follows the desktop app's rules ([swarm-browser.md](swarm-browser.md#the-program-updates-itself)),
with the list `swarm-browser-android.json`. A new version is fetched in the background, on mobile data at most
once a day, and a button beside + installs it. **Get the newest version** in the menu
then stands out and names the version. Choosing it fetches the version first if that was not done yet, on any network. The first time, Android asks the member to allow
this in its settings. Before Android 12 it asks about each update as well. Versions before 1.8 have to be
replaced by hand once.

## Websites

A website gets a tab with a view of its own (`WebTabs.java`), laid over SWARM's page, which goes on
beneath. Unlike a member's site it has the network, scripts, storage and cookies, so it is kept apart
from the account by a web view profile, `web`: other storage, other cookies and other processes than
SWARM's, and no bridge to the app. Where the web view has no profiles (`MULTI_PROFILE`), websites
open in the person's browser instead.

- Back goes back in the website, then to the tab it came from. Home and SWARM's addresses go to SWARM's tab.
- A website leads into SWARM only by a tap, never by itself, and can't open a window without one.
- `http:` addresses are opened as `https:`; a website without a secure connection isn't shown.
- Camera, microphone and place are refused. Downloads are handed to the person's browser after
  a yes, and the menu
  has **Open in another browser**, which is also the way for sign-ins that refuse web views, as Google's does.
- The five tabs seen last stay loaded; others load again when shown. Bookmarks, history and saved tabs hold
  websites as full addresses beside SWARM's paths. Clearing the history doesn't clear cookies.

## The sandbox for members' sites

Other people's pages are hostile until shown otherwise. A frame inside the app's page
would share its process, and a page could still open a WebRTC connection. So
`SiteFrame` shows a button instead, and the site opens in a sandbox, `SiteActivity`:

- a process and data folder of its own (`:site`), ended when the site is closed;
- a sandboxed origin under `SITE_POLICY`, with no storage and no bridge to the app;
- every request refused, connections sent to a proxy that isn't there, and WebRTC taken
  away in every frame before the site's scripts run;
- every permission, dialog, file and way to another address refused. A tapped `swarm://` link
  brings up the app's own question, and only a yes closes the sandbox and opens that site.

A site stuck in a loop hangs only itself, and the bar above it still closes it. Where the
web view is too old for these protections no site is shown. Keep the policy in
`SiteActivity.java` equal to `SITE_POLICY`.

## Building

`npx vite build` in the repo root, then in `mobile/` (Node 24): `npm ci`, `npm run sync`,
and in `mobile/android`: `./gradlew assembleDebug`. `./gradlew connectedDebugAndroidTest`
runs `AppTest.java` on a connected phone or emulator: offline start, a call with camera
and microphone, saving a file, links, the bar, tabs and the drawer, and hostile sites.

`.github/workflows/android.yml` does this on an emulated phone when `mobile/` changes, and
on `main` puts `Swarm-Browser.apk` on the release `swarm-browser`. Each build gets a higher
version by itself (`scripts/app-version.mjs`).

The `.apk` is signed with the key in the repository secret `ANDROID_SIGNING_KEY` (a PKCS12
file in base64). Android accepts an update only from the same key. If it is lost, members
have to remove the app, and the account in it, before installing a new one.
