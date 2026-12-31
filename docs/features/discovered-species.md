# Discovered species

The Builder panel's **Discovered** tab is a wiki of the evolved species a
player has met: the cells of the sea, the walkers on the beaches, and the
plants of the meadows and the pond's bed, and the life in and around the pools of
Cindra, Verdane and Nivara. The pond's own fish are not in it.

## Meeting one

With any tool in hand, click or tap a creature or plant within 30 m. Gathering,
cutting, hunting or fishing one counts too. The first time, its species is
entered with what that body showed:

- its colour;
- rooted or mobile;
- how its body is made up of H, C, N, O, P and S;
- when it was discovered, in the world's own calendar (hover for real time).

A click does nothing else: whatever the held tool did with it before, it still
does. Entries are kept for the account (`brain-species-found-v1:<user id>`, at most
1,000; the oldest unnamed one makes room) and go to the member's own devices.

## Pictures

Each entry has a picture of the species, where it was met, and whether it still
lives there, lives elsewhere now, or has died out. None of it is stored: evolved
life is a pure function of its place, the shared clock and what players killed there, so
`speciesTracing.ts` lives every place through again, in slices of 6 ms (about two
seconds in all, while the tab is open), and meets each species on the day it was
discovered. This also gives pictures to entries made before there were any.
`speciesPortraits.ts` draws the lineage it finds with the code that draws it in
the world (`lifeDrawing.ts`), and the picture is kept until reload.

The picture is of the line whose colour is nearest to the one that was seen; the
very body that was clicked may have differed a little. A species from before a
change to the rules of evolution can't be met again and shows only its colour.

## Names

An unnamed species is "Unknown species" everywhere. What it resembles is never
said, also not in the message for a gather or a catch.

When an unnamed species is discovered, or its entry is on screen, and at least
one other player is connected, the device asks for that one species:

```
{ type: 'species-name-query', speciesId }
{ type: 'species-name-record', speciesId, name, namedBy, namedAt }
```

Only a peer that holds a name answers. If nobody does in 2.5 seconds, the entry
offers a name box (at most 32 characters). Saving keeps the name, marks the
entry gold ("Named by you") and sends the record to connected peers, who keep
it to answer others. Lists of names are never exchanged. Without a connection
the entry only says to connect with other players.

A name can't be changed. If two players named the same species while apart, the
earliest `namedAt` wins, so the later name, and its gold mark, gives way. The two
records meet when either player, connected to the other, clicks the species or
looks at its entry: a named species is asked about too (at most once a minute),
and a peer that receives a later name than its own answers with the earlier one.

Records are not signed. `namedBy` and `namedAt` are what the sender says; times
before naming existed (24 December 2026) or more than 5 minutes ahead are
refused.
