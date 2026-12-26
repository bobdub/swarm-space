# Hosted pages and Page Vaults

A page in the [site editor](site-editor.md) has one of two types.

| | Allow full distribution of code | I host and send the code |
| --- | --- | --- |
| Who has the code | Everybody who visits | You. Visitors get the view only |
| Who runs the rules | Each visitor's browser | Your device |
| While you are offline | Still opens | Paused |
| Page Vault | No | Yes |

A page given out in full can't pay rewards, because a visitor who has all the code can change what counts as a win.

## Writing a game

HTML, CSS and JavaScript are the view, and every player gets them. **Rules** stay on your device. "Start from an example" gives a small working game.

```js
// Rules
function start({ random }) { return { state: { secret: 7 }, show: { message: 'Guess' } }; }
function play({ state, input, random }) { return { state, show: { message: 'Yes!' }, win: input.guess === state.secret }; }

// The page's JavaScript
swarm.onShow((show, info) => { /* draw it; info has over, won and reward */ });
swarm.send({ guess: 7 });
swarm.restart();
```

- `state` is each player's own and never leaves your device. `show` is what they get.
- `win: true` pays the vault's reward, and a number pays that many tokens, up to the reward. A win, or `over: true`, ends the round.
- `random()` gives a number from 0 up to 1 that nobody can predict. An input can be anything, so check it.
- The preview plays the draft with its real rules and pays nothing.

## Page Vault

Publish the page, then choose a token, an amount to lock and the limits. Each win has to pass all of them:

| Limit | What it does |
| --- | --- |
| Most tokens per win | Caps a win, whatever the rules ask for |
| Wins per player | Counted per account, also from the ledger |
| Minutes between wins | A wait for each player, also from the ledger |
| Locked amount | Nothing beyond it can be paid |

The tokens wait in a [hold](token-holds.md) whose key only you can open. A win is written down first and then sent as a signed transfer whose id is made of the vault, the player and which of their wins it is, so the ledger takes it once. If your wallet is locked, it is sent when you unlock it. Credits can't be locked, because they have no shared ledger. A page can be taken down or given out in full only once its vault is empty.

## How it stays with the author

- **Older releases.** What is published is a small ordinary site: a mark that names your device, the description and a short notice. The signed record has no new field, so every release checks it, keeps it and passes it on. Older ones show the notice.
- **Who is playing.** Messages travel on the direct, encrypted link only. A player is the account that proved its key on that link. Whatever a message says about its sender is ignored.
- **What is let in.** Messages are read field by field, an input is at most 4 KB, and each player has an allowance of about 8 messages a second.
- **The rules' sandbox.** They run in a worker inside a sandboxed frame, with no network, storage or wallet, and are stopped after 2 seconds without an answer.
- **The page's sandbox** is that of every site. It gains only `swarm`, which passes words to the app around it. Rewards are shown by the app, outside the page.
- **Fail closed.** The visitor's side decides nothing. If your device stops answering, the page pauses within about 16 seconds. It asks your device which version is live, so a page moved, changed or taken down elsewhere is closed here.

## Limits

- Limits count accounts, and one person can make many. The locked amount is the only hard cap, so lock what you would be glad to give away.
- A round lives in memory: closing your browser ends the rounds being played. Rewards already won are kept.
- Each player has a round of their own. Games between players are not built.
- Hosted pages don't open in the Android app yet, whose sandbox has no way to talk while a page is open. They do in a browser and in Swarm Browser on a computer.
- The page runs only on the device that published it. Its draft, rules included, follows you to your other devices, and publishing from one of them moves the page there.
- Every page you host needs SWARM open, online and signed in.

## Parts

| Part | File |
| --- | --- |
| Page type, published notice, example | `src/lib/hosted/hostedPage.ts` |
| Rules sandbox | `src/lib/hosted/rulesRunner.ts`, `public/rules-frame.html` |
| Rounds and wins | `src/lib/hosted/gameRounds.ts` |
| Host, visitor, messages | `hostedHost.ts`, `hostedVisit.ts`, `hostedWire.ts` in `src/lib/hosted/` |
| Limits and payments | `src/lib/hosted/pageVault.ts` |
| Pages and wins on the device | `src/lib/hosted/hostedStore.ts` |
| Screens | `src/components/hosted/` |
