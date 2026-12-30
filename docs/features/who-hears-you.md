# Who hears you

Brain Chat can be used from inside the Brain or from the main menu. Both share one chat, but only people inside the Brain have voice. The people list in Brain Chat, and the menu on a person's name, say where each person stands.

| Label | Meaning |
|---|---|
| Chat only, can't hear you | They have the chat open but are not inside the Brain. |
| Getting your voice | Their device confirmed in the last 20 seconds that your voice arrives. |
| Checking voice… | Connected, and waiting for the first confirmation. |
| Voice not confirmed | Connected, but no confirmation is coming back. |
| Can't hear you / Can't hear you yet | In the Brain, with no voice connection between you. |

While your own mic is off or muted, nothing is said about your voice. In the chat opened from the menu, people are marked "Chat only" or "In the Brain" when you have no voice there yourself. If you left the Brain's page with its call still running, the labels are the same as inside. A live post's chat uses the same labels.

## What it can't tell

"Getting your voice" means that the sound reached their device. Their speaker may be off, their browser may be holding sound back, or they may have muted you, which is never told to anyone.

## How it works

Browsers in a call send each other receiver reports every few seconds. `voiceReach.ts` reads them from the `getStats()` sample that `callQuality.ts` already takes every 5 seconds, so nothing new is sent and older releases are covered too. `hearingNote.ts` turns the result into words.

The count on the Brain's status bar ("2 here") is everyone in that Brain, you included, with or without a mic.
