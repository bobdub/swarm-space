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

## Teaching it a thing

Two ways, both keeping the lines of the drawing with its words (`artLessons.ts`):

- **Teach now** (`TeachInfinity.tsx`): type a prompt, paint it, press Teach.
  Nothing is made, so the paint costs nothing.
- **A name given in the Lab**: a drawing Infinity may learn from is learned with
  the name its maker typed. Names the Lab fills in ("Wood & Gold") are skipped.

Up to 5 drawings for a prompt and 40 in all. When there are too many, the oldest
named in the Lab go first. A topic that holds every word of a taught prompt uses
its drawings; the prompt with the most words wins.

## Remixes, never copies

bobdub, 2 January 2027: "we don't want direct reproductions". `artRemix.ts`:

- From one drawing it changes the proportions, lean and paints, may turn it
  round, fills shapes that have nothing inside, and adds marks of its own.
- From two or more it blends two: their large lines are matched and brought to a
  place and size in between, and the picture takes lines from both.
- `likeness` compares where its lines are and which way they run with every
  drawing for that prompt, also mirrored, both without its own marks and with them. From
  `TOO_CLOSE` (0.72) on the picture is refused. A slightly bent copy scores about
  0.9; remixes usually score 0.3 to 0.65. It gets 12 tries, each bolder.

One drawing is enough. More give more variety. A drawing of a single line or
circle leaves little to remix, so it may find nothing to show.

A remix skips the gate below when it is shown, but must pass it to teach
Infinity itself on a 25th turn.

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
plus a few KB, at most about 16, for each drawing it knows by name.
It is not in Infinity's language memory and is never sent to a peer. "Forget what
it learned" empties it.

Nothing was added to a creation's record: the label carries "Made by Infinity"
and the id starts with `mint:infinity_`.
