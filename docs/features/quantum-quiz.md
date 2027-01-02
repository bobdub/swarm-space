# Quantum Quiz

The pub's weekly quiz. Its sheet stands on the bar of The Green Cat & Red Dragon, by a candle and a jar of coins:
"Pick up the quiz" opens it, standing or from a stool.

## How it goes

- Every quiz ends on **Thursday at 9 pm in New York**, summer and winter, and the next one opens at once. Quiz no. 1 opens on
  5 January 2027 (00:00 UTC), when the ledger rules it needs start, and ends on Thursday 7 January.
- Every time on the sheet, the card on the bar and in messages is **Swarm Space time** (`worldTime` in `quizWords.ts`), as the pub clock
  shows it. **Your local time**, the button under that clock, gives the same moments where the reader lives.
- **Practice rounds** are free and always open, before the first quiz and to guests too: twenty questions that leave out the player's own
  paper. They win nothing, are never handed in and go on no record.
- Entering costs **2 SWARM**, and 0.000001 more goes along with the answers; who can't cover both isn't charged. Four villagers enter each week too, from the village's community chest; the eight founders take turns.
- Twenty questions, 20 seconds each, at any time in the week. A question's clock starts when it is turned over and doesn't stop
  for a closed window. The last entry is at 8:30 pm; what isn't finished at 8:50 is handed in as it is.
- All fees go into **Bob's Kitty**. At nine, **a fifth goes to the swarm** (the Market Vault) and the best score wins the rest.
  Equal scores share it. What a villager wins goes back into the community chest.
- A member can choose what the **next** quiz asks most about, for **5 SWARM** into its kitty. The first to do so has it, and the topic
  gets 8 of the 20 questions. This is open from the moment one quiz opens until half an hour before it ends.
- The record on the sheet keeps everybody's best and last score, wins and winnings, and what Bob's Kitty has earned and given since
  the first quiz. The Donor Leaderboard lists Bob's Kitty by name for what it gave.

## The questions

`questions.ts` holds 24 in each of 13 subjects: Swarm Space, MintMe, language models and ten general ones. Everybody has the same
subjects, but each player's questions are drawn for them alone, and none comes back before its subject is used up. Facts about MintMe
come from mintme.com's [coin page](https://www.mintme.com/coin) and [help pages](https://www.mintme.com/kb).

## Who runs it

Nobody in particular. Any signed-in member's device that is online enters the villagers and carries the payouts (`quizKeeper.ts`), under
ids every device would give them, and every peer checks them (`quizLedger.ts`, called from `chain.ts` and `payoutRules.ts`). If nobody
is online at nine, it pays out when somebody next is.

## Limits

- No server marks the sheets. The questions and answers ship with the app and a player's marks are their own app's word, so a changed
  app could claim a better score.
- A device on a release from before this one refuses blocks that carry a villager's entry or a payout, until it updates.

## Changing it

Fee, topic fee, the swarm's share, subjects, villagers and the closing time are at the top of `quizLedger.ts` and `quizTime.ts`. Until
quiz no. 1 opens they can simply be changed. After that, peers have checked quizzes by them: give a change the number of the first quiz it
counts for. Questions can be added or put right at any time.
