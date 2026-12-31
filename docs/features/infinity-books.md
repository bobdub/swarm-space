# Books Infinity learns from

Infinity learns from what people write in SWARM, and from books on an approved list (`src/lib/brain/sources/approvedSources.ts`). The first is *Ember's Brew* by MindsGaming.

## What is learned

Only which words belong together: that *bees* go with *honey*, or *stone* with *tablet*. When somebody writes about bees and Infinity knows no line with that word, it can now find one about honey. It also helps to join parts of two lines.

- Infinity still speaks only in lines people taught it and its own. A book adds no sentence and no new word to say, so it never quotes one.
- What people here say leads: a book's ties count for at most 0.6 of 1.
- Peers are sent nothing of it. Every device has the same lesson with the app.

## What is kept

A lesson (`sources/lessons/<id>.json`): the words the book uses, how often, and how often two of them stand within four words of each other in a sentence. Pairs met once are left out and everything is in alphabetical order, so the text can't be put together again from it. The text itself is never in the app or the repository, and the app never opens the author's page.

## Forgetting a book

- **On one device**: Infinity's profile, "Learning & availability", the switch beside the book. The author's name and link stand there too.
- **For everybody**: delete its entry in `approvedSources.ts` and its lesson. It is gone from each device with the next update.

A book's ties are kept apart from what people taught and are never saved, so nothing stays behind. Something Infinity said earlier with their help stays said.

## Adding a book

1. Get the author's permission. That a text can be read by everybody is not permission. Sites whose terms forbid collecting, such as Wattpad, are never read by a program: the author has to give the text another way.
2. Add the book to the list, with who gave permission and when.
3. Put its text in a folder outside the repository and run `node scripts/make-lesson.mjs <id> <folder>`.

A link somebody posts never adds a book.
