# Bees

The village's honey hive is where all bees come from. Its queen sends daughters
out, and they send daughters in turn, so hives spread through the wild trees.

## Queens

Every hive has one queen, sitting at its entrance. She is longer
than her workers. She wears no mark: her colour, bands and size are only what
she inherited, and her workers share them. Nothing is written about her on
screen.

A queen reigns for about 17 of the village's days (a day is about 3.4 real
hours). Then a daughter takes over the same hive.

## Swarms

From her third day a queen of a well-fed colony may send a daughter out: about
one day in four. The daughter waits beside her mother until late morning or
early afternoon, bees gather at the hive for 2.5 minutes, and the swarm flies
to its new tree, where it builds a hive in 20 seconds.

A swarm settles past the horizon of the hive it leaves: 250 to 800 m away, in a
free wild patch with at least two trees and a flower, one colony to a patch. One
swarm in ten is caught by the wind and can come down up to 1,700 m away. The
world holds 240 colonies at most. This holds from 5 January 2027, 08:37 UTC;
before that a swarm settled within 160 m, or 1,250 m with the wind, and the hives
founded then stay where they are.

## Near and far

Only the clock decides what a far hive is doing, so nothing runs for it. A hive
is placed together with its tree when a player comes within 95 m. Its queen and
bees are made at 90 m and come out one after another between 70 and 50 m. Past
105 m they are taken away again. A swarm is drawn only within 160 m.

Colonies can be lost: more often when hungry, and food runs short where hives
stand close together. The village's own colony is never lost.

## Flowers

Bees visit the 16 flowers nearest their hive. In the village 54 spots flower in
turn besides the 18 that always do, 30 of them under the trees. Every wild patch
grows 2 to 8 flowers more than its first ones, near its trees (`blooms` in
`wildLand.ts`). These don't count toward where colonies settle or how well they
feed, because that would rewrite the history of the bees.

## Evolution

The first queen descends from the same base cell as all other life, by a line
that ends where the village's bees have always been (the bee's landmark). From
her on, each daughter takes about half her genes from her mother and half from
the drone of a hive in reach, and a mutation follows. Swift, light bees that
work together feed better, so their hives last longer and swarm more. Colour,
bands and size are inherited too, and drawn: the first queen has the yellow the
village's bees always had, and her line drifts from there. Colour gives no
advantage, so only chance and descent move it.

It begins on 24 December 2026 at 22:20 UTC (25 December, 11:20 in Auckland).

When a queen has drifted far enough from the first of her species, hers is a new
one. A species that has lasted 98 village days (two weeks) becomes stable.

## What players do

- **Bucket:** 3 Honey once a day from every hive, wild ones too, counted for the account on all its devices.
- **Axe on the hive's tree, or any tool but a Bucket on the hive:** the bees move
  to the next tree of the same patch, for everyone, and may come back after an
  hour, when the tree has grown again. With no other tree there the hive is gone
  until then. The colony itself lives on.
- Nothing may be built over a tree with a hive in it.

The mini map shows every hive with 🐝.

## What is shared

Only fellings and broken hives, as nature events that last an hour. Queens,
swarms and hives follow from the shared clock and the ground
(`src/lib/brain/evolution/beeLife.ts`, `src/lib/brain/nature/wildHives.ts`).

## Ember's Brew

The skeps there hold a colony of their own, a daughter hive of the village's, kept by people and so never lost. Wild bees
settle on that land from 2 January 2027, 05:11 UTC. Nothing about either changes what other bees did before that day.
