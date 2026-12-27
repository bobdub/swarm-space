# SwarmOS

A small system that a computer starts from a USB stick, straight into Swarm Browser. It is in `os/` and is a
product of its own: it installs the published `Swarm-Browser.deb` as it is, and nothing in `desktop/` knows about it.
Nothing is published yet. The workflow `swarmos.yml` builds the image, starts it, and keeps it with the run.

## What is in it

- **Ubuntu 24.04** with Ubuntu's own kernel, drivers and firmware, because that is what the `.deb` is tried on
  (`desktop.yml`) and its signed start files work with Secure Boot. `os/packages.txt` lists what is installed.
- **Swarm Browser**, opened at the start with its window filling the screen. Signing in to SWARM happens there, with the
  account's key, as on any computer. The system itself asks for no password.
- **A bar** along the bottom: the browser, settings and power, open windows, network, sound, battery and time. Settings
  has Wi-Fi, sound, screens, keyboard, time zone and files.

## Trying it

Write `SwarmOS.iso` to a stick of 8 GB or more with balenaEtcher, or Rufus in its *DD image* mode. **Everything on the
stick is lost.** Then start the computer from it (often F12, F9 or Esc while it starts). In VirtualBox, choose the
`.iso` as the disc of a new 64-bit Ubuntu machine with 4 GB of memory.

The start menu also has *safe graphics*, for a screen that stays black, *save nothing this time*, and *Erase the account
on this stick*, which asks once more.

A newer version is written to the stick the same way. The account stays (below), but save its Recovery Link first all the same.

## Where things are kept

- The first start makes a partition named `SwarmOS-data` at 3 GB, far behind the image, and everything is kept there: the
  account, Wi-Fi passwords, downloads and new versions of the browser. **It is not encrypted**: whoever has the stick can read it.
- **Writing a newer image keeps the account.** Programs that write images only touch the length of the image and the last megabyte, so
  that place survives and the next start enters the partition again (`os/initramfs/data.sh`). Files of two systems must not mix,
  so only the person's own things go along: the home folder, Wi-Fi, time zone and the browser. The rest is
  the new image's. If the image has an older browser than the stick was used with, the newer one is put back
  (`swarmos-browser.service`), because old programs must not run over newer data.
- So writing an image does **not** erase an account. The start menu does. A quick format in Windows does not.
- `build.sh` refuses an image of more than 2.9 GB, which could run over the account. Never move the place at 3 GB.
- Sticks made with the image of 28 December 2026 kept the account right behind the image. A newer image erases it, that once.
- From a disc or in a virtual machine there is no such room. SwarmOS then says that nothing is saved.
- Only the stick itself is used for this, never a disk that happens to have the same name. The computer's own disks are not opened and its clock is not changed. It can't be installed on a disk yet.

## Safety

- The user `swarm` has no password, no `sudo` and no way to become root. For repairs, press `e` in the start menu and
  add `systemd.debug-shell` to the line with `linux`: Ctrl+Alt+F9 is then a root shell.
- Chromium's sandbox is on. The build adds the browser's AppArmor profile, which the package can't do by itself there.
- Swarm Browser's **Update** button runs `pkexec apt-get install`. `os/files/usr/lib/swarmos/bin/pkexec` hands
  that one call to `install-browser`, which copies the file first and installs it only when the list we signed names it and
  it is newer. If the call in `desktop/src/appUpdate.cjs` changes, change it here too. The build takes the public key from
  `desktop/src/updates.cjs` and checks the browser it downloads the same way.
- Ubuntu's security fixes reach a stick only with a new image, for now.

## How the design fits

| Part of the design | Where it is |
| --- | --- |
| Hard rules: memory, drivers, permissions, signatures, files | Linux, systemd, AppArmor and the signed lists. Nothing adaptive touches them. |
| Local tick from the start | Linux's monotonic clock. The start waits for no network and no time server. |
| Anchored time and `causalNow()` | `src/lib/time/networkClock.ts`, in the app, once a server or a peer answers. |
| Health score that holds background work back | [Browser Guardrails](browser-guardrails.md), in the app. The system has none of its own. |
| Peers without the internet | The browser's [own signaling](swarm-browser.md#with-no-server-at-all) on the local network. |
| Smoothing, routing and pruning across the whole system | Not built. Linux's own scheduler and caches do this work. |

## Building

On Ubuntu 24.04, with the packages from the workflow's first step:

```
sudo bash os/build.sh            # os/dist/SwarmOS.iso
bash os/test/boot.sh os/dist/SwarmOS.iso
```

The test starts the image three times as one USB stick: with BIOS, with UEFI and Secure Boot, and after another image was written over it. It looks at the screen for the page, and from inside it checks that the
browser opened SWARM in its sandbox, that network and sound run, that an unsigned update is refused, and that the later starts
find what the first one kept. It can't tell how real Wi-Fi, graphics or sound chips behave.
