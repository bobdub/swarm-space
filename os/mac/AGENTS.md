# SwarmOS for Mac

`SwarmOS.dmg` holds one Swift app for Apple's chips and Intel's (`docs/features/swarmos.md`, *On top of macOS*). It is the same
product as `SwarmOS-Overlay.exe` and `SwarmOS.deb`, under the rules for SwarmOS in the root `AGENTS.md`.

- macOS has one desktop, so SwarmOS lies over it and hides what was showing. Everything it hid must come back on Sleep, Close,
  Quit and every ordinary end (`giveBack` in `Shell.swift`).
- Close and Restart close only what SwarmOS opened itself (`ours`), never a program that was open before.
- Never change a setting of macOS, the Dock's included, and never ask for a permission (Accessibility, Screen Recording).
- Restart, Sleep and Close are about the app, never about the Mac.
- bobdub wants every SwarmOS download to have the same layout: keep the menu's lines and their order as in
  `os/files/usr/lib/swarmos/start-menu-list`, and the bar's colors as in `os/files/etc/xdg/tint2/tint2rc`.
- `SwarmOS --tell` hears wake, sleep, restart and close from anybody. Its other words are for `test.sh` and are heard only under
  `SWARMOS_TEST_STATE`: never let one of them open a file or a program that the caller names.
- Nothing here can be built outside a Mac: `swarmos-mac.yml` is the only build and test. A view's stored properties must not take
  the names AppKit already uses (`menu`, `window`, `frame`).
