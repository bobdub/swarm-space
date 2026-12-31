# Apps

**Apps** sits below Chat in the main menu and opens eight tiles: Create a Meeting Room (`/meetings`), RolePlay (`/roleplay`), Calendar, NotePad, Sites (`/sites`, see [Site editor](site-editor.md)), Arcade (`/arcade`, see [Games arcade](arcade.md)), Bounties (`/bounties`, see [Bounty Board](token-holds.md#the-bounty-board)) and Publishing Desk (in Swarm Browser, see [Publishing Desk](publishing-desk.md)).

## Calendar

Pick a day and time, a place (a project, a meeting room or the Brain), a title and notes. The event is posted on your channel with a countdown.

- **Same countdown for everyone:** the time left is counted from the network clock. The date is shown in each viewer's own time zone.
- **Private project:** the event stays on the project's page, for its members only.
- **Meeting room:** you host it from the device that posted the event, so open it there when it starts. Anyone who sees the post can join.
- **Changing an event:** edit the post to change its text, or delete it. The time and place can't be edited.
- Guests are asked to create an account.

## NotePad

Notes are encrypted and kept only on your own devices. Your devices pass notes to each other directly, or in a sealed parcel that the people you are connected to carry and can't open. They are never posted or put in a backup file, so clearing the only browser that has them loses them, unless somebody still carries your latest parcel. Each account sees its own notes. People without an account share one set per browser.

The key is made on the device and can't be exported. It protects the stored notes, not against someone who can already open the app under your browser profile.

## How it works

| Part | File |
| --- | --- |
| Menu entry and tiles | `src/components/navigationItems.ts`, `MobileNav.tsx` |
| Event tag, places, time left | `src/lib/apps/eventPost.ts` |
| Countdown on a post | `src/components/apps/EventCountdown.tsx` |
| Publishing, shared with the post composer | `src/lib/content/publishPost.ts` |
| Encrypted notes | `src/lib/apps/notepad.ts` |
