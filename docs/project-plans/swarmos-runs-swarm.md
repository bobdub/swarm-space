# SwarmOS runs SWARM, and the browser is its window

Requested by bobdub on January 1, 2027: "Make the OS run SWARM not the browser."

Status: steps 1 to 3 are built. Step 3 reaches people through the Update Manager once it passed in a whole SwarmOS (`os/test/look-node.sh`). Of step 4 the window is built.

## Why

SwarmOS was built around the browser, and so it has to ask the browser for everything: a backup takes the computer off SWARM, messages make no notice when the window is closed, the settings of SWARM are only on its page, and the Personal Server is linked by hand. These are one flaw and not four. SwarmOS has the internet connection, the drive and the start of the computer, so it should be the one that is on SWARM.

## What was found

SWARM's engine needs very little of a browser. The same code from `src/`, with nothing in it changed, runs in Node. Measured on January 1, 2027, on one computer:

- It is online 0.3 seconds after its start, links to another one and to Swarm Browser, and each proves to the other who it is.
- Swarm Browser took a file of 6 pieces from it in 0.7 seconds.
- It uses 100 to 130 MB of memory. The browser as the node uses about 320 MB, with nobody connected.
- Node, WebRTC and the engine together are about 32 MB to download, and 130 MB on the drive.

Not shown yet: finding each other through the public relays, and weeks of use.

## The rules

- **One person, one engine.** Two engines with one account would be two people on SWARM. The storage opens for one engine only, and the browser never runs its own beside the node.
- **Nothing is lost.** An account that is there is never replaced or merged. It moves only after the person's yes, with a backup first, and the browser's copy stays until the new one has proven itself.
- **One protocol.** The engine is the code of `src/`, never a second version of it. Everybody on SWARM keeps linking to everybody.
- **Only SwarmOS changes.** The website, Android and Swarm Browser on other systems stay their own engines.
- **No new rights.** The node runs as the person. It gives no files away until the person chose that, and it never mines. No page is told a password.
- **Camera, microphone and screen stay in the browser**, and end with its window.
- **It arrives through the Update Manager**, as an app of ours with its own copy of Node, because the image has none. It needs no new image.

## Steps

1. **The engine as a program of SwarmOS** (built). `os/node`: lasting storage (`src/storage.mjs`), what the engine expects around it (`src/globals.mjs`), the account the set-up leaves, the choice to share, and a socket that only the person can open. It is tested with every pull request.
2. **The browser as a window on it.** SWARM's page in Swarm Browser asks the node for its storage, its peers and its identity, through the app (`swarm://local/...`), and starts no engine when a node answers. Calls and the 3D world run in the page, with the connection set up by the node. This comes before anybody's account moves, because an account in a place the browser can't show is of no use.
   - **Storage** (built): the page's IndexedDB at the other end of a line (`src/lib/osNode/remoteStorage.ts`), served by the node (`storageDoor.ts`) at a socket only the person can open (`door.ts`). Page and engine see the same databases and never write at the same time. SWARM's own store (`src/lib/store.ts`) ran on it in a Chromium page on January 1, 2027.
   - **localStorage** (built): the page reads it without waiting, so it gets a copy before it starts (`src/lib/osNode/remoteLocal.ts`, served by `localDoor.ts`), and both tell each other what changes. When both change one thing at once, they end with the same.
   - **Connections and identity** (built): the page's mesh is the node's (`src/lib/osNode/remoteMesh.ts`, served by `meshDoor.ts`). The page is no peer of its own: it says, hears and fetches as the node, and others see one person. What a page reads without waiting, such as who is connected, is a copy that the node keeps true. TypeScript refuses to build when the mesh gets a word the page doesn't have here.
   - **Services** that answer others for the account (sites, recovery vaults) have one owner at a time (built): the window that is on the mesh, and the node while there is none (`engine.ts`). So nobody is answered twice, and the page needs no second version of itself.
   - **Keys** (built): a key that scripts may not take out goes over the line too, and scripts can't take it out on the other side either (`keepKeys` in `wire.ts`).
   - **Recordings** are Blobs, and a folder a person chose is a handle. The node keeps neither, so these two databases stay in the browser (built).
   - **One window at a time is on the mesh** (built), as with two tabs of a browser today (`meshTab.ts`).
   - **The page comes from the node** (built): page and engine share the databases, and their versions are in the code. So both have to be of one release. `vite build --mode swarmos` makes the page that starts at `src/swarmos.ts`, and Swarm Browser shows it when a node answers (`desktop/src/osNode.cjs`). Once the account lives in SwarmOS (`~/.config/swarmos-engine` says so) the app waits for the node, and never starts an engine of its own by itself. Private tabs never get the node.
   - **Tried in Swarm Browser** on January 1, 2027, by hand: the same person and peer as the node, linked to another, a file fetched, nothing stored in the browser's own databases, and back by itself after the node was stopped and started. A meeting between two such browsers carried sound and picture both ways, and ended for both when one left. Not tried: two windows, and a call over the internet.
