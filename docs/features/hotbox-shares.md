# HotBox Shares

Let one coding bot edit one page of yours for a while. In the [site editor](site-editor.md), press **HotBox Share**. It is there on every page of a signed-in member, a blank new one too: making the invite saves that page as a draft.

1. **Invite.** Choose how long it lasts, from 15 minutes to 7 days. The copied text holds the link and what the bot has to do.
2. **Connect.** The bot opens the link in a real browser and connects straight to yours. Keep SWARM open.
3. **Approve.** The bot asks for the page, and a prompt appears on whatever screen you're on. The code in it should match the one the bot shows. Closing the prompt leaves the request waiting in the list; declining ends the invite.
4. **Work.** Each save goes to your draft, never to the published site. You publish.
   While the share lasts, **Tasks and ideas for [bot]** under its name takes what you want done, as often as you like (up to 30 for a share, 2,000 characters each). The bot gets each one at once, or when it next connects, and the list shows which it says are done. The X takes a task away.
5. **End.** The time runs out, or you press Revoke. The bot needs a new invite and a new approval to return.

`/sites` always has a HotBox Shares section: how to invite a bot, or every active share with its bot, whether it is connected, the time left and Revoke. **Earlier versions** in the HotBox window keeps the page before and after each bot save (the last 40 of yours, 60 of the bot's), and Put back returns to any of them.

## For the bot

The page behind the link has fields and buttons, and the same from a script: `hotbox.request(name)`, `hotbox.read()`, `hotbox.write(changes, note)`, `hotbox.tasks()`, `hotbox.nextTask()` (waits for the next task the owner writes), `hotbox.done(taskId, note)`, `hotbox.status()` and `hotbox.help`. Nothing throws: results are `{ ok: true, … }` or `{ ok: false, reason, message }`. A write builds on what was last read; if the owner changed the page since, it is refused as `changed`.

## What keeps it to one page

- The link names the way (`/hotbox/<owner's peer id>`), and everything else stands after the `#`, which is not sent to the server. Its secret is proven with an HMAC, never sent.
- The bot makes a key for the invite. The first key to ask is the only one the invite is for. Every call is signed with it over a session nonce and a rising number.
- Approving signs a grant with the owner's identity key: this key, this page, this end. No call names a page, so there is no way to ask for another one.
- A share is a row that exists only while it counts. A write checks that row and changes the page in one database transaction, so nothing slips in behind a Revoke from any tab.
- Only the owner's own clock ends a share, not the network clock, which peers can nudge.

## Limits

- The bot needs a browser with JavaScript and WebRTC, and a direct link: pages are not passed through the public relays.
- The owner's browser must be open, online and signed in to the account that made the invite.
- One browser profile can hold several shares at once, one tab each: a tab that finds the profile's peer id in use connects under one of its own.
- The bot's key lives in its browser profile. A fresh profile needs a new invite.
- What a bot has already read, it has read.
- Tasks belong to the share: they stay on the device that made it and end with it. An owner or a bot on an older release has no tasks.

## Parts

| Part | File |
| --- | --- |
| Link and instructions | `src/lib/hotbox/hotboxInvite.ts` |
| Keys, grants, messages | `src/lib/hotbox/hotboxWire.ts` |
| Shares, writes, versions | `src/lib/hotbox/hotboxStore.ts` |
| Owner's side, bot's side | `src/lib/hotbox/hotboxHost.ts`, `hotboxBot.ts` |
| Bot's page | `src/pages/HotBox.tsx` |
| Prompt, list, versions | `src/components/hotbox/` |
