# SwarmOS

A small system that a computer starts from a USB stick, straight into Swarm Browser. It is in `os/` and is a
product of its own: it installs the published `Swarm-Browser.deb` as it is, and nothing in `desktop/` knows about it.
The same desktop also comes for a computer that keeps the system it has: as `SwarmOS.deb` and `SwarmOS.rpm` [on top of another Linux](#on-top-of-another-linux),
as `SwarmOS-Overlay.exe` [on top of Windows](#on-top-of-windows), and as `SwarmOS.dmg` [on top of macOS](#on-top-of-macos). On Windows
the image itself runs too, and that is the file people get there: `SwarmOS.exe`, the whole SwarmOS [in a window](#in-a-window-on-windows).
The workflows `swarmos.yml`, `swarmos-windows.yml` and `swarmos-window.yml` build all four and start them. On main, what passed is published on the
GitHub release `swarmos`: the image as one file `SwarmOS-<version>.iso` (the build refuses one of 2 GB or more, which a release does not take, because bobdub wants nothing to join), and only the newest, `SwarmOS.deb`, `SwarmOS.rpm` and `SwarmOS-arm64.rpm`,
`SwarmOS.exe`, `SwarmOS-Overlay.exe`, `SwarmOS-Overlay-arm64.exe`, the signed list `swarmos.json` that a SwarmOS in use reads to update itself, and the signed list
`swarmos-app.json` that `swarm-get` reads for the packages. A pull request publishes nothing.
The image also comes for 64-bit ARM computers, as `SwarmOS-<version>-arm64.iso` with a list of its own: see [On ARM computers](#on-arm-computers).
People get them from `/download` (`src/pages/Download.tsx`). For Windows it offers `SwarmOS.exe`, because bobdub wants every
download to be the same system: the same programs and the same layout as on the stick. `SwarmOS-Overlay-arm64.exe` is offered
beside it, said to be only the desktop, since the app does not start the image on Windows on ARM yet. `SwarmOS-Overlay.exe` is on the release only. For Bootable OS it asks for the processor and links the newest
`SwarmOS-<version>.iso` (or `-arm64.iso`) itself, finding the name through GitHub's list of the release
(`src/components/BootableDownload.tsx`), with the release page when GitHub can't be asked. It never links a plain
`SwarmOS.iso`: no publishing step replaces one.

## Small updates

A changed menu, set-up page, setting, tool or service reaches a SwarmOS in use as a small update, and not as a new image.
bobdub asked for that on 1 January 2027: an image is 1.8 GB and takes an hour to build and try, for what is often one file.

- **What it is**: everything in `os/files` as the package `swarm-system` (`os/apps/system/build.sh`), about 0.3 MB. It is on the
  signed list of our apps (release `swarm-apps`), so the SwarmOS published on 30 December 2026 takes it already, with
  `sudo swarm-get update` and `sudo swarm-get upgrade`. From then on the Update Manager installs it with its *Update* button.
  The same package is in the image. Its version is the time its files last changed on main.
- **What it can't carry**: other Ubuntu packages, the kernel and drivers, and what runs before the system is there (`data.sh`,
  `casper.conf`, the initramfs hook, the start menu). Nor does it touch the key and the place that updates are trusted by.
- **When an image is built**: bobdub says when. On main one is built only when the number in `os/image` was raised (`os/needs-image.sh`), which nobody does before that. A pull request that changes
  what only an image can carry builds one to try it, and publishes nothing. `os/apps/system/needs` names the oldest image the
  update works on. An older SwarmOS is told to fetch the newer system first.
- **What a change needs besides its files** goes into `settle`, which runs after every update and when the image is built: that is where
  a service is turned on. Files for `/etc` lie in `/usr/share/swarmos/etc`, and `settle` puts them in place, because some belong to Ubuntu's packages.
- **It is in use after a restart.** What is open goes on with the older files until then.
- **Before it** a slim copy is kept (`snapshot`, in `/var/lib/swarmos/snapshot`): the settings (`~/.config` without the browser and caches,
  Wi-Fi, time zone, the computer's name), the SWARM account (the browser's database and small files, and what lies beside the
  database while that is under 100 MB). It is a few megabytes, and the one before it is kept too. SwarmOS's own files that the update
  replaces are kept beside it (`/var/lib/swarmos/parts/before`), and stay those of the last desktop that came up until the update has started. The package makes it itself, so it is made whoever installs the update. If there is no room for it, or the browser writes
  all the while, the copy is made without the account, and the update goes on. A newer image has one made as well, before it is fetched.
- **If the desktop does not come up** in two starts after an update, the third start puts the older files back and says so
  (`parts-guard`). That update is not offered again, the next one is. This covers only SwarmOS's own files. It does not cover a
  start that stops before the system runs, which the small update has no part in, or a damaged drive. For those, write
  the image to the stick again: the account stays.
- `os/test/update.sh` tries it on the published image: the update with its own `swarm-get`, everything `look.sh` looks at afterwards,
  a full backup on a stick, and an update that does not start.

## Backup

*Settings, Backup* (`backup`):

- **Go back** to the settings, or the settings and the SWARM account, of the slim copy from before the last update. What the account was
  until then is set aside in the browser's folder (`replaced`) until the next time.
  A choice that nobody had made by then (background, bar, keyboard, when the screen goes dark) is open again. Networks that were added since
  stay, and so does the choice about signaling: only the person's own yes lets others in.
- **Make a full backup** on a stick or disk that is open in Files: the whole home folder with the account, files, added programs and Personal
  Servers, closed with a password of its own (gpg, AES-256). It is read back before it counts as made. It comes in parts under 4 GB, because most sticks
  take no larger file. Not in it: the system, the start password, the administrator's name and the Wi-Fi passwords.
- **A full backup leaves everything running** once the account lives in SwarmOS. Its engine leaves the account's file as it is for that long and writes
  beside it (`swarm-node hold`), and the browser's folder is copied as it was at one moment. What happens after the start is for the next backup. If
  the engine stops meanwhile, the backup counts as failed.
- **The browser is closed for the others**, and for a backup of an account that still lives in it, because the account has to be copied or replaced whole. Once it is done, or could
  not be, SwarmOS goes back on SWARM by itself, with no window. Who had left SWARM before stays away (`os/test/backup_test.py`).
- **Put a full backup back**: it is read through first, and nothing changes when the password is wrong or a part is missing. The browser's folder is
  replaced as a whole, other files with the same names are replaced, and the rest stays. All of this has the rights of the person and
  not of root, so a backup from elsewhere can't change the system. After putting it on a second computer, use one of the two at a time:
  SWARM takes them for the same device.

## What is in it

- **Ubuntu 24.04** with Ubuntu's own kernel, drivers and firmware, because that is what the `.deb` is tried on
  (`desktop.yml`) and its signed start files work with Secure Boot. `os/packages.txt` lists what is installed.
- **Swarm Browser**, opened at the start with its window filling the screen. Signing in to SWARM happens there, with the
  account's key, as on any computer. The system itself asks for one password, chosen in the set-up: at every start, and for `sudo`.
- **A bar** along the bottom: the menu, the browser, settings, open windows, network, sound, battery and time. Settings
  has Wi-Fi, sound, screens, keyboard, time zone, the background, the place of the bar and the password.
- **A menu** behind the first button on the bar: tools (files, calculator, terminal, text editor), the applications by kind with
  Ubuntu's App Center first, the Software Manager, the Update Manager, settings, the welcome, and *Restart*, *Sleep* and *Turn off*.
- **Programs to create with**: Blender, Kdenlive, OBS Studio, Krita, GIMP, Inkscape and Audacity, as Ubuntu 24.04 has them.
  The image has to stay one file under 2 GB. If it ever gets too large, bobdub wants OBS Studio to leave first. KolourPaint
  left already, since GIMP does what it did.
- **A set-up** at the first start, before the browser opens (`setup`), in the order bobdub laid out. *Next* goes on, *Skip*
  leaves a page as it is, and closing the window leaves the set-up. The user name and password have no *Skip*:
  1. **Welcome.**
  2. **This computer**: its name, the administrator's user name and the password. bobdub wants one key for the system, so it is
     one password: asked for at every start, where it keeps the drive closed, and by `sudo` (see *The password and the
     administrator*). The computer's name is kept by `computer-name` and given to the system at every start (`swarmos-name.service`), because
     casper names the computer `swarmos` each time before that. So a new name is used from the next start. *Settings* has it too.
  3. **Network**: says what the computer is connected through. Without a cable it lists the Wi-Fi in reach, the strongest first,
     asks for the password of the one chosen and joins it (`nmcli`, with the password handed over in a file and never as a word of
     the command). A Wi-Fi that wants more than a password (802.1X, WEP) is left to the network icon on the bar.
  4. **Your SWARM account**, if SWARM is in reach: *Use the name ...* opens the browser on the sign-up with the user name filled in
     (`swarm://home/auth?signup=1&name=...`, read in `src/pages/Auth.tsx`), *Custom account* opens it empty. **The password is
     not handed over**: the person types it in the sign-up. A link that could fill in a password would let whoever sent a link
     choose someone's password, and the page can't tell SwarmOS's link from another. Without internet the page says how to get
     it, and can be passed.
  5. **Help others connect**: whether this computer introduces other people's peers too (see *Signaling*). Only *Accept* starts that.
  6. **Time and date**: first *Where are you?* (`place`), one window where a country or city is typed or picked from a list that
     scrolls. bobdub asked for it on 31 December 2026, in place of a list of every time zone. *Settings*, *Time zone* opens the
     same window. Then whether the network sets the clock. Without that, the date and time by hand.
  7. **About SWARM**, with *Learn more* for the pages below.
  Where a step takes a moment (keeping the password, looking for Wi-Fi or for SWARM), a small window says so (`busy` in `setup`).
- **A lock** (`lock`): the screen asks for the password again after *Sleep*, once it went dark by itself, from *Lock* in the menu and with the Windows key and L. It is the one password of the set-up, checked by
  `xsecurelock` against the system's own list, which `start-password` fills. `xss-lock` (openbox `autostart`) starts it. Without a
  password nothing is locked, and *Lock* says to choose one.
- **Screenshots** (`screenshot`): the Print Screen key takes a picture of the whole screen, with Alt only of the window in front. It is
  kept in *Pictures*, *Screenshots*, and is on the clipboard at once, so it can be pasted into a chat, a new post or a drawing program.
  It goes nowhere else. Openbox runs it (`build.sh` puts it in the place of `scrot`, which Ubuntu's settings name and the image doesn't have). While
  a menu is open, or the screen is locked, the keyboard belongs to that, and the key does nothing. `SwarmOS.deb`, `SwarmOS.rpm` and
  `SwarmOS-Overlay.exe` leave the key to the system they run on.
- **The screen stays on** (`screen-off`): X would turn it dark after ten minutes without a key or the mouse, and lock it, also in a
  call or while a gamepad is used. Behind the lock Chromium counts the browser's page as hidden and slows it down. So the screen
  goes dark by itself only after a time chosen under *Settings*, *When the screen goes dark* (kept in
  `~/.config/swarmos-screen-off`). `SwarmOS.deb` and `.rpm` never do it on their own screen; the desktop underneath still may.
- **Other drives**: a stick, card or USB disk that is plugged in is in Files on the left, opens with a click and has an eject
  button (`udisks2`, `gvfs`, which also give Files its wastebasket). `61-swarmos-drives.rules` keeps out SwarmOS's own drive and
  **the computer's own disks**, which SwarmOS leaves alone.
- **What opens a file** (`/etc/xdg/mimeapps.list`): a PDF the document viewer (Evince), a zip or other archive Xarchiver, music and
  films mpv, a picture the image viewer. Without the list the system takes whichever program says first that it reads the kind, which
  was GIMP for a PDF and Audacity for a song. A web link clicked in another program, such as one in a document or a program's Help, opens in Swarm Browser in a tab of
  its own: the list names `swarmos-web.desktop` for `http`, `https` and `swarm` links, which starts the browser by its plain name (the browser's own entry starts it by a path with a space in it, which `xdg-open` can't read, so Qt programs such as Krita opened nothing with it), and the browser takes such a link from outside (`linkPlace` in
  `desktop/src/links.cjs`) from the version after 0.453 on. An older browser only comes to the front.
- **A welcome** (`welcome`): seven short pages on what SwarmOS is, how it differs from a regular system and how to arrange
  it. The set-up's last page leads to them, and the menu has them for later.

## Trying it

Write `SwarmOS.iso` to a stick of 8 GB or more with balenaEtcher, or Rufus in its *DD image* mode. **Everything on the
stick is lost.** Then start the computer from it (often F12, F9 or Esc while it starts). In VirtualBox, choose the
`.iso` as the disc of a new 64-bit Ubuntu machine with 4 GB of memory.

The start is not black while it works: before the desktop, the bare screen says that SwarmOS is starting, that the
place for the account is being made (the first start from a drive), and that the account is open (`swarmos_say` in
`data.sh`). The place is made without writing out all its tables and its journal (`lazy_itable_init`, `lazy_journal_init`):
on a large, slow stick that was minutes, at the first start on bobdub's own computer about three.

Rufus asks how to write, and recommends *ISO Image mode*, which copies the image's files onto the stick. A computer
starts SwarmOS from such a stick too, but the stick is then one place for files: there is no room for the account, and no
image to put a newer one over. SwarmOS says so when it starts (`warn-unsaved`), and how to write the stick again.
On such a stick the start only reads the list of partitions (`swarmos_free` in `data.sh`) and never opens the stick to
write: that makes the computer read the list again, and for that moment casper finds no image and gives up for good.

If the computer does not offer the stick at all: the start files are Ubuntu's, signed with Microsoft's key of 2011
for other systems. A computer whose Secure Boot does not trust that key passes the stick over without a word. Its
firmware settings then have *Allow Microsoft 3rd Party UEFI CA*, or Secure Boot can be switched off there.

The start menu also has *safe graphics*, for a screen that stays black, *save nothing this time*, *Install on a disk of this
computer* and *Erase the saved account*. The last two ask once more.

A newer version is written to the stick the same way. The account stays (below), but save its Recovery Link first all the same.

## The desktop

- **The menu** (`start-menu`, `start-menu-list`) is drawn by jgmenu in the colors of the bar. *Applications* lists every program that
  announces itself, those of the image and those the person added, by kind. What the menu has a place for already is left out there.
- **Arranging it**: the Windows key with ← or → puts a window on that half of the screen, with ↑ it fills the screen and with ↓ it gets
  its size back (`openbox.sed`). The bar can be at the top (`bar`), and the background can be a picture of the person's own
  (`background`). Both choices are single files in the home folder, so they go along to a newer image, and the bar's settings stay the image's.
- **More than one screen**: every screen has a bar with the menu and the windows that are on that screen (`tint2rc`); network and sound
  are on the main one. A window opens where the pointer is, so on the screen whose menu was used. Dragging its title, or the Windows key
  and Shift with ← or →, takes it to another screen, and a window that filled its screen fills the other (`openbox.sed`). Swarm Browser
  runs once, so its button on the second bar brings back the window that is open, wherever that is. `os/test/screens.sh` tries this on
  two screens of different sizes.
- **The background** is drawn by `os/art/background.py` and kept in the repository, so the build needs nothing to draw with.
- **The Software Manager** (`software`) adds programs from [Flathub](https://flathub.org) with flatpak, for this person only. That needs no
  administrator, and what is added is kept in the home folder: with the account, behind the start password, and through a newer image.
  Each added program runs in a box of its own. It suggests a few (`/usr/share/swarmos/software`) and searches the rest. Without a place
  to keep things it asks first, because the program would sit in memory. What is part of the image is not listed: it can't be taken away.
  The first program brings the base all of them run on, 2.1 GB with a small program, so it asks for 2.5 GB free before the first and
  1.5 GB after. An 8 GB stick leaves about 4.5 GB for the account, which is one or two programs: use a larger stick to add more. An add
  that fails or is stopped takes away again what it had brought.
- **Ubuntu's App Center** (the snap `snap-store`) is in *Applications*, because bobdub asked for it. It adds snaps from the
  [Snap Store](https://snapcraft.io/store). It is **not in the image**: with the snaps it runs on it is 1.2 GB, which an image of one file under 2 GB has no room
  for, and it shows nothing without the Snap Store anyway. The welcome has a page *Get the App Center* that recommends it and fetches it (`app-center --get`), and its entry in the
  menu (`app-center`) asks, then fetches it from the Snap Store and opens it. With an account that happens once, and after a newer SwarmOS it comes back by itself like every
  other snap (below). Without an account it lasts until the computer is switched off.
  - **What it adds becomes part of the system**, not of the home folder, and may be given the whole system. It asks no password
    for that, because nobody here has one (`50-swarmos.rules`). See *Safety*.
  - Without an account, what is added lies in memory and is gone at the next start.
  - **Nothing is fetched unasked** (`snaps`): snapd's own updates are held, as they are half a gigabyte for what the App Center
    runs on. The App Center updates what the person tells it to.
  - **A newer SwarmOS brings its own system**, so the snaps a person added go with the old one. Their names stay
    (`swarmos_snaps` in `data.sh`) and they are fetched again at the next start with a network (`snaps`). What they kept in the
    home folder (`~/snap`) was never gone. A name the Snap Store no longer has ends up in `/var/lib/swarmos/snaps.gone`.
- **The node** (`swarmos-node.service`, `node`): SwarmOS itself is on SWARM, which bobdub asked for on 31 December 2026. It is
  Swarm Browser's own engine without a window (`swarm-browser --node`, [swarm-browser.md](swarm-browser.md)), so there is one identity
  and one line to the mesh. The desktop starts it before the browser. Opening the browser puts a window on it, with the tabs of the last
  time, and closing that window leaves it running. *Leave SWARM and quit*, at its icon on the bar, ends it until the next start.
  - **Files are shared without the browser only when the person chose it**, which bobdub asked for on 1 January 2027: *Settings, Storage,
    Share files when Swarm Browser is closed* in SWARM, with limits for speed and data ([swarm-browser.md](swarm-browser.md), *Sharing with
    the window closed*). It is off at first. With no window open the node never mines.
  - **One set-up, one account.** The set-up offers to make the SWARM account with the user name and the password it just asked for.
    The person accepts SWARM's terms there (`TOS.md`). It needs no internet. *Another account* and *Skip* leave it as it was before.
  - **No page is told the password.** `node account` leaves it in memory, in a file only the person reads. The browser's own program reads
    it, makes the keys that close the account from it, and gives SWARM's page only those (`swarm://local/account`). The page makes the
    identity's key, as at any sign-up. Then the file goes. An account that is there already is never replaced.
  - **One password stays one.** When the account's password is changed in SWARM, SwarmOS asks whether to use the new one at the start and
    for `sudo` too (`swarm-account`, `follow`). Changed under *Settings, Password*, only SwarmOS has the new one, and that window says so.
  - **It never holds the computer up.** A page that hangs is ended when its window is closed, and also when nobody sees it
    (`PATIENCE` in `desktop/src/browserWindow.cjs`). A browser that can't start is tried four times in ten minutes, not for ever.
  - **A new version** takes the place of the one that runs, which starts anew by itself once no window is open
    (`desktop/src/replaced.cjs`). The browser's own package brings its AppArmor profile and loads it.
  - **SwarmOS in use before this** keeps its accounts as they are, with the offer to link them (below). Its node runs too.
  - The browser and SwarmOS are updated apart from each other. With a browser from before this, the set-up offers the sign-up in the browser.
  - **Without the browser at all**, which bobdub asked for on 1 January 2027. The package `swarm-node` (`os/apps/node`, from `os/node`) runs
    the same engine as a program of SwarmOS, with its own storage in `~/.local/share/swarmos-node`, and Swarm Browser is its window.
    There is still one node: this one once the account lives in SwarmOS (`~/.config/swarmos-engine` says so), and the browser until then.
    `/usr/lib/swarmos/node` decides. An account in the browser moves only after the person's yes (`move-account`, offered once and in
    *Settings*), with a copy made before, and the browser keeps what it had. The steps are in
    [swarmos-runs-swarm.md](../project-plans/swarmos-runs-swarm.md).
  - **SWARM** in the menu (`swarm-window`) is a window of SwarmOS's own on that engine: how SWARM is, private messages to read and write, how much is
    shared, and the way to the Personal Server, files, torrents and sites. A click on the notice of a message opens it. While Swarm Browser shows
    SWARM the messages are there. Pictures, reactions, group chats and calls need the browser.
  - **While the computer is busy** the engine gives files more slowly: it asks the manifold's gate every ten seconds, and goes on with 0.2 MB a second
    at *throttle* and 0.05 at *defer* or during a call with a linked computer, until three looks in a row were calm (`os/node/src/pace.ts`). A limit
    the person chose stays the lower one. Without a manifold nothing is slowed, and what a page of the browser sends by itself isn't either.
- **Signaling** (`swarmos-signaling.service`, `signaling`), which bobdub asked for on 31 December 2026, starts with SwarmOS and
  passes on the first messages between peers, so that they can connect: `OFFER`, `ANSWER`, `CANDIDATE`, `LEAVE` and `EXPIRE` with the
  fields PeerJS gives them, and nothing else. It is `personal-server-run --signal-only 7776`: a server without a folder
  or a pool, so there is nothing else in it to reach. *Settings, Signaling* and the welcome's page *Help others connect* choose who may use it
  (`~/.config/swarmos-signaling`):
  - **Only this computer**, until something else is chosen: it listens on `127.0.0.1`, refuses whatever comes from a web page, and lets in only who knows
    its password. That is a word made at each start, in a file only this person reads (`$XDG_RUNTIME_DIR/swarmos-signaling`), and Swarm Browser's
    own program says it, never the page. So a tunnel that still runs from before leads nobody in.
  - **Everybody**, only after *Accept*: anyone who can reach the computer, without a password. SwarmOS opens nothing in the router, so from
    outside that takes an `https` address of the person's own, such as a tunnel to port 7776. One address may have 16 lines, all together 200, and
    one line 150 messages at once and then 20 a second. Whoever comes through a tunnel counts as this computer, so there only the 200 hold.
  - **Off**: nothing runs, also not after the next start.
  - The mounted Personal Server has the same at `/signaling/` and goes by the same choice (its own password is the one asked for), but only ever answers its own network. A yes
    that is taken back also ends the lines that are open, there within two seconds.
- **The Personal Server** (`personal-server`), in *Applications*, is a server of the person's own for SWARM's encrypted storage
  ([contract](../runbooks/personal-server-reference.md)). It asks for a name and a password, then shows how to use it: what to paste under
  *Settings, Storage, Personal Servers* in SWARM, with a button to copy each. The password is the bearer token.
  Once the account lives in SwarmOS, a new one is linked to SWARM by itself, and one that was there before with the button *Use it in SWARM*
  (`os/node/src/servers.ts`). As with any linked server, large files then move onto it while SWARM is open, so it has to stay mounted. Removing it
  on SWARM's settings page stays so, until the button is pressed again.
  - It is also the MintMe miner's way to its pool, for Swarm Browser on the same computer only: `/mintme-bridge` is a WebSocket
    that answers nobody else, needs the same password and leads to `pool.webchain.network:2222` alone
    (`docs/runbooks/personal-server-reference.md`, "Mining through a Personal Server on the same computer").
  - The server (`personal-server-run`) is Python's standard library, kept running by systemd for the person
    (`swarmos-personal-server.service`), also after the next start. It has no more rights than the person.
  - **It has a drive of its own**, `/run/media/swarm/<name>` (where a stick would be mounted too; `swarmos-media.conf` makes the
    place), which is in Files on the left with an eject button. `bindfs` mounts it without an administrator. What it holds lies in
    the account, in `~/.local/share/swarmos-personal-server/<name>`, so it is as large as the drive the account is on. The drive is
    **not in the home folder**: nobody but the person may look into it, not even root, and `install-disk` copies the account as root. The
    server mounts the drive, writes nowhere else, and answers 503 rather than "not found" if the drive has just gone.
  - **It is unmounted in Files**, like a stick. The server then ends, and stays off at the next start; switching the computer off is
    not unmounting. Nothing is deleted. Opening the app then offers *Re-mount* and *Create new*, which makes another server beside the
    old one. One is mounted at a time.
  - Opened while mounted, the app shows how to use it in SWARM, with *View drive*, and how to unmount it. It never unmounts.
  - `session` sets `LANG`, because without it yad refuses to open a window with a letter such as "…" in it.
  - The first ones were a folder `~/Personal Server/<name>` with a bookmark. The server moves what such a folder holds into its drive.
  - `http://localhost:7777` is for Swarm Browser and other browsers on this computer. The address on the home network works in Chrome and
    Edge on another computer, which ask first. **Swarm Browser does not reach it**: tried with its Electron, Chromium blocks plain http
    from a secure page to any other computer there.
  - It answers only this computer and private networks, and slowly to a wrong password. On the network the password travels
    unencrypted, so whoever runs that network could read it. The pieces are encrypted by SWARM before they are sent.
  - It keeps 512 MB of the drive free, because the account lies there too.
  - `SwarmOS.deb` and `SwarmOS-Overlay.exe` don't have it. `SwarmOS.exe` has it, being the image.
- **The Update Manager** (`updates`) asks for the newest SwarmOS desktop ([small updates](#small-updates)), our apps and Swarm Browser, believes only
  the lists we signed, and installs them in one go through `install-updates`, which is `swarm-get`'s own `update` and `upgrade`. It also updates what the
  Software Manager added.
- **The system underneath is updated there too**, now and then, without a second stick. The Update Manager asks the release `swarmos` on GitHub for the
  newest image. `install-system` fetches it into the account, as root and taking nothing from whoever started it: only a newer
  SwarmOS from a list we signed, of which every part is as the list says (`verify-system`). What comes over the network is read by
  a program without rights. A fetch that was cut off goes on where it stopped. The newer image is put in place at the **next start**
  (`swarmos_update` in `data.sh`): once the account is open and before anything of the old system is in use, it is looked over
  again, written over the old image from memory, read back and compared, and the computer starts once more. That is the same as
  writing a newer image to the stick by hand, so the account stays for the same reason. It takes a few minutes and says so on the
  screen. It needs the image's size plus 256 MB free in the account until then, and an account at all: a start that saves nothing
  can't do it.
- **At a start that saves nothing** the Update Manager says so, and that this is about the drive and not the SWARM account. Its button
  *Why, and what helps* opens `warn-unsaved --help-me`: the reason (the start password was left out, *save nothing this time* was
  chosen, the stick was made by copying files, the saved place is damaged, or there is none), what helps, a button to the
  Recovery Link in Swarm Browser, and *Restart* where a restart helps, which asks first. The link alone is not enough: another device
  has to be signed in with it before the computer is switched off, because a device must hold the account's vault. No button can make a
  place to save while SwarmOS runs, as it is opened before the system starts.
- **When the saved place is there but can't be used** (`damaged`), *What went wrong* in that window shows the steps of opening it and
  what each said, with the last words of Linux (`swarmos_tried` in `data.sh`, `/run/swarmos-saved-place.log`). The start repairs the
  files by itself first (`e2fsck`), so a button to repair would only do the same again. The log is gone with the next start.
- **If the power fails while it writes**, the drive no longer starts. Write the image to it from another computer, as the first
  time: the account is still there. There is no second copy of the system to fall back on, because the 3 GB before the account
  hold one image.
- A SwarmOS from before this (the images up to 28 December 2026) has no such Update Manager. It gets there by being written to the
  stick once more, which keeps the account.
- The programs of the image are Ubuntu's packages, so they are as new as the image. The Software Manager has the newest Blender and
  Kdenlive for who needs them, next to those.

## Where things are kept

- The first start makes a partition named `SwarmOS-data` at 3 GB, far behind the image, and everything is kept there: the
  account, Wi-Fi passwords, downloads and new versions of the browser (`os/files/usr/lib/swarmos/data.sh`).
- **A new drive is tried before the place is made** (`swarmos_keeps` in `data.sh`): blocks are written across all of it and read back.
  Some drives are sold as larger than they are and lose, without a word, what lies behind their real size. bobdub's did on 29 December
  2026: 250 GB, and the files' journal, about 134 GB in, came back as rubbish. SwarmOS makes no place on such a drive and says why
  (`loses` in `warn-unsaved`).
- **Writing a newer image keeps the account.** Programs that write images only touch the length of the image and the last megabyte, so
  that place survives and the next start enters the partition again. Files of two systems must not mix, so only the person's own
  things go along: the home folder, Wi-Fi, time zone and the browser. The rest is the new image's. If the image has an older
  browser than the one last used, the newer one is put back (`swarmos-browser.service`), because old programs must
  not run over newer data.
- So writing an image does **not** erase an account. *Erase the saved account* in the start menu does.
- `build.sh` refuses an image of more than 2.9 GB, which could run over the account. Never move the place at 3 GB.
- Sticks made with the image of 28 December 2026 kept the account right behind the image. A newer image erases it, that once.
- From a disc or in a virtual machine there is no such room. SwarmOS then says that nothing is saved, and the set-up says so
  again before a SWARM account is made.
- Only the drive it was started from is used for this, never one that happens to have the same name.

## The password and the administrator

- **One password** (`start-password`): it opens the drive at the start, and it is the administrator's, which `sudo` asks for
  in the terminal. bobdub asked for both to be one key, so they are only ever changed together, in the set-up or under
  *Settings, Password*. The SWARM account keeps its own password, typed in the browser: the set-up hands it nothing.
- **The user name** of the set-up is the one `sudo` asks under (`/etc/sudoers.d/swarmos`), and the one offered to the SWARM
  sign-up. The system's own name for the user stays `swarm`, which its files and rules go by, so the terminal shows that.
- The user is in Ubuntu's group `sudo` and is locked until there is a password: `sudo` gives nothing before.
- The system is a new one with every image, so the password and name are kept with the account (`/var/lib/swarmos/admin-key`,
  a salted hash only root reads, and `admin-name`) and given to the system at every start (`swarmos-admin.service`).
- **What `sudo` changes lasts until the next version of SwarmOS**, which replaces the whole system and keeps only the
  account (`SWARMOS_KEPT`). `sudo apt update` comes first, since the image carries no package lists.
- A SwarmOS that had a start password before this gets `sudo` once the password is entered again under *Settings, Password*
  (the same one may be chosen).
- A start that saves nothing can have the password too, until the computer is switched off.

## The start password

- The first start asks for it, and *Settings* changes it: SwarmOS then asks for it before anything else. Without it,
  Enter alone starts SwarmOS with nothing of the account, and saves nothing.
- The partition is encrypted (LUKS2, AES) from its first moment. Until there is a password, one that everybody knows opens it
  (`/usr/share/swarmos/no-password`). Choosing one swaps only the key, so it takes a few seconds however much is kept. A flash drive may
  hold on to the old key somewhere, so somebody with a laboratory could undo it. Who needs more chooses the
  password at the first start, before there is an account.
- **A SWARM account can be linked** (*Settings, SWARM account*; `swarm-account`, `start-password link`). bobdub asked for it on 29
  December 2026, knowing that whoever has the drive and the SWARM password can then open it. It is off until the person links it.
  - Its password is a second key to the drive, in slot 7 of LUKS. It is neither kept nor sent. So it works at the start, before there is a network.
  - Linking, unlinking and changing need the password of now. The linked account's password can also choose a new start password, if that is forgotten.
  - `sudo` and the locked screen keep asking for the start password. *Install on a disk* takes the account along without the link.
  - **Swarm Browser offers it by itself** (`swarm-account from-browser`), as bobdub asked. When somebody signs up, unlocks their account or is signed in
    already, SWARM's page says so to the app (`src/lib/app/swarmosLink.ts`, `/?swarmos-link` in `desktop/src/connection.cjs`), with the
    password if it was just typed. The app hands it to `swarm-account` through a pipe (`desktop/src/swarmosLink.cjs`). SwarmOS then asks for the
    SwarmOS password in a window of its own, once for each account, and links nothing without it.
  - The page says a password only at `https://swarm.localhost`, which the app itself answers, and only after the app said that this is SwarmOS. Never
    loosen that: on any other address the same request would go to a host. The app listens to no page but SWARM's own (`Origin`).
  - When the password is changed in SWARM, the new one takes the older one's place without a question, if the older one was typed
    there. Otherwise SwarmOS asks for the SwarmOS password, at most once a day.
- **Without a linked account nobody can replace a forgotten password.** The Recovery Link brings the account back after *Erase the saved account*.
- It is asked for before there is a desktop, on a console that knows only the American keyboard. So the person's keyboard is
  kept next to the key, and changes with the one in the settings.
- The image itself is not encrypted, and nothing checks at the start whether somebody changed it. The password protects a lost stick, not
  one that somebody returned after tampering with it.

## On a disk

- *Install on a disk of this computer* starts SwarmOS with the installer instead of the browser. It lists the disks and what is on them,
  and erases one only after the person typed ERASE. `install-disk`, the part with the rights to do so, works only after that
  choice in the start menu, so nothing that runs in SwarmOS can erase a disk.
- The disk gets the same image and the same place for the account, so everything above holds for it too. The whole disk is
  used: there is no installing next to Windows.
- The account can come along, with its start password. It should then be used on one of the two at a time: SWARM takes the two for the same device.
- A newer version: start it from a stick, choose Install and the same disk, and *Keep the account*.
- Outside the installer the computer's own disks are not opened. Its clock is never changed.
- With SwarmOS on a stick and on a disk there are two of the same image. Grub passes on which of them it was started from
  (`swarmos-from`), so that the right account is opened.

## swarm-get: the terminal words

bobdub's list of SWARM base terminal commands, the same on every SwarmOS that runs on Linux, the image and the packages
alike (`os/files/usr/bin/swarm-get`; `swarm` is the same program under a shorter name):

| Word | What it does |
| --- | --- |
| `sudo swarm-get update` | Asks our releases on GitHub what is newer, and installs nothing. |
| `sudo swarm-get upgrade` | Shows our applications that are newer or new, asks Y/N, and installs them: Swarm Browser, the Personal Server and what we add. |
| `sudo swarm-get dist-upgrade` | Shows the newer SwarmOS, what it fetches and the room it needs, asks Y/N, and installs it. |
| `sudo swarm auto-remove` | Removes what is out of date and says how much that freed. Also `swarm-get auto-remove` and `autoremove`. |
| `sudo swarm-get autoclean` | Shows everything open in SwarmOS, asks, closes it all as a person would, Swarm Browser too, clears caches and frees memory. |
| `swarm-get status` | SwarmOS and the browser, what the last update found, memory, storage, load, network, clock, and what runs. No sudo. |
| `sudo swarm-get repair` | Looks for missing or changed files in SwarmOS's own software, asks, and installs that version anew. |
| `swarm-get moo` | Summons the SWARM Dragon. No sudo. |

`swarm-UQRC` is a program of its own and not part of this file. `rollback`, the ninth word of the list, is left out for
now, as bobdub asked on 29 December 2026: nothing here installs an older version.

- **It asks before it changes anything.** `-y` says yes beforehand. Where nobody can answer (no terminal), it does nothing.
- **It believes only our signature.** `update` keeps the signed lists that carry it (`/var/lib/swarmos/swarm-get`). Every
  other word checks them again, fetches a file only when the list names a newer version than the one installed, and installs
  it only when it is exactly the file the list names. What comes over the network is read by a program without rights.
- **It takes nothing from whoever starts it** but one of its words and `-y`: no file, no place, no version, and no program
  to install. It needs the administrator's password through `sudo`, in the image too; `status` and `moo` need nothing.
- `repair` installs the version that is there anew, from our release, while the release still has that version.
- **What is the same everywhere, and what is not.** Every word does the same on every SwarmOS. What differs is how a
  newer SwarmOS arrives, and that windows are closed only on SwarmOS's own screen:

| Word | In the image | `SwarmOS.deb` and `SwarmOS.rpm` |
| --- | --- | --- |
| `upgrade` | Swarm Browser, through `install-browser`, and our other apps. | Swarm Browser and our other apps, with `apt-get` or `dnf` on the file our list names. |
| `dist-upgrade` | The image from `swarmos.json` (`swarmos-arm64.json` on ARM), through `install-system`, in place at the next start. | The package from the signed list `swarmos-app.json`. |
| `auto-remove` | swarm-get's own leftovers, and a fetched SwarmOS that is no longer newer. | swarm-get's own leftovers. |
| `autoclean` | Every window, Swarm Browser too, but the bar and the terminal it was typed in. | The same, and only when typed in a terminal inside SwarmOS: programs of the desktop underneath are never closed. |
| `repair` | Swarm Browser and our other apps. | Swarm Browser, our other apps and the SwarmOS package. |

- **The Ubuntu or Fedora underneath is left alone on every SwarmOS**, the image too, as bobdub asked on 29 December 2026, so
  that all SwarmOS run the same. No word runs `apt` or `dnf` on anything but a file of ours that the signed list names: no
  `autoremove`, no `clean`, no mending of the system's packages. Swarm Browser also updates itself; `upgrade` is the same
  from the terminal, for it and for every app we build later.
- `autoclean` clears thumbnails and Swarm Browser's cache folders (`Cache`, `Code Cache`, `GPUCache`) once the browser is
  closed. The account beside them is never touched. Swarm Browser is opened again from the bar. The node ends with it, and
  starts again with the next start. A browser that does not answer within 15 seconds is ended, unless it has a question open.
- The packages' list is `swarmos-app.json` on the release `swarmos`
  (`{"app":"swarmos-app","version":"YYYY.MM.DD.HHMM","files":{name: sha256}}`, made like the browser's list). Until it is
  published, `update` says so.
- The place it asks is the release `swarmos` (`/usr/share/swarmos/system-from` in the image), and the browser's release beside it.
- Tried by `os/test/swarm-get.sh` on the installed package, with a server and a key of its own: every word, and that lists a
  stranger signed, a list of ours for another app, a file other than the one named and an older version are all left alone. The image's test asks it too, with the administrator's password (`os/test/look.sh`).

### Apps that arrive through upgrade

A new app must not need a new image, as bobdub asked on 29 December 2026: `upgrade` installs the apps we build, the ones
this computer never had too, and in the image SwarmOS's own desktop (`swarm-system`, [small updates](#small-updates)). The system
underneath is separate and is `dist-upgrade`, and so is the shell on top of another Linux.

- The apps are named by one signed list, `swarm-apps.json`, on a release of its own, `swarm-apps`, beside `swarmos` and
  `swarm-browser`:
  `{"app":"swarm-apps","apps":[{"package":"swarm-notes","name":"Swarm Notes","version":"1.0.0","file":"Swarm-Notes"}],"files":{"Swarm-Notes.deb":"<sha256>"}}`.
  The files are `<file>.deb`, `<file>-arm64.deb`, `<file>.rpm` and `<file>-arm64.rpm`, as the browser's are.
- A package is ours: its name is `swarm-` and a word. A list with one entry in another form is left alone as a whole. The
  file must have the SHA-256 the list gives and be the package and version the list says.
- **The Personal Server is the first such app**, as bobdub asked: the package `swarm-personal-server`
  (`os/apps/personal-server/build.sh`), made of the same files as in the image (`os/files`). The image is built with this
  package in it, so it is there from the first start and the system knows its version. A change to it needs a higher
  number in `os/apps/personal-server/version`; a SwarmOS in use then gets it through `upgrade`, with no new image.
- An entry with `"needs": "<version>"` is for an image of that version or a newer one, and waits on an older one.
- An entry with `"for": "image"` is for the bootable SwarmOS only. The Personal Server has it for now: on top of another
  Linux its drive (`/run/media/<person>`), its windows and its place in the menu are not there yet, and `update` says so
  plainly there.
- **The engine for SWARM is another** (`swarm-node`, `os/apps/node`), with one package for each processor. `os/test/update.sh` installs it
  with the newest Swarm Browser on the published image, moves the account and starts again (`look-node.sh`).
- The workflow `swarmos.yml` builds the apps, and on main lists them (`os/apps/release.sh`), signs the list
  (`scripts/app-sign.sh`, in the job that installs no packages) and publishes both on the release `swarm-apps`, the list last.
- In the image the checked file is kept in `/var/lib/swarmos/apps/<package>`, each with its own copy of the list that named it. A newer image has only the apps it was
  built with, so `swarmos-apps.service` puts the kept ones back at the next start (`install-apps`, which checks them
  again).
- The image's test installs a Personal Server 9999.0.0 this way, from a release of its own with a key of its own
  (`boot.sh`, `look.sh`): not unasked, then after a yes, and the server still holds its piece afterwards. Putting it back
  after a newer image was tried by hand on Ubuntu only: the test's newer image trusts our real key again, so it rightly
  leaves that made-up one alone.

## On ARM computers

`os/build.sh` builds the image for the kind of processor it runs on. On a 64-bit ARM computer that is
`SwarmOS-arm64.iso`: the same files, packages and desktop from Ubuntu's ARM archive, with the published
`Swarm-Browser-arm64.deb` in it. What differs:

- **It starts with UEFI only**, with Ubuntu's signed files for ARM, so Secure Boot can stay on. There is no BIOS on ARM.
  The parts of the drive are in the same places as on Intel, so the account, the start password, *Install* and the
  update are the same code.
- **Where it starts**: in virtual machines on a Mac with Apple silicon (UTM, Parallels, VMware Fusion), and on ARM
  servers and boards with UEFI. A Mac with Apple silicon does not start it by itself, and a Raspberry Pi only with UEFI
  firmware added. Windows laptops with a Snapdragon processor often need a newer Linux than Ubuntu 24.04's, so it may
  not start there. Qualcomm's firmware stays in this image for them, where the Intel one leaves it out.
- **The question for the start password needs a screen driver in the early start.** ARM virtual machines often have
  virtio-gpu as their only screen, and its firmware hands Linux nothing to draw on. So `virtio-gpu` is in the initramfs
  (`os/files/etc/initramfs-tools/hooks/swarmos`), in both images. Without it the question waited unseen on a black screen.
- **Its own list**: `swarmos-arm64.json` on the same release, made by `os/release.sh <image> <version> <folder> arm64`.
  What we sign says `swarmos-arm64` in it where the Intel list says `swarmos`, and `verify-system` takes only the one
  for the processor it runs on. So a SwarmOS for Intel can never be handed the ARM image as its newer version, whatever
  the file is called and wherever it comes from, nor the other way round. A SwarmOS for Intel from before this refuses
  the ARM list too, by that same word. The Update Manager and `install-system` ask for the list of their own kind, and
  `install-browser` checks the browser under the name `Swarm-Browser-arm64.deb`, which is the name `verify-browser` then looks up in the browser's list.
- **Its own workflow**, `swarmos-arm64.yml`, on GitHub's ARM runner. On main it publishes the image, the list and
  `SHA256SUMS-arm64.txt`, and takes away only older ARM images. `swarmos.yml` takes away only older Intel images. Neither
  touches the other's files, and one failing does not hold the other back.
- **Its test is the short one.** GitHub's ARM runners have no KVM, so the virtual machine's processor is made up in
  software and a start takes many times as long. `os/test/boot.sh` then does a first start (the whole look at the
  desktop), a second with the password and Secure Boot, and the update. Writing a newer image over the stick, *Install*
  and the stick of copied files are left to the Intel run, where the same code is started. `SWARMOS_TEST_WHOLE=1` runs
  them on ARM too. A pull request runs the ARM workflow only when it changes what differs between the two (the paths at
  the top of the workflow); on main every change to the image runs it.

## On top of another Linux

`SwarmOS.deb` (`os/app/`) is SwarmOS without the system underneath, for Ubuntu, Debian and what is made from them.
It holds scripts only, so the one file is for 64-bit Intel, AMD and ARM alike (`Architecture: all`):

```
sudo apt install ./SwarmOS.deb
```

`SwarmOS.rpm` is the same for Fedora, with one thing more in it: the bar. Fedora no longer has `tint2`, so the package
brings its own (`/usr/lib/swarmos/tint2`, which `desktop-start` uses where it is there). It is the bar of the image: `os/app/bar.sh`
builds it from the source of Ubuntu's tint2 17.0.1, checked against its SHA-256, with the one fix Ubuntu adds (`os/app/bar.patch`).
A program is for one processor, so there are two files: `SwarmOS.rpm` for 64-bit Intel and AMD, and `SwarmOS-arm64.rpm` for ARM.

```
sudo dnf install ./SwarmOS.rpm
```

The bar is built in the oldest Fedora that is still kept up (`fedora:44` in `swarmos.yml`), because what is built there also runs on
the ones after it. The workflow opens the package in that Fedora and in the newest (`os/app/fedora.sh`). When Fedora ends that
version, move the number on. tint2 comes under the GNU General Public License 2: the package holds the license and says where the
source and our way of building it are (`/usr/share/licenses/swarmos/`).

All the packages of one run of `swarmos.yml` say the same version, the time of the commit (`SWARMOS_VERSION`), and are published
with a list we sign, `swarmos-app.json`: `{"app":"swarmos-app","version":…,"files":{name: SHA-256}}`, sealed like the browser's list
(`scripts/app-sign.sh`). `swarm-get` compares the version on the computer with the list's and takes only a file the list names. The
list is uploaded after the packages. Never rename it, its fields or the three packages, and keep the version as `YYYY.MM.DD.HHMM`.

- **SwarmOS** in the app menu opens the desktop over the whole screen, on top of the one that is running. Alt+Tab goes back and forth.
  It can also be chosen at the login, instead of the usual desktop.
- **The menu button** is the first thing on the bar, as in the image, with Swarm Browser, *Tools*, *Applications* (the programs of that
  computer), *Settings*, and *Restart SwarmOS*, *Sleep* and *Close SwarmOS* (`os/app/files/usr/lib/swarmos/power`). These three are about
  the app, as in `SwarmOS-Overlay.exe`, and never reach the computer, which is the other system's to switch off:
  - **Close** closes what is open in SwarmOS as the person would, then SwarmOS. If something stays open, it asks first.
    *Leave SwarmOS* in the settings does the same.
  - **Restart** does the same and opens SwarmOS again.
  - **Sleep** shows the desktop underneath and leaves everything in SwarmOS open. On an X11 desktop its window is put away, and its
    place in that desktop's bar, or starting SwarmOS again, brings it back. On Wayland no program may put a window away, so GNOME is
    asked for its overview and KDE to show its desktop; anywhere else SwarmOS says that Alt+Tab goes there. Chosen at the login there
    is nothing underneath, so the screen goes dark until a key is pressed.
- The tools (Files, Calculator, Terminal, Text editor) and the menu's icons are recommended packages, so they come along unless
  somebody installs without those. The menu lists the tools that are there.
- The first start installs Swarm Browser if it isn't there: the published one for the computer's processor (`need-browser`),
  checked against our signed list like in the image.
- What differs from the image, in both packages: there is no system underneath, so no Software Manager, Update Manager, App Center,
  Personal Server, set-up or start password, and *Applications* lists the programs of that computer. What differs between the two
  packages is only where the bar comes from, and which of the recommended tools that system has.
- It uses the account Swarm Browser has on that computer. The browser runs once for each account, so SwarmOS offers to close it first.
- It changes nothing about the system: its settings are its own files, and it only suggests the packages that would bring half of another desktop along.
  Network, sound, screen, updates and passwords stay that system's business. Removing the package leaves the account.
- The menu, the settings, the bar and the look come from `os/files/`, so the two stay the same. The menu leaves out what belongs to the
  system underneath: the Software Manager, the Update Manager, the App Center and the Personal Server (`start-menu-list`).
- How: a screen inside the screen (`os/app/files/usr/bin/swarmos`). On Wayland, as on Ubuntu, that is Xwayland and the graphics chip can draw. On an X11
  desktop it is Xephyr and the processor draws, so 3D worlds are slow there. Where the browser gets no WebGL at all, as in `SwarmOS.exe`, the Brain draws itself with the processor, coarser (`docs/BRAIN_UNIVERSE.md`, *Without WebGL*). SwarmOS chosen at the login has no such limit.

## On top of Windows

`SwarmOS-Overlay.exe` (`os/windows/`) is one small file that runs as it is, on Windows 10 and 11. It installs nothing and needs no administrator.
It is only the SwarmOS desktop: the programs and the files in it are those of Windows, and it has no Software Manager, Update Manager or
programs of the image. Until 28 December 2026 this was the file named `SwarmOS.exe`. bobdub compared it with a friend's SwarmOS from a
stick, found that the two were not the same system, and asked for `SwarmOS.exe` to run the image [in a window](#in-a-window-on-windows)
instead. So this one got a name that says what it is, and is kept for Windows on ARM, where `SwarmOS.exe` does not start the image yet. A copy of the old
`SwarmOS.exe` that somebody has goes on working as it did: it never fetched a newer one by itself.
It is not code signed, so Windows warns about it like about Swarm Browser: **More info**, then **Run anyway**.

- It opens the SwarmOS desktop over the whole screen: the bar along the bottom, and the Swarm Browser that is installed on the computer,
  with its account. If the browser is open in Windows, SwarmOS offers to close it first, for the same reason as on Linux. Without an installed
  Swarm Browser it opens the page to get one. The file that runs without installing can't be used.
- **The Menu button** is the first thing on the bar, with its name on it, as in the image. It has Swarm Browser, *Tools*, *Applications*,
  *Sound*, *Welcome to SWARM*, and *Restart*, *Sleep* and *Shut down*:
  - **Shut down** closes SwarmOS and what is open in it. **Restart** does the same and opens it again. **Sleep** (also Ctrl+Alt+Backspace)
    shows Windows and leaves everything in SwarmOS open, until it is used again. These are about the app: the computer is Windows' to
    switch off.
  - While SwarmOS is open, Windows' bar has a button for it like for any open program: pressing it wakes SwarmOS, and closing it shuts
    it down. Starting `SwarmOS-Overlay.exe` again wakes it too.
- **Tools** are SwarmOS's own (`Tools.cs`): Files, Calculator, Text editor, a look at a picture, and a Terminal (the Command Prompt in the
  plain console window). Windows' own ones are apps that Windows starts itself and only ever shows on its own desktop, so they can't be
  used here. Each tool is `SwarmOS-Overlay.exe --tool ...`, a program of its own in the bar's job: a mistake in one can't take the bar along,
  and all of them end with SwarmOS. Files opens pictures and texts in these tools and other files with their program, which it
  starts itself (`Shell.CommandFor`) so that it is a child of SwarmOS too. A shortcut is opened as what it points to. Where the
  program is one of Windows' apps, it says so and offers to open it in Windows, with SwarmOS asleep meanwhile.
- **Applications** lists the programs installed on the computer: what has a shortcut to an `.exe` in Windows' start menu (`Programs.cs`).
  Windows' own apps have none, which keeps out exactly those that could not show here. A program that asks for an administrator can't
  be started from SwarmOS.
- **The welcome** comes once, over the browser, and is in the menu afterwards. **The background** is the picture of the image, built
  into the file. Programs are added and updated in Windows: the Software Manager and Update Manager belong to the image.
- Windows goes on underneath with everything that is open in it, and nothing of it is changed. The one thing they share is the room that a
  maximized window gets, so each side is given its own whenever it comes on the screen (`Bar.Tick`). Windows' is worked out from the screen
  as it is at that moment and from what Windows' bar takes, never from a size that was remembered. The bar asks Windows for the screens
  itself (`Native.MainScreen`), because news of a change does not reliably reach a desktop that is out of sight.
- How: a desktop of its own, as the lock screen has one (`CreateDesktop`). Windows' bar, start menu and settings are not there, and neither
  are its notifications: Wi-Fi, screens and the like stay Windows' business. A link that another program opens shows up in Windows, not here.
- **Windows must always come back.** SwarmOS runs as two programs that watch each other: `Guard.cs` stays on the Windows desktop and
  `Desktop.cs` is the SwarmOS desktop. Whichever ends, in whatever way, the other puts Windows back on the screen. If the bar stops answering
  for half a minute, the guard does too. What SwarmOS opened is in a job that ends with it, so nothing goes on where nobody sees it.
  Keep all of that when changing it: a person left on a desktop without a bar can only sign out, and loses what was open in Windows.
- The bar draws itself, in the colors and sizes of `os/files/etc/xdg/tint2/tint2rc`. It is one file for the .NET that Windows brings along,
  so it must not start to need a package.
- **For ARM** there is `SwarmOS-Overlay-arm64.exe`: the same code, built with `-p:Processor=arm64`, which only changes the mark in the file
  that tells Windows which processor to run it for. `SwarmOS-Overlay.exe` is the file for Intel and AMD. The .NET of Windows runs a program as ARM since its version 4.8.1, which Windows 11 has brought along since its 2022 update, and a program made for
  the older 4.7.2 runs on it unchanged, so the file still needs no package and still starts on the Intel side with a .NET as old
  as that. Windows 11 on ARM also runs `SwarmOS-Overlay.exe`, by emulation; Windows 10 on ARM runs neither. The test below runs on
  GitHub's Windows on ARM too, over the browser for ARM, and fails if Windows runs the file as anything but ARM.
- `os/windows/test.ps1` goes through all of it on GitHub's Windows: the welcome comes once, each tool opens its window from the menu by
  the keys, the list of programs opens, Sleep shows Windows, Restart brings SwarmOS back without its guard ending, and Shut down leaves
  nothing running.

## On top of macOS

`SwarmOS.dmg` (`os/mac/`) holds `SwarmOS.app`, one small app for Macs with Apple's chips and with Intel's, on macOS 11 and later. It is dragged
into Applications and needs no administrator. It is signed without a certificate from Apple, so macOS refuses it the first time like Swarm
Browser: **System Settings**, **Privacy & Security**, **Open Anyway**. `swarmos-mac.yml` builds it and publishes it on the release `swarmos`.

- It lays the SwarmOS desktop over the one of macOS: the picture of the image over the desktop on every screen, and the bar over the Dock.
  It opens the Swarm Browser that is installed on the Mac, with its account. Without one it says so and offers the page to get it.
- **macOS has one desktop**, so SwarmOS can't have one of its own as on Windows. Instead, what was showing in macOS is put away (hidden,
  as with *Hide* in a program's own menu) while SwarmOS is on the screen, and comes back with Sleep and Close. Nothing is closed, and no
  setting of macOS is changed. Swarm Browser belongs on both sides and is never put away.
- **The bar of macOS at the top stays.** The open program has its menus there, and network, sound and battery are there too, so the bar of
  SwarmOS has only the menu, the browser, what is open, and the time. Cmd+Tab still reaches every program, and one that is brought up that
  way shows in SwarmOS.
- **The bar lies over the Dock**, as thick as the Dock (36 to 72 points), with more of the picture over whatever of the Dock would still
  show. Windows keep off the Dock, and so they keep off the bar. **Where the Dock hides itself or is at the side**, macOS keeps no room
  free along the bottom: the bar then lies over the lower edge of a window that fills the screen, and a Dock that hides itself still comes
  up when the pointer rests at the bottom edge. Only macOS could change that, through a setting of the person's, which SwarmOS never touches.
- **The Menu button** is the first thing on the bar, with Swarm Browser, *Tools* (Files is the Finder, Calculator, Terminal, and TextEdit as
  the text editor: on a Mac its own tools can show, so SwarmOS brings none), *Applications* (what lies in the Applications folders, `Menu.swift`),
  *Settings* (those of the Mac), *Welcome to SWARM*, and *Restart SwarmOS*, *Sleep* and *Close SwarmOS* (`Shell.swift`). These three
  are about the app, as everywhere, and never reach the Mac:
  - **Close** closes what SwarmOS opened itself as the person would, then SwarmOS, and macOS is back as it was. If something stays open,
    because it asks about something unsaved, SwarmOS asks first. A program that was open before SwarmOS is never closed, only shown again.
  - **Restart** does the same and opens SwarmOS again.
  - **Sleep** shows macOS and leaves everything in SwarmOS open and put away. SwarmOS in the Dock, or opening it again, wakes it.
- A program on the bar is brought forward by a click, and put away by a click when it is in front.
- **The welcome** comes once, and is in the menu afterwards.
- **macOS always comes back**, with no second program to watch for it: the picture and the bar are windows of the app and go with it,
  however it ends. Quit from the Dock, the Mac being switched off and an ordinary end from outside bring back what was put away first.
  After a crash those programs are still open and in the Dock, one click away.
- `SwarmOS --tell sleep` (or `wake`, `restart`, `close`) tells the open SwarmOS what the menu would. `os/mac/test.sh` uses it on GitHub's
  Mac, with a few more words that are only heard when the test started the app: it opens SwarmOS over an open Calculator, opens the menu
  and a tool, and goes through Sleep, waking by a second start, Restart, Close and an end from outside. What is on the screen each time
  is asked of macOS (`look.swift`), not of SwarmOS. The half for Intel's chips is run through Rosetta.
- There is no keyboard shortcut for Sleep, no Software Manager, Update Manager or Personal Server, and SwarmOS does not update itself
  here: a newer `SwarmOS.dmg` is put over the old app by hand.

## In a window on Windows

`SwarmOS.exe` (`os/window/`) is the whole SwarmOS in a window on Windows 10 and 11: the image above, started in a
virtual machine instead of from a stick. It has everything the image has, because it is the image: the menu, the tools, the terminal, the
programs to create with, the Software Manager, the Update Manager, and files of its own. This is what `/download` gives for Windows.
`SwarmOS-Overlay.exe` above is the other way: small, with no Linux in it. The file was first published as `SwarmOS-Linux.exe`, and the
folder it keeps things in still has that name, so that an account made with that one stays.

- **For 64-bit Intel and AMD.** The image is made for those, and so is the virtual machine in the file. On Windows on ARM both would be
  emulated, a processor inside a processor, which is too slow to use: there `/download` offers `SwarmOS-Overlay-arm64.exe`. There is
  an image for ARM now ([On ARM computers](#on-arm-computers)), which this app does not fetch or start. Whether it can, with a
  virtual machine made for Windows on ARM, is still to be tried: then the overlay could leave `/download` there too.

- **One file.** It carries the virtual machine (QEMU) inside and unpacks it at the first start. It is not code signed, so Windows warns:
  **More info**, then **Run anyway**. Everything it keeps is in one folder, `%LOCALAPPDATA%\SwarmOS-Linux`, and nothing else of Windows
  is changed. Deleting that folder removes it, with the account in it.
- **The first start fetches the image**: the newest one from the release `swarmos`, about 2 GB, and only one that the list we signed
  names (`Signed.cs`, the same key and list as `verify-system`). A fetch that was cut off goes on where it stopped. Who has the image
  already starts it once as `SwarmOS.exe --image SwarmOS.iso`, which fetches nothing and checks nothing: it is their own file.
- **The disk is a file** (`SwarmOS.qcow2`), laid out like a stick the image was written to (`Disk.cs`). SwarmOS makes the place for the
  account behind the image at its first start, as on a stick. So the account, the start password and SwarmOS updating itself work
  as they do there, and the app never needs to fetch an image again. The file holds only what was written, and can grow to 64 GB.
- **Fast needs a part of Windows**: the Windows Hypervisor Platform, which is off until somebody turns it on. The app offers to do
  that (`Hypervisor.cs`): Windows asks for an administrator and restarts once. That is the only time it needs one. Without it, or where
  virtualization is switched off in the computer's own settings, SwarmOS can be started all the same, and is then many times slower.
  Whether it is on is asked of Windows (`Win32_OptionalFeature`), never told from its file: `WinHvPlatform.dll` can be there while it is off.
- **The window** (`Frame.cs`) is an ordinary one: it can have any size, fills the screen with F11, and closing it shuts SwarmOS down
  properly, as the power button of a computer would. *Turn off* in SwarmOS's menu closes the window, *Restart* starts SwarmOS again in
  it, and *Sleep* puts the window away, with SwarmOS standing still, until the person brings it back.
- **The app draws the screen itself** (`Screen.cs`, `Rfb.cs`). QEMU's own windows stop answering on Windows as soon as SwarmOS takes
  the mouse (one of its threads waits for the window while the window waits for it), so QEMU runs without one and offers its screen on
  a socket instead, which the app reads. The mouse and the keys go back the same way, the keys by their place on the keyboard, so
  the layout chosen in SwarmOS decides what they write. The Windows key stays with Windows, and so does F11. On a very fine monitor
  (175 % and more) every point of SwarmOS is drawn as four, so that it can be read.
- SwarmOS knows that it is in a window by the name the virtual machine gives itself (`/usr/lib/swarmos/window`). There the screen takes
  the size of the window, and the clock is put right after the virtual machine stood still, as it does while Windows sleeps.
- **Sleep is the app's to do.** A real sleep can't be woken from in a window: the driver of the virtual screen does not come back,
  and the screen would stay dark. So in a window whatever asks the system to sleep reaches `window sleep` instead, which opens a door
  the virtual machine has for nothing else (`swarmos.rest`). The app sees it open and stops the whole virtual machine where it stands,
  using no processor, and lets it go on when the window is brought back. A SwarmOS from before it knew this still goes to sleep by
  itself: the app then starts it anew when the window comes back, which loses nothing, because a system puts everything on the disk
  before it sleeps.
- **What it can't do**: there is no camera in it, so calls are with the microphone only. USB sticks and the files of Windows are not
  visible in it, what is downloaded in SwarmOS stays in SwarmOS, and what is copied on one side can't be pasted on the other. It has no
  graphics card: Swarm Browser shows no 3D worlds in it (Chromium turns WebGL off without one), and other 3D is drawn by the
  processor, slowly. For the Brain, use Swarm Browser on Windows itself. It takes half of the computer's memory while it is open (at most 8 GB), and SwarmOS is on its own small network
  behind Windows, so peers on the local network do not find it by themselves.
- The virtual machine is spoken to over its own input and output (`Machine.cs`), and shows its screen on a socket that is a file in
  the app's folder (`Link.cs`). So there is no port on the network, and nothing that another person on the computer could reach. It
  runs in a job that ends with the app, however the app ends.
- QEMU is not ours. It is packed as MSYS2 builds it (`engine.sh`), with the libraries it needs, and the zip lists every package with its
  version and licence. `SwarmOS.exe` is that zip and a small program, so it is about as large as the zip.

## The manifold

SwarmOS has a small adaptive scheduling and telemetry layer, `uqrcd` (`os/files/usr/lib/swarmos/uqrcd`, the service
`swarmos-uqrc`). It is the field of the app (`src/lib/uqrc/field.ts`: a ring of 256 places, three axes, four steps a second)
held by one small program, and the parts of the system are its synapses. *Tools → Manifold* shows it: each synapse, how warm
it is, which fire together, the Q_Score and what the gate answers. `uqrc show` prints the same in a terminal, and
`uqrc state` gives it as JSON.

`swarm-UQRC` in a terminal is the diagnosis, and needs no `sudo`: how stressed the computer is, each pressure, the cause in
words (which programs do the most work or hold the most memory, watched for a second), and the manifold's own view. It
changes nothing, works when the manifold is stopped, and `swarm-UQRC --json` gives the same as JSON.

- **Axes.** 0 is action (what happened), 1 is context (what the computer is under), 2 is reward (what ended well).
- **Synapses.** A part of the system fires one by its name over `/run/uqrc/manifold.sock`, one line of JSON each way
  (`uqrc fire <name>`). A name has its place by the same hash as `textSites()` in the app. Today these fire: the kinds of
  windows that open, close and take the focus (`uqrc watch`: only the program's kind, never a title), the Update Manager's
  look for a newer version, the Software Manager, and the restoring of snaps. The daemon holds three facts still itself:
  that the system started, whether the drive is open, and whether it has a password.
- **Pressures.** Once a second the daemon reads the load on the processors, the memory in use, the warmest sensor, a
  draining battery and a full drive, each as 0 to 1, and holds it on the context axis as `pressure.<name>`. Nothing else
  may speak for those.
- **Links.** Synapses that fire within two seconds of each other are linked, and a link fades by half in ten minutes.
- **The gate.** Background work may ask before it starts (`uqrc gate <name>`: `allow`, `throttle` or `defer`). The answer
  is the stricter of two: what the lattice says (the curvature of the context axis) and a plain rule on the pressures
  (the worst one, at 0.5 and 0.8). It gives both, and counts how often they agree.

What it is not, and what was measured (`os/test/uqrcd_test.py` holds each of these):

- **It decides nothing that matters.** No work waits for it for more than half a second (a person who asks to see its graph waits up to two), and everything goes on when it is
  not there: `uqrc` then says `allow`. A synapse has no rights: firing one runs nothing, and the daemon runs as a user of its
  own with no network, no home folder and no way to gain rights. Only root may hold a place still. What a person does is
  never gated. The one thing that waits on the gate today is the restoring of snaps after a newer image, and for ten minutes
  at most.
- **The Q_Score alone can't tell work from strain.** Opening and changing windows raises it as much as a processor at
  its limit does. So the gate reads the context axis, which only the pressures write.
- **The lattice gets used to a lasting pressure.** A processor at its limit reads as "defer" for some seconds and as
  "allow" after some minutes, because the field smooths out around whatever is held still. This is why the plain rule
  stands beside it, and why the monitor shows how often the two agree: that number says what the lattice adds.
- **One program can't flood it.** Each process may fire thirty times at once and ten times a second after that; the rest
  is dropped and counted.
- It forgets everything when the computer is turned off, and nothing of it leaves the computer unless the person links
  another one (below).
- Not on it yet: what `sudo` and the drive's password do, the network, and repairing itself.

### Linked computers

*Tools → Linked computers*, or `swarm-link`, links this manifold with that of another computer on the same network: the
first outer synapses. It is off until the person pairs a computer. One shows a code (`swarm-link pair`), which is typed on
the other (`swarm-link join <code>`).

- **What a linked computer is told**, all of it: this computer's name, calm, raised or severe, its Q_Score, and whether it
  has room for shared work (`status` in `os/files/usr/bin/swarm-link`). Never the lattice, a synapse, a program or a window.
- **What it can do here**: nothing. What it says is shown. It can't start, slow or stop anything, and the gate never hears
  of it. That a computer came or went fires `link.seen` or `link.lost`, on axes that the gate does not read.
- **Files**: *Send a file* in that window, or `swarm-link send <name> <file>`. It goes straight to the other computer, over the
  same TLS link. The person there is asked each time, and only a click on *Take it* keeps it: the window takes no keys, and no
  answer in two minutes is a no. It lands in Downloads, never over another file, with no right to run, and nothing opens it.
  One file is asked about at a time, and after a no that computer can't ask again for 30 seconds. What breaks off leaves
  nothing. Folders have to be packed first, and a broken transfer starts again from the beginning. Files are not checked for
  anything harmful.
- **Personal Server sync**: *Sync servers* in that window, or `swarm-link sync <name> on`. It is off for each linked computer until
  both people turn it on, and off again after a new pairing. Each computer then fetches the pieces that its mounted Personal
  Server lacks, so both end up with all of them. SWARM encrypted the pieces before a server got them, each is checked against its hash,
  and 512 MB of the drive stay free. They are compared every five minutes, and a round first waits (ten minutes at most) until this
  computer's own gate allows it.
  - **It deletes nothing.** A piece that SWARM deletes here stays on the other computer and does not come back
    (`dropped` in `personal-server-run`). So it is not a way to delete something everywhere.
  - A computer gives on what it got to others that it syncs with. All of a server is copied, not a choice of it.
  - The other computer's SWARM can only read pieces it has the keys for.
- **Chat**: *Chat* in that window, or `swarm-link chat <name> on` and `swarm-link say <name> <words>`. One person writes to one
  other, straight from computer to computer over the same TLS link. It is off for each linked computer until both people turn it
  on. There are no groups, no feed and nothing public.
  - A message is words, at most 2000 bytes. Nothing in it is opened, run or made into a link. The desktop says who wrote, not what.
  - It is delivered or it is not: with the other computer away the words stay in the field, and nothing sends them later.
  - Each computer keeps the last 1000 or more in `~/.config/swarmos-uqrc-link/chat`, readable for its person alone. That file is
    not encrypted by itself. *Delete chat* deletes it on this computer only, and so does removing the computer.
  - No more than 20 messages in ten seconds are taken from one computer.
- **Calls and screen sharing**: *Call* in that window or in a chat, or `swarm-link call <name>`. It rings on the other computer for
  45 seconds, and only a click on *Answer* there takes it: the window takes no keys. After a no that computer can't ring again for 30 seconds.
  - A call begins as voice alone. *Camera* and *Share screen* send a picture only while the person in front has that button pressed,
    and the window says so. It is always the whole screen, without its sound. Nothing on the other side can turn on a microphone, a camera or a screen here.
  - Voice and pictures go straight between the two computers (`os/files/usr/lib/swarmos/uqrc-call`: WebRTC by GStreamer, Opus and
    VP8), encrypted with keys whose fingerprints go over the paired link. No server helps, so it works on one network only.
  - Two people, one call at a time, nothing recorded. During a call torrents are slowed and the copying of servers waits.
  - PipeWire takes the echo of the loudspeaker out of the microphone.
- **Who may know**: only paired computers. Pairing exchanges the certificates of both, proven with the code, which is never
  sent. Then they speak TLS 1.3 and take only those certificates.
- **What others on the network can see**: that some computer has a link turned on. The calls by which computers find each
  other carry marks that only a paired one recognises, always sixteen, and no name. The certificate that is shown to
  whoever connects stays the same, so somebody who scans two networks can tell that it is the same computer.
- **Where it runs**: as the person (`swarmos-uqrc-link.service`, one for the user), with what is kept in
  `~/.config/swarmos-uqrc-link`. With no computer paired it ends, and nothing listens. It never leaves the network: the
  calls go no further, and it answers only private addresses.
- **Limits**: both computers have to be on the same network, and one that keeps its devices apart (guest Wi-Fi) hides them
  from each other. SwarmOS installed from a stick has the stick's account, and with it the same key: pair only one of them.
  Shared tasks are not built on it yet.

`os/test/swarm_link_test.py` holds this with several computers made up on one. Two real ones have not been tried.

### Torrents

*Applications → Torrents*, a magnet link or a `.torrent` file opens Transmission, the program from Ubuntu's packages, through
`os/files/usr/lib/swarmos/torrents`. It is the content mesh of the manifold's second stage.

- **Off until the person says yes once.** The question says that others in the same torrent see the internet address and what is
  fetched. It never starts by itself, and closing the window ends it.
- **Queue and caps** it starts with: three downloads and three that are given on at a time, as much given as taken (or half an hour
  without anybody asking) and then no more, 500 KB/s up. The person can change them in its preferences, and they stay changed.
- **Slowing down**: while it is open, the gate is asked every ten seconds. At *throttle* it goes on with 500 KB/s down and 50 up, at
  *defer* with 100 and 10, and at full speed again after half a minute of calm. Nothing is stopped. The turtle in its window shows
  it. Whoever clicks the turtle gets the full speed until the computer was calm once, and whoever turned it on keeps it.
  Pressure is what `uqrcd` measures (processor, memory, battery, heat, drive). A call with a linked computer counts as *defer*. A call in
  the browser is not known.
- **What it does not do**: it hides nothing (no VPN), opens no port on the router, tells the local network nothing, and does not check
  files for anything harmful. It is not joined with linked computers: they don't hear of it.
- `transmission-gtk` typed by its name is the same (`bin/transmission-gtk`), because Transmission registers itself under
  that name for magnet links. It is spoken to over a socket in the person's own run folder, never over the network.

`os/test/torrents_test.py` holds the slowing down, and the test of the image runs it with Transmission. No torrent is fetched in a test.

## Safety

- The user `swarm` becomes root only with `sudo` and the password of the set-up, or through the App Center (below). Until a password is chosen it is locked and `sudo` gives nothing. Whoever chooses the first password becomes the administrator, and `start-password` asks for no other, so the set-up asks for it before the browser opens. For repairs without the password, press `e` in the start menu and
  add `systemd.debug-shell` to the line with `linux`: Ctrl+Alt+F9 is then a root shell.
- Chromium's sandbox is on. The build adds the browser's AppArmor profile, which the package can't do by itself there.
- Swarm Browser's **Update** button runs `pkexec apt-get install`. `os/files/usr/lib/swarmos/bin/pkexec` hands
  that one call to `install-browser`, which copies the file first and installs it only when the list we signed names it and
  it is newer. If the call in `desktop/src/appUpdate.cjs` changes, change it here too. The build takes the public key from
  `desktop/src/updates.cjs` and checks the browser it downloads the same way.
- Ubuntu's security fixes reach a SwarmOS with its next version, which the Update Manager fetches. Nothing fetches it unasked.
- `install-updates` and `snapshot` need no password for the same reason: they take no file, place or version from whoever starts them. The first installs
  only what is newer and signed by us. The second keeps and puts back the person's own settings and account, and nothing else.
- `install-system` needs no password, like `install-browser`, because all it can be made to do is fetch a newer SwarmOS that we
  signed. The place it asks (`/usr/share/swarmos/system-from`) is not what it trusts: the signature is, with the same key as the
  browser's (`/usr/share/swarmos/signing-key.pem`). It never takes an older version, and neither does the start
  (`swarmos_newer`), so a stick that was written by hand with something newer is not put back.
- On a disk, the computer's own list of what to start names SwarmOS's part of the disk by its id. A newer image would bring
  another, so the update keeps the old one (`SWARMOS_EFI_ID` in `swarmos_enter`).
- **The App Center is the exception to all of the above, and bobdub chose it knowing that.** The person at the computer may add
  and remove snaps without a password (`io.snapcraft.snapd.manage` in `50-swarmos.rules`, and only that action). Whoever may
  add any snap may add one that is given the whole system, so this is a way to become root for anything that runs as the user,
  the browser included. A system where the user "has no way to become root" is no longer what SwarmOS is, as long as this rule
  is there. Taking the rule out makes the App Center ask for a password that nobody has, which is how to switch it off.
- The Software Manager goes through flatpak's installation for the user alone. It has no helper with more rights, and must not get one:
  what a person adds there can then never change the system. Flathub is not ours: a program from there is as trustworthy as its maker,
  and its box is as tight as that program asked for.
- `computer-name` needs no password, because all it can be made to do is name the computer, and a name is letters, digits and
  hyphens. The person at the computer may also choose the time zone and set the time (`clock`, which takes only a zone that exists
  and a date and time), and say whether the network sets it (`50-swarmos.rules`). `timedatectl` is refused for the first two,
  because it would also write them to the computer's own clock, which may belong to another system there.
- The manifold (`uqrcd`) only advises. It runs as a user of its own without network, any process may fire a synapse and ask
  the gate, only root may hold a place still, and no answer of it gives or takes a right. Never let anything that guards the
  system (the password, signatures, polkit) ask it.
- The terminal is the user's own shell. It can do what the user can, which is nothing to the system.

## How the design fits

| Part of the design | Where it is |
| --- | --- |
| Hard rules: memory, drivers, permissions, signatures, files | Linux, systemd, AppArmor and the signed lists. Nothing adaptive touches them. |
| Local tick from the start | Linux's monotonic clock. The start waits for no network and no time server. |
| Anchored time and `causalNow()` | `src/lib/time/networkClock.ts`, in the app, once a server or a peer answers. |
| Health score that holds background work back | [Browser Guardrails](browser-guardrails.md), in the app: its governor steps spare copies and page fetching back while the browser struggles, whatever the cause. The system has no score of its own, and the browser is not told how busy the other programs are. |
| Peers without the internet | The browser's [own signaling](swarm-browser.md#with-no-server-at-all) on the local network. |
| Smoothing, routing and pruning across the whole system | Not built. Linux's own scheduler and caches do this work. |

## Building

On Ubuntu 24.04, with the packages from the workflow's first step:

```
sudo bash os/build.sh            # os/dist/SwarmOS.iso, or SwarmOS-arm64.iso on an ARM computer
bash os/test/boot.sh os/dist/SwarmOS.iso
bash os/app/build.sh             # os/dist/SwarmOS.deb
bash os/app/test.sh os/dist/SwarmOS.deb   # installs it on this computer
docker run --rm -v "$PWD:/swarm" fedora:44 bash /swarm/os/app/fedora.sh build /swarm/os/dist   # os/dist/SwarmOS.rpm
dotnet build os/windows -c Release -o os/dist/windows   # os/dist/windows/SwarmOS-Overlay.exe, on Windows or Linux
bash os/window/engine.sh         # os/window/engine.zip, in MSYS2's UCRT64 shell on Windows
dotnet build os/window -c Release -o os/dist/window     # os/dist/window/SwarmOS.exe, with that zip inside
```

The first start in the test also looks at the desktop: the welcome comes once and can be skipped, the menu has its parts and opens, the bar
goes to the top and back, every program to create with opens a window, a Personal Server is set up through its windows, shows how to use it, is unmounted the way Files does it and mounted again (every later start has to find it running with what it holds), the Update Manager reads our signed list and refuses another, and
a box for added programs can be made. `SWARMOS_TEST_FLATHUB=1` (or the workflow's *flathub* choice) also adds a program from Flathub, runs it
and takes it away: that fetches half a gigabyte from somebody else's server, so it is not part of every run.

The test starts the image as a USB stick: with BIOS, with UEFI and Secure Boot, and after another image was written over it. Then it installs
it on an empty disk and starts that. Last, the stick updates itself: the test publishes another image the way the workflow does, on a
server of its own and signed with a key made there, tells the stick to trust that key and ask that server, and has it fetch the image in
three parts. The start after that must put it in place, start once more, be that image, and still have the account. It looks at the screen for the page, types the start password, and from inside it checks that the
browser opened SWARM in its sandbox, that network and sound run, that an unsigned update is refused, and that every later start
finds what the first one kept. It can't tell how real Wi-Fi, graphics or sound chips behave.

`os/windows/test.ps1` runs on a Windows with Swarm Browser installed, such as GitHub's: it opens SwarmOS as a person would, looks at its
desktop from a copy of itself that it starts there, goes to Windows for a moment and back, and leaves by the menu. While it is in Windows
it makes the screen larger, which both sides have to follow. Then it ends each of the two programs the hard way. Every time Windows must be
back on the screen, with nothing of SwarmOS still running and with the room for its windows that fits the screen as it is then.

`os/window/test.ps1` runs on a Windows to throw away, such as GitHub's: it sets `SwarmOS.exe` up as a person would, waits for the
SwarmOS desktop in its window, gives the window another size, chooses *Sleep* in SwarmOS's own menu with mouse and keys, brings the
window back, closes it and waits for SwarmOS to shut down by itself, and opens it once more. Last it ends the app the hard way, which
must take the virtual machine with it. It can't tell how a real graphics chip, microphone or a computer without virtualization behave.
