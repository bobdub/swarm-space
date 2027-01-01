# Infinity's pictures

Infinity paints patterns in the Lab's own materials (Lab & Remix, tab
**Infinity**, or the builder panel's Lab section in the Main Brain). It learns its style from the pictures a member finishes. The plan
is bobdub's of 1 January 2027, "Teach Infinity to draw".

## What happens

1. The member turns it on. Until then it learns and paints nothing. The same
   holds for a shy node, a member who turned Infinity off in the Brain chat, and
   a guest (`whyQuiet`).
2. A picture finished with Hang in the Main Brain is read as an 8×8 grid and a
   few numbers about its lines and materials (`pictureSummary.ts`). They go into
   a running average of the newest 40 or so. Pictures for a project, cleared
   drawings and other people's pictures are never read. Earlier pictures are
   learned only when the member presses the button for it.
   **Learn from anything I paint** is a second switch, off at first (bobdub, 2
   January 2027). With it on, items, tools and rods finished in the Main Brain
   are read too. Cleared drawings and projects still are not.
3. Asked, or by itself at most every 2 hours while nothing waits, it paints one
   picture and shows it to the member only.
4. Kept, it becomes an ordinary Lab picture named "… · Made by Infinity", which
   everybody gets like any other. Thrown away, it is gone.

## How it paints

`artGenerator.ts` puts more lines where people put more ink, running the way
theirs run, about as long and as curved. Materials are chosen by how often people
use them, and use them together; a word such as "sea" makes Water likelier. A
field of its own (`openStudioField`) leans the lines and lights the colours. The
brush is the player's own (`wetPaint.ts`), so colours mix where lines cross. The
same memory, topic and turn always give the same picture.

A topic sets a mood. It draws a thing only when somebody taught it that thing.

## Teach now

The member types a prompt, paints it, and presses Teach (`TeachInfinity.tsx`).
Nothing is made, so the paint costs nothing. The drawing adds to the style like
any other, and its lines are kept with the words (`artLessons.ts`): up to 3 for
a prompt and 24 in all, the oldest going first.

A topic that holds every word of a taught prompt is painted from one of its
drawings (`paintTaught`): the same lines with the same brush, turned, stretched
and bent a little differently each time. The prompt with the most words wins.
Such a picture skips the gate, since a person chose it and will ask for it
again. To teach Infinity itself on a 25th turn it must still pass.

## Keeping it from running away

- Every picture passes the gate (`artGate.ts`) before anyone sees it: not nearly
  empty, painted over, one colour, or a repeat of the last 12.
- Every 25th picture of its own may teach it, if the member kept it and it passes
  the gate once more. Only Infinity's own pictures count as turns.
- Only its last 5 such lessons are held, and together they never weigh more than
  a tenth. The starting style always weighs as much as two pictures.

## Where it is kept

One entry for each account in this device's local storage (`infinity-art:v1`),
about 25 KB: numbers, the log of the last 300 turns, and the one waiting picture,
plus up to about 16 KB for each drawing taught with Teach now.
It is not in Infinity's language memory and is never sent to a peer. "Forget what
it learned" empties it.

Nothing was added to a creation's record: the label carries "Made by Infinity"
and the id starts with `mint:infinity_`.