3. **The account lives in SwarmOS.** New SwarmOS: the set-up makes it there. SwarmOS in use: the offer to move it, one click, with the backup before it. The app goes out to people with this step.
   - **The move** (built): `swarm-node move` takes the account and is on no SWARM meanwhile. Swarm Browser's page reads what the browser has, gives it to the node and compares each piece after reading it back (`src/lib/osNode/move.ts`). Only then `~/.config/swarmos-engine` is written, and the account lives in SwarmOS. Whatever fails or stops before that changes nothing. The browser's copy is only read.
   - **Keys that no script can read** go along, or what they close would be lost. The page puts them in its own history entry, where Chromium writes them out for the app (`desktop/src/closedKeys.cjs`). The app listens to that only while the node says a move is under way, and each key is tried against the old one before it counts.
   - **Tried in Swarm Browser** on January 1, 2027, by hand: an account with 200 MB beside it moved in 15 seconds, and the page came back as the same person.
   - **The offer** (built): once after the engine was installed, and later under *Settings, Move my SWARM account into SwarmOS* (`move-account`). It makes a copy first, `~/.local/share/swarmos-before-move.tar.zst`, which leaves out large files. Those stay in the browser's own storage, like everything else there.
   - **Which engine runs** (built) is decided in one place, `/usr/lib/swarmos/node`. Where no browser ever had an account, it lives in SwarmOS from the start.
   - **Backups** (built) have the account from where it lives, and put back the place along with it.
   - **The package** (built): `swarm-node` (`os/apps/node`), 44 MB, with its own Node and its own page, for both processors. Its number in `os/apps/node/version` is raised by hand: a change in `os/node` or `src` reaches SwarmOS only with a higher one.
   - **While no window is open** (built) the engine takes private messages in and SwarmOS says who wrote (`messages`, `notice.ts`). It also answers for sites, recovery vaults, HotBox Shares, the member's own bots and the arcade. Each of these has one owner at a time, as above.
   - **Computers on the same network** (built) find each other as before, and SwarmOS's own signaling is used.
4. **One place for everything.** A SWARM window of SwarmOS's own: chats with notices, the Personal Server (linked by itself), shared files, torrents, sites, and how much is shared. A backup no longer closes the browser. The manifold (`uqrcd`) says how busy the computer is, and the node goes slower by it. It advises and never decides, as everywhere.
   - **The window** (built, `os/files/usr/lib/swarmos/swarm-window`, **SWARM** in the menu) asks the engine through its door (`os/node/src/chats.ts`): how SWARM is, private messages to read and write, how much is shared, and the way to the Personal Server, files, torrents and sites. A click on a notice opens the message. While a page of the browser is on the mesh the messages are the page's, and the window says so. Pictures, reactions, group chats and calls stay in the page.
   - **A backup leaves the browser open** (built): the engine holds the account's file still (`storage.hold`), and the browser's folder is copied as of one moment (`backup`).
   - **The Personal Server links itself** (built) when it is made, as the person then says what it is for. One from before gets a button, because linking moves files onto it. Only SWARM's page copies to it, so nothing goes there while no page is open.
   - **The pace** (built) follows the gate of `uqrcd`, and a call between linked computers (`os/node/src/pace.ts`).

## Open

- These still need the browser open, and worked with its hidden page before the move: hosted pages (their games run in a page's frame), what the member's own other devices are kept up to date with (`accountMirror.ts` holds state of the page in memory, so two at once could undo each other), pictures in chats, and the coin services.
- The browser's old copy keeps its space until a later version offers to remove it.
- A full backup of a moved account, put back on a SwarmOS without the engine, shows the browser's older copy until the Update Manager has installed the engine.
- Calls need nothing more: the page makes their connections for sound and picture itself, as before, and only their set-up goes over the mesh.
- The data of somebody who used SWARM in the browser for a long time has to be copied out of the browser's storage once (step 3), at about 14 MB a second on one computer. Many gigabytes were not tried.
