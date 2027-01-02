# Publishing Desk

Once a video is on YouTube, the Desk shares it on other apps at the times you choose. It is part of Swarm Browser for
Windows, Mac and Linux: open it from **Apps**, or from the menu at the end of the toolbar.

## Using it

1. Choose a passphrase of at least 12 characters. It can't be recovered. Without it, start over.
2. Paste a YouTube link, tick the apps, and give each its date, time and words. `{title}` and `{link}` are filled in.
3. Press **Schedule**. That is your yes to post.

For several videos, put each link on its own line, up to 366. They go out one a day, at the same time on the clock through
daylight saving. A title can follow a link.

| App | What happens at the time |
| --- | --- |
| Swarm Space | Posts by itself, as the member who was signed in when you scheduled |
| MintMe | Posts by itself on the page of the token whose API key was there when you scheduled |
| X, Facebook, Minds | Reminds you, opens the app and copies your words. You press post |

- Swarm Browser has to be running, and the Desk unlocked. After a restart it asks for the passphrase if something is waiting.
- A video is shared only once it can be watched. Until then it is tried again through the day. YouTube also answers for unlisted videos.
- What was missed goes out later the same day. After midnight it waits under **Needs you**.
- Each app gets at most one post a minute.
- If it isn't clear whether a post went out, the Desk looks for it. If it isn't found, it asks you. It never sends again on a guess.
- **Pause everything** stops all sending. **Lock** closes the vault.

## How it is kept safe

- **Apart from the web.** The Desk runs in the app's own process and window. SWARM's page, members' sites and websites can't
  read it. SWARM's page can only ask to open it, and is handed the words of a Swarm Space post when it is due.
- **Encrypted.** One file, `publishing-desk.vault`, in the app's data folder. scrypt (N 2^17, r 8) makes the key from the
  passphrase, and AES-256-GCM shuts the posts and the keys in separate boxes. On Windows the keys are also locked to your
  Windows account, so a copied file is no use on another computer. Only whether something is waiting can be read without the passphrase.
- **A key is never shown again**, not even to the Desk's own window, which has no network.
- **MintMe's key can also trade and withdraw.** MintMe's documentation shows no key that can only post. Swarm Browser asks
  only for your token's posts, at one fixed address, and refuses to follow it anywhere else.
- **No passwords** of other apps are asked for or kept.
- **Out of view.** On Windows and Mac the window stays out of recordings and shared screens. Notices never name the video.
- **Backup:** your posts, shut with your passphrase, without any key. Restored posts wait for a new time.

What this can't do: a harmful program that already runs on your computer while the Desk is unlocked could read what the
Desk can. A weak passphrase can be guessed by somebody who has the file.

## How it works

| Part | File |
| --- | --- |
| Window, and all it may ask for | `desktop/src/publishingDesk/index.cjs`, `desk.html`, `desk.js` |
| Encrypted file | `desktop/src/publishingDesk/vault.cjs` |
| Cards, dates, words | `desktop/src/publishingDesk/plan.cjs` |
| When to send, and never twice | `desktop/src/publishingDesk/sender.cjs` |
| MintMe, Swarm Space, YouTube | `desktop/src/publishingDesk/apps.cjs` |
| Posting to Swarm Space | `src/lib/apps/deskShares.ts`, `src/components/apps/DeskShares.tsx` |
| Tile under Apps | `src/components/apps/PublishingDeskDialog.tsx` |
| Tests | `desktop/test/publishingDesk.test.cjs` |

## Not there yet

Posting by itself on X (its API charges for each post) and on a Facebook Page (needs the member's own Meta app).
