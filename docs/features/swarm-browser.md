# Swarm Browser

A desktop app for Windows, Linux and Mac, on Intel, AMD and 64-bit ARM, in `desktop/`. It is built on
[Electron](https://www.electronjs.org) (open source, on Chromium), because SWARM
needs a full WebRTC engine. People get it from `/download`. The Android app is in
`mobile/` ([swarm-browser-android.md](swarm-browser-android.md)).

## What it does

- Opens SWARM as its home page, under an
  address bar with Back, Forward, Refresh, Home and + (`/new-tab`,
  the slim page to search from and start a page; Ctrl/Cmd+T opens it too). The menu at the end has Settings, the legal
  documents and the version. **Address bar at the bottom** there moves the bar under the
  page, in every window (`src/barPlace.cjs`).
- The address bar (`src/address.cjs`) takes `home`, `home/wallet`, a full SWARM
  link, or a member's site such as `garden`, shown as `swarm://garden` and opened at
  `/sites/garden`, or a page of it such as `garden/about`. Other words search members' sites. Web addresses open as [websites](#websites),
  and the new tab has a button that searches the web.
- Typed pages go to the running app's router (a `swarm:open` event), not a fresh load,
  so peers and meetings stay connected (`browserWindow.cjs`).

## Invite links

- In the apps every invite button offers two links to the same page: `swarm://home/connect#peer-…` for people with
  Swarm Browser, and the `https` one for everybody else (`src/components/routing/InviteLinkChoice.tsx`,
  `src/lib/routing/appLink.ts`). The website can't tell whether the app is installed, so there it is always `https`.
  Recovery, HotBox and account merge links stay `https`, since they often go to a device without the app.
- The system hands a clicked `swarm://` link to the app (`src/links.cjs`), which opens it in a new tab of the window
  that is open, or after the saved tabs when it starts. The app registers itself on Windows; the `.deb`, the `.rpm`, a Mac and
  Android do it by their package. An AppImage is not registered: paste the link in the address bar.
- Only an address of SWARM is taken from such a link, by the address bar's rules. It opens a page and does nothing else.
- A web link (`http`, `https`) handed over the same way opens as a website in a tab of its own (`linkPlace`), and one to
  SWARM's own address as its page. The app does not ask any system to send it web links. SwarmOS sends them
  (`/etc/xdg/mimeapps.list` in `os/`), so that a link clicked in a document there opens. Such a link is never handed back to the
  system, which there would bring it straight here again. Files and other kinds of link are not taken.
- Posts, chats, the new tab's box and the fields for a peer or Recovery Link understand `swarm://home/…` on the website too.
  Mail and chat programs often leave `swarm://` as plain text that can't be clicked.

## Tabs, bookmarks, history and downloads

- **Tabs** sit above the address bar, wherever it is. + and Ctrl/Cmd+T open `/new-tab` in one, Ctrl/Cmd+W closes it,
  Ctrl/Cmd+Shift+T brings it back, Ctrl+Tab and Ctrl/Cmd+1 to 9 move between them. A middle or
  Ctrl/Cmd click on a SWARM link opens it behind. The tabs are there again at the next start.
- **One running page.** A second running page of SWARM gets no peers, because this browser's
  peer id can be online only once. So tabs share one page: each is a place with a Back and Forward of its
  own, and going to it moves the page there through the router (`src/tabs.cjs`), so peers stay
  connected. As with Back, what was typed in a form and not sent is not kept.
- **A meeting or Roleplay game goes on by itself** in a small bar while other tabs are used
  ([meetings.md](meetings.md)). Windows (Ctrl/Cmd+N) are separate running pages, as before.
- **The panel** beside the page has bookmarks (Ctrl/Cmd+D, or the star), history (Ctrl+H, Cmd+Y on a
  Mac) and downloads (Ctrl/Cmd+J). A download can be shown in its folder but not opened from here,
  since it may be a program.
- **The right mouse button** has Cut, Copy, Paste and Select all wherever something can be typed: in the address, in SWARM, on websites
  and in members' sites and games (`src/menus.cjs`). A site gets only these, never a line for its links. A copied picture, such as a
  screenshot, can be pasted into a chat or a new post.
- All of it stays on the computer (`src/library.cjs`: `bookmarks.json`, `history.json`,
  `downloads.json` and `tabs.json` in the app's data folder) and no page can read it. The part of an address
  after `#` is never kept, nor are sign-in, recovery and HotBox invitation pages, because those can carry keys.

## Websites

A website gets a tab with a page of its own (`src/webTabs.cjs`), laid over SWARM's, which goes on beneath
and keeps its peers. It has a session of its own on disk, `persist:web`: other cookies, storage and
processes than the account's, no preload, no Node, and no permission but full screen and copying.

- Back goes back in the website, then to the tab it came from. SWARM's addresses go to SWARM's tab.
- A website opens a window, SWARM or another program only within five seconds of the member's own press.
- Its files are saved like SWARM's. **Open in another browser** is in the menu, for sign-ins that refuse apps.
- Without Chromium's sandbox (the AppImage case below) websites open in the person's own browser.
- Closing the window to go on sharing ends them; they load again when the window is back.
- Links for other apps (`app.link`, `page.link`) go to the system. Clearing the history doesn't clear cookies.

## Private tabs

A private tab starts as nobody. The button with the crossed eye beside +, **New private tab** in the menu and
Ctrl/Cmd+Shift+N open one, and a right click on a link has **Open in private tab**. Its tab is purple and the bar
says **Private**.

- It has a page and a session of its own, in memory only (`src/webTabs.cjs`). SWARM finds no account there, so it
  runs as a guest, or as an account made or signed in to there, with a peer id and peers of its own, while the
  member's own page goes on beneath. This is the way to try SWARM as a second person on one computer.
- It shows SWARM and websites alike, and stays private wherever it goes: Home, Settings and a bookmark open in it.
- A website that SWARM opens there gets a tab that shares the session, and so does a window a website opens.
  SWARM runs in one tab of a session only, so a link to SWARM goes to that tab. Each new private tab is
  somebody else again.
- When the last tab of a session is closed, its account, cookies and storage are cleared. So make a backup
  or note the recovery details first if the account is to be kept. Nothing of it is in the history, the saved
  tabs or the downloads list, and it can't be reopened. A file it saved stays where it was saved.
- SWARM gets what it gets in its own tab (microphone, camera, screen, members' sites); a website gets what any
  website gets. SWARM's files are answered only to SWARM's own page, never to a website in the tab.
- There are none where websites are not shown (the AppImage case below), and none go on with the window closed.
- It hides nothing from the network: peers and websites see the same IP address.
- The Android app has no private tabs yet.

## Always from this device

The app never opens the hosted site. `connection.cjs` answers SWARM's address from the
newest checked copy on the device, online or not, so nothing the host adds to its pages
reaches a member. Only when a file on the device is missing or damaged is it fetched from
swarm-space.lovable.app (`fromHost`), and still shown under the
app's own address, because another address has no account. A file with a listed hash must
match it; a host's page brings files of its own, badge included. A refresh moves on to a release saved meanwhile, and `version.json` names
the newest saved one. Only the network clock asks a server for the time, GitHub's.

The app's address is `swarm.localhost` (`src/origin.cjs`). It is no domain: names ending in
"localhost" mean "this device", so nobody can own one, and only the app answers it. Members
see `swarm://home`. Links meant for other people name the public site instead
(`publicOrigin` in `src/lib/routing/publicOrigin.ts`), or `swarm://home` ([invite links](#invite-links)). The browser keeps a member's account
under this address, so **changing it again strands every account** unless the data is moved
first, with bobdub's approval.

## How an account moves

Before version 1.11 the account was kept under swarm-space.lovable.app. `src/start.cjs` moves
it before the app itself is loaded:

- `move/page/swarm-move.html` is shown at the new address, and opens a hidden window at the old
  one that only reads and answers. Every database and setting is copied, keys that can't be
  exported included. Each piece is read back and compared. Both pages come from the app, so
  this needs no network.
- Only then is `address.json` written beside the profile. A move that is cut off starts over at the next start.
  One that fails leaves the account where it was, and is tried again after a day or by a new
  version. Too little free space is said in a window.
- The old copy is kept. The menu switches between the two copies, with a warning. Deleting the
  account from the device deletes both (`wipeLocalSettings`, `move/otherCopy.cjs`).
- A folder chosen for storage has to be chosen again, and a personal server that lists the
  addresses it accepts needs `https://swarm.localhost` added.

The move must stay in the app: a member may update years later.

Requests are taken through Chromium's debugger interface (`Fetch.enable`) for this one
address. `session.protocol.handle('https')` looks simpler but takes every https request of
the page: other servers' CORS refusals, cookie rules, redirects and streams all stopped
working in a test. The interface doesn't see the file a worker starts from, so workers must
be built in (`?worker&inline`); what they fetch is seen.

The copy comes with the app and is then kept up to date from GitHub, not from the site:
`.github/workflows/app-release.yml` builds every release and puts it on the fixed release
`swarm-site` (`scripts/app-release.mjs`), once that exact commit has passed every test (`pr-checks.yml`): two packs of files, and `swarm-site.json`, the
file list with SHA-256 of each file (`build/offlineFiles.ts`), signed with the key in the
secret `ANDROID_SIGNING_KEY`. After each page load the app reads that list
(`src/updates.cjs`). It saves a release only when it is newer, the signature is ours,
every file matched, and its list names the app's address under `hosts`: a build that doesn't
know `swarm.localhost` would run the DEV test network there. This matters: running an old build over newer data on the device could
go wrong. The media pack is fetched only when a picture or sound in it changed.

While it stays open the app looks again every 3 hours, and tells the page about a release it
saved (`swarm:release`), so the page can offer it as it does when a peer has a newer one.

## The program updates itself

Each build has a version of its own: `desktop/package.json` gives the first two numbers, and
the number of the workflow run is the last (`scripts/app-version.mjs`). At the end,
`desktop.yml` signs a list of the files with their SHA-256, `swarm-browser-desktop.json`, with
the same key as above. The app reads it when it starts and every 3 hours, and uses only
a higher version whose file matches (`src/appUpdate.cjs`). What happens then depends on how
it was installed:

| Installed with | A new version |
| --- | --- |
| Windows installer, portable `.exe` | is installed without a window when the app closes, or at the next start if the computer was just switched off |
| AppImage | takes the file's place at once and is used from the next start |
| `.deb`, `.rpm` | waits for the **Update** button, because the system asks for the password |
| Mac | is not fetched: **Update** opens `/download`, because macOS lets an app replace itself only when it is signed with a certificate from Apple |

Each asks for the file of its own processor. The names without one are for Intel and AMD, those with `-arm64` for ARM, and
a Mac's say `-arm64` or `-x64`. The `.deb` and the `.rpm` put the app in the same place, so it looks whether the system's list of
installed `.deb`s has it. An Intel app that Windows on ARM or a Mac translates goes on with the Intel files.

**Update** appears beside the address when a version is ready, and **Get the newest version** in the menu
then carries a sign and the version. Choosing it fetches the version first if that was not done yet, or says
that this is the newest. If the system will not ask for the password, the app gives the command that installs
the `.deb` or `.rpm` it has fetched. It asks, restarts the app and brings the tabs
back. An installer that failed twice is not run again; the button then opens `/download`, as
it does when a file can't be replaced. Members' data is in another folder and is not touched.

Versions before 1.12 can't do this. Their members get one notice to install the newest by
hand (`src/lib/app/oldApp.ts`): only newer apps name their own version in `version.json`.

## Signaling: several doors at once

bobdub asked for this on 31 December 2026. Before two peers can connect, a signaling server has to pass their first
messages between them. Servers don't know each other's peers, so a page at one of them is out of reach for everybody at
another. Swarm Browser therefore stands at all of them for the page (`src/nearby/doors.cjs`), as `swarm://local/signaling`
(see [The swarm:// local services](#the-swarm-local-services)), and asks them one after the other when somebody is called:

1. **This computer and its network**: its own pages, and the Swarm Browsers on the same network (`src/nearby/network.cjs`).
2. **The signaling of this computer's own SwarmOS**, if it is one ([swarmos.md](swarmos.md)).
3. **SWARM servers**, up to four, which a person adds by name under *More*, *SWARM servers* (`src/signalingWindow/`,
   `src/signalingServers.cjs`): a friend's or a public one. People write and see `swarm://signal.example.org`; what is behind it only this program
   knows. That is always encrypted on the internet, and plain only at a private address (`192.168.…`) in the person's own home.
4. **PeerJS Cloud**, where every website and phone is. It is always there, so nobody on the web is out of reach.

- A call goes to one door at a time. It goes on to the next when a door says that it doesn't have that peer (`EXPIRE`), when
  the door closes, or when nobody answers within 6 seconds, so no server can hide a peer by keeping quiet. An answer goes back the way
  the offer came.
- Names anybody may take, such as the lobby's slots for newcomers, are asked for at PeerJS Cloud first and held at every door. A new account on
  the website therefore meets a Swarm Browser in the lobby as before, whatever else that one is connected to.
- Only PeerJS Cloud can say that an id is taken. Each server gets a token of its own, so none can take this peer's place at another.
- The page gets in only while a server on the internet does. Otherwise it is turned away and does what it always did: it tries PeerJS
  Cloud itself, and then the local network alone (next section). Changing servers never closes a link that is open (`retirePeer`).
- The local network is therefore in use whenever SWARM is on, and no longer only without the internet. Windows and a Mac may
  ask once whether the app may use it.
- A private tab gets no `swarm://local/signaling`. The Android app has none of this yet: it is at PeerJS Cloud, and at the local network without it.

## With no server at all

Peers find each other through PeerJS Cloud, never through the site. When that doesn't
answer, two things keep the mesh going:

- Links that are open stay open. The mesh changes signaling servers without closing them
  (`retirePeer` in `src/lib/p2p/swarmMesh.standalone.ts`).
- The app has a signaling server of its own (`src/nearby/`), last in the page's list
  (`nearbyEndpoint` in `src/lib/p2p/signalingEndpoints.ts`). It listens on `127.0.0.1`, for
  the app's own page only, and passes messages to the other Swarm Browsers on the same
  network, phones included. The lobby beacon then introduces newcomers as usual. The page
  asks every 30 s whether the shared server is back, and returns to it.

The local network is touched only while a page is connected: a multicast call to
`239.255.83.87:48387` every 4 s, and one WebSocket between each two devices that carries
peer ids and signaling messages. Windows may ask once whether the app may use the network.
It can't reach beyond that network: people in different places need a server on the
internet for their first contact. Networks that keep their guests apart block it.

## Sharing with the window closed

**Keep sharing files and sites when closed**, in the menu at the end of the toolbar, is off
until chosen. In SWARM it is *Settings, Storage, Share files when Swarm Browser is closed*. With it, closing the last window hides it instead, and an icon by the clock
opens it again or quits. Where the desktop has no such icons, starting Swarm Browser again
brings the window back. The page is loaded afresh as it goes out of sight, which ends any
call, so a closed window never leaves a microphone or camera on (`src/keepSharing.cjs`,
`src/tray.cjs`). The tabs wait as they were, and are there again when the window is.

A page that hangs never says that it may go. Closing its window or quitting gives it five seconds, and then ends it. Out of
sight, a page that answers nothing for two minutes is ended and loaded anew.

While no window is open, two limits hold: 1 MB a second and 50 GB a calendar month, until the
person picks others in Settings. They cover torrents, file pieces, Media Coins, the pages and files of
sites, pages of games hosted on this device, chat pictures, copies of arcade games, the files of site drafts for the member's other devices, files of a
GroupWare Node, the data of sealed coins that were sold, and the account parcels carried for other members. Chat, moves in a game, the records peers keep in step
and the member's own account are neither held back nor counted, and with a window open nothing is.
Once the month's amount is sent, nothing more goes out until the next month or until a window is opened.
A peer whose turn would come too late is told no, so that it can ask somebody else.

`swarm://local/sharing` gives the page the choice (`on`, `speed`, `data`), whether no window is open
(`out`) and whether this is SwarmOS's node (`node`). A `POST` of SWARM's own page changes the first
three. The app says `swarm:sharing` in the page whenever any of it changes. The page's side is
`src/lib/p2p/backgroundSharing.ts`: until the app has answered, nothing is shared.

## As the node of SwarmOS

`swarm-browser --node` (`nodeMode.cjs`, Linux only) starts the app without a window: SwarmOS does so before anybody opens the
browser ([swarmos.md](swarmos.md), *The node*). It is the same engine, with the same page and account, so nothing competes for
the identity. The page waits at `/sites` and the saved tabs are left as they are. Opening the browser is a second start, which
puts the window on what runs, through the router, without loading the page afresh. Both can start in the same moment: Chromium then turns one
away without telling the other, so every later start says twice what it wants, and is heard once (`oneApp.cjs`). A browser that was ended hard leaves a dead
lock, and two starts could each clear it away and both run on one account. So on Linux starts ask for the lock one at a time (`inTurn.cjs`). If the person was first, the later
`--node` only turns that app into the node. Closing the last window goes on out of sight, whatever *Keep sharing* says. Without that choice a node
with no window stays on SWARM but gives no files or sites away. With or without it, it mines nothing until a window is open. The page
is loaded afresh first, so no camera, microphone or shared screen stays on. Where SwarmOS's own engine has the account, closing the
last window closes the app, and *Keep sharing* is the engine's choice, which shares files as usual only while a window is open. After an update it starts again as the node, with its window.

`swarm://local/account` (`nodeAccount.cjs`) is there only while the set-up of SwarmOS waits for its SWARM account. A `GET` gives the
name. A `POST` with a salt of 16 bytes and 200,000 or 250,000 rounds gives the AES key PBKDF2 makes of the password, never the
password itself, and `{"made": true}` or `false` ends it. The page's side is `src/lib/app/nodeAccount.ts`, and
what it stores is what a sign-up stores. A private tab and a page of any other address get nothing.
As with any account, the page holds the identity's key once it has made it.
The page asks when it loads, and again when the node starts while the browser is open already (`swarm:account`).

## Publishing Desk

**Publishing Desk** in the menu, or under Apps in SWARM, opens a window of the app's own that shares YouTube videos on other
apps at set times ([publishing-desk.md](publishing-desk.md)). It also sends while its window is closed, if the app keeps running.

## The swarm:// local services

`swarm://local/<service>` names what SWARM's page may reach on its own computer. The list is in `src/main.cjs`
(`src/localServices.cjs`) and has five names: `mintme-bridge`, `signaling`, `publishing-desk`, `account` and `sharing`. The page asks the app's own address,
`/?local=<service>`, and is told a place on `127.0.0.1` under a word made anew at each start, open to the app's `Origin` alone.
It names no host, port, pool or path, and is never told a password. Any other name is a 404, and an ordinary `ws://` or `wss://`
call to `localhost` is refused as before. `/?mintme-bridge` is the older way to ask for the first, which installed releases of the site use.

### The miner's bridge

bobdub asked for this on 29 December 2026, as the one exception to "the browser is left as it
is for SwarmOS". On SwarmOS a member's Personal Server runs on the same computer, at
`http://localhost:7777` to `7799`. The MintMe miner needs a WebSocket to it, which a page
can't be given: it may not dial `ws://localhost`, and a WebSocket could carry the server's
password only in its address. So the app calls that bridge `swarm://local/mintme-bridge`, a
name it never dials, and Swarm Browser's own process holds the line (`src/mintmeBridge.cjs`):

1. The page asks the app's own address, `/?mintme-bridge`, which only this app answers
   (`connection.cjs`). Without a mounted Personal Server on this computer the answer is 404.
2. Otherwise Swarm Browser opens a place on `127.0.0.1` only, at a port of the system's
   choosing and under a 64-letter word, both made anew each time the app starts, and tells the
   page `ws://127.0.0.1:<port>/<word>`.
3. Only a WebSocket whose `Origin` is the app's address and whose path is exactly that word
   gets in, and two at most. A page of another address, a wrong word or anything added to it
   is turned away before the Personal Server hears of it.
4. For each line Swarm Browser reads the mounted server's port and password from
   `~/.config/swarmos-personal-server` (`mounted`, `servers/<name>`), dials
   `ws://127.0.0.1:<port>/mintme-bridge?pool=pool.webchain.network:2222` with the password in
   the `Authorization` header, and passes text both ways. The page never chooses the port, the
   pool or the path, and never sees the password. A port outside 7777 to 7799 is not dialled.

`address.cjs` and `links.cjs` know nothing of it: typed into the address bar or opened as a
link, `swarm://local/mintme-bridge` is only what it always was, the address of a member's site
named "local". On Windows, a Mac or a Linux without a SwarmOS Personal Server the answer is
always 404. The Android app has no such bridge. The runbook
(`docs/runbooks/personal-server-reference.md`) has the server's and the miner's side.

## Safety

- The page has no line to the computer: sandbox on, no Node, no preload. Only the
  toolbar and the screen picker have small preloads of their own.
- Three things on the computer are reached for the page, and only these: the MintMe miner's bridge of
  the SwarmOS Personal Server, signaling (see "The swarm:// local services" above), and the account that SwarmOS's set-up asked for
  ("As the node of SwarmOS").
  The page still gets no preload and no Node for it.
- SWARM's own page never leaves SWARM. Links to websites open in tabs of their own; links for other
  programs go to the system, and only `https`, `http`, `mailto` and `tel` are passed on.
- Permissions are a fixed list in `address.cjs`. Frames inside a page never get the
  microphone, camera, screen, clipboard contents or files.
- Screen sharing asks what to share every time (`screenPicker/`).
- An AppImage on Ubuntu 24.04 or later runs without Chromium's sandbox, because Ubuntu
  blocks it there. The `.deb` installs an AppArmor profile and keeps it.

## Members' sites

A member's site is a page somebody else wrote, so it is treated as hostile. The one way
to show it is `<SiteFrame document title onError />` (`src/components/sites/SiteFrame.tsx`),
used by both the viewer and the editor's preview. The rules are in
`src/lib/sites/siteSandbox.ts`: scripts and styles run, pictures, sound and fonts must be
inside the page (`data:` or `blob:`), and there is no network, storage, form, popup,
download or way to another address. Links to a `#section` scroll. A click on any other link is
passed up (`onLink`), and the app opens only `swarm://` links and other pages of the same site, after asking the member
([peer-sites.md](peer-sites.md#links-between-sites)).

- **On the website** the site runs two sandboxed frames deep, inside
  `public/site-frame.html`. The outer frame's policy also stops the site from sending
  itself elsewhere. Two gaps no frame can close: a determined page can open a WebRTC
  connection, which shows its visitor's IP address, and an endless loop can freeze the tab.
- **In Swarm Browser** both are closed. The site runs in a `<webview>` with a process of its
  own, and `desktop/src/siteSandbox.cjs` sets its terms whatever the page asked for: an
  in-memory session, no preload or Node, every permission refused, every request cancelled,
  and WebRTC and early connections sent to a proxy that isn't there.
- When the app runs without Chromium's sandbox (the AppImage case above) no site is shown;
  an explanation that points to the `.deb` takes its place.

`desktop/test/siteSandbox.test.cjs` runs hostile sites in the real Electron, without their
content policy, against listeners that notice any contact.

## Building

`npx vite build` in the repo root, then in `desktop/`: `npm ci`, `npm test`, and
`npm run dist:linux`, `dist:win` or `dist:mac`. For ARM there are `dist:linux:arm64` and `dist:win:arm64`; `dist:mac` builds
for the Mac it runs on. An `.rpm` needs `rpmbuild` (package `rpm`). `npm start` runs it unpackaged, and
`--smoke-test` opens the copy that came with the app, reports by exit code and never touches the
member's data.

`.github/workflows/desktop.yml` builds the site once, then the app on Windows, Linux and Mac, each on Intel and on ARM, and starts it there, when
`desktop/` changes, and on `main` replaces the files of the fixed release
`swarm-browser`. The files for Windows and Linux are published together or not at all, because SwarmOS gets its browser
from them. A Mac file whose build did not pass is left out of that version, since GitHub often has no Mac free: the
other files are published, a Mac keeps what it has (`readList`), and running the failed jobs again adds it. A run that
is started again after a newer one was published publishes nothing. `scripts/app-publish.mjs` uploads
all new files under other names first and then lets them take the names of the old ones, so a run that fails halfway leaves
the downloads as they were. Take new Electron versions regularly: they carry Chromium's security fixes, and
installed apps get them by themselves. Nothing is code signed yet:

- **Windows** warns of an unknown publisher.
- **A Mac** refuses the first start until the person chooses *Open Anyway* in *Privacy & Security*. The signature it has
  (ad hoc) names nobody; without it macOS would call the app damaged. A certificate and notarizing need a paid Apple
  Developer account. With one, turn `hardenedRuntime` on again and add the camera and microphone entitlements.
- **The `.rpm`** is installed with `sudo dnf install ./Swarm-Browser.rpm`. From Fedora 45 on `rpm -i` refuses packages without
  a signature, while `dnf` still takes a file it is given. `desktop/scripts/try-rpm.sh` tries it in Fedora and AlmaLinux.
