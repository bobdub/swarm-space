# Ember's Brew island

The village of *Ember's Brew* (MindsGaming, Wattpad) traced on land of its own in the Brain, with the dragons' mountain at
its far south, as the mountain is at the end of the road on the story's map. bobdub first asked for a separate island very
close to the dragons (31 December 2026), and on 1 January 2027 for a full continent.

- **Where and how big:** discs of land run together (`EMBER_ISLE_LANDS`) and on into the dragons' mountain: about 1.1 km
  across and 1.8 km from the far shore to the other side of the mountain. The land has the shape of the story's map, because
  bobdub asked for "a village that conforms to the map we drew from the book". The right one of two natural islets off its
  coast is part of it now. bobdub first wanted every house to see the Sun rise, then dropped that (1 January 2027). The Earth has
  seasons now, so every house has it: in the village's middle the Sun is up for between 0.31 and 0.69 of a game day. South of
  the scarecrow there are times of year when it never rises, and others when it never sets.
- **Ice:** the pole's ice has thawed on this land, for the eye and for every rule (`isPolarIce`), so grass, flowers and
  trees grow there by the ordinary wild rules, and wild hens settle clear of the village (`onEmberTrace`). The top of the mountain and the pole's other side keep their ice.
- **The golden path** runs from the gate over the empty land and up the mountain, as far as the bare rock under the throne.
  Whoever takes it comes within the dragons' reach. They strike no farther than 400 m from the pole, and the gate stands about 590 m from it.
- **Ground:** registered in `earth.ts` like the shared village's island, so the terrain, the map and walking all read
  it. The Earth shader fades to polar ice from about here, and thaws a circle round the island (`EMBER_THAW_GLSL`).
  Trees, flowers and grass grow by the ordinary wild rules, off the roads.
- **Plan:** `emberIsle/emberIslePlan.ts` holds each place, road, stream, bridge and thing in the units of the story's
  map, its top towards the mountain. Change one there and its mark, what stands there and its clear ground move with it.
  The plan is laid evenly over the whole land (`over`: 0.88 m a unit across, 1.15 m down), but each place (`SPREAD`, an
  ellipse) keeps the 0.24 m a unit it was built to, so houses, bridges and what belongs beside them stay as they were and
  only the ways between them grew.
  Read positions through `planMetres` and `planPoint`, never by multiplying.
- **What stands there** (`emberIsleProps.ts`, `emberIsleThings.ts`): the thing itself at every place, asked for by bobdub
  on 31 December 2026 ("I need the village to be complete"): the stump where Ember hatched, the second stump, the
  scarecrow and his Well of Souls, Nate's stand, the chopped tree, the burnt still, the Tree of Fruit, the rope round
  its tree by the lake, the frog and the toad at their bridges, the troll and the way into the underworld, the fishing
  stand, Jill's cows, Dot's wolf, the farm gate, rail fences, and the gateway with the yellow bricks and the tablet's
  lost shards. A place has a signpost only while the thing is missing (`signed` in `EMBER_PLACES`): today none has one.
  Names are cut into the six gravestones instead.
- **Fields** (`emberCrops.ts`, drawn by `EmberCropLayer.tsx`): corn and wheat with the way to the cabin between them,
  pumpkins, and tobacco with the last two blueberry bushes beside it, and the
  blueberry patch in close rows. They live (`cropGrowth.ts`):
  each plant comes up from seed, ripens in the time the villagers' gardens take (about two hours), stands ripe for some
  days, dies and seeds again, each in its own time by the shared clock. A Bucket picks a ripe one for 1 Food (corn, wheat,
  pumpkin, blueberries) or 1 Fibre (tobacco, the grass along the trail), and it grows again from seed for that player.
  The fields hold about 11,200 plants and bricks. They are drawn in patches of 16 m (`cropPatches.ts`), so those out of view cost nothing,
  and in plainer shapes of the same size and colour from 20 m and again from 70 m (`emberCropShapes.ts`). Before that they
  took about three quarters of the time to draw a picture there, even where no field could be seen.
  Its people, animals and crops are not worked out at all while the viewer is far from the island (`emberFar.ts`).
- **The story's trees and flowers** (`emberPlants.ts`, drawn by `StoryPlant.tsx`): the Tree of Fruit, the big tree by Cane's
  grave, the rope tree, the black flower and the flowers by the hives are ordinary wild plants with the story's look, as
  bobdub asked on 1 January 2027 ("we have to follow the same rules as everywhere else"). An axe fells a tree for everyone
  and it stands again after an hour; a Bucket picks its fruit when ripe, or the flower. The frozen rose is a relic in ice,
  not a living plant.
- **Words out of doors:** the graves carry their names, and Jack's, Cane's and the bartender's what the traveler says over
  them in *Embers Brew* (`words` in the plan, `EmberGraveWords.tsx`). Each house has a mailbox with a name
  (`mailbox-…`), on the verge of the main road where its own way turns off, so the postman can reach them all from the road
  (bobdub, 2 January 2027).
  Seven signposts stand at the crossings (`emberSigns.ts`): the way each arm points is worked out from the plan's roads,
  and how far it is comes from the books, in their miles. An arm without a distance is one the books do not give.
  Where things stand to one another is the books' too, and a test holds the main ones (`has everything where the books have it`). The marks' material is drawn nearer than it is (`GROUND_NUDGE`), so writing on it takes `BOARD_NUDGE`.
- **Solid things out of doors** (`emberSolids.ts`): trunks, stumps, stalls, stones and fences stop a walker. Roads, paths,
  gates and bridges stay open, which `emberVillage.test.ts` checks.
- **Relics** (the book *Embers Relics*): the kettle, sticks and stones and shell on the stump; the locket and earring on
  the well's rope; the chess board, full beer, grilled cheese, stove, recipe, notes of the Song and Thanatos' hat in
  the bar; the cowhide, Jack's bow, the book of spells, the backpack and drying leaf in Sue's shed; the death note on
  Nate's counter; the flask and the cane on their graves; the chart and jars by the underworld; the egg in the chopped
  tree; the frozen rose by the cabin.
- **Mushrooms** grow in five beds by the paths (`EMBER_MUSHROOMS`), and are living, evolved ones: bobdub asked on
  1 January 2027 why they could not be gathered, and that everything be governed by evolution. Their spores came from
  the mushrooms that had arisen in the meadows, a species a bed (`evolution/spores.ts`, `getMushroomBeds`). They are gathered
  with a Bucket, die, breed and change as any other life does.
- **The stone tablet** by the gateway carries the whole song the traveler reads there in "A Myth, A Myth", in the book's
  words (`emberIsle/tabletWords.ts`), as bobdub asked. In the later books it cracks and shatters; here it is still whole.
- **Houses you can walk into** (`emberIsle/emberHouses.ts`, drawn by `emberHouseParts.ts`): Potions of Ale with its
  counter, stools and back door; Jill's house with an upper floor; Farmer Bill's farmhouse with a porch; Sue's hut and
  her shed; the scarecrow's mansion of three floors; the barn; Cane's cottage with its door broken in; and Poe and Rose's cabin past the corn. Each stands
  where its outline is on the plan. The walls and floors underfoot come from the same numbers as the drawing. Doors
  stand open, and indoors you see through your own eyes.
- **Pictures** (`emberIsle/emberPictures.ts`, `emberPaintings.ts`, drawn by `EmberPictureLayer.tsx`), asked for by bobdub on
  31 December 2026: 42 framed works in oil, watercolour, stained glass, woodcut and etching, on the walls of all nine
  houses. Each was worked in code from the picture MindsGaming put with a poem or chapter on Wattpad, and suits who
  lives there. A click names the poem, its book and MindsGaming. A house's pictures share one sheet
  (`src/assets/embers/<house>.webp`), fetched only near that house. `emberPictures.test.ts` keeps them off windows, doors,
  shelves and stairs.
- **Who lives there** (`emberIsle/emberFolk.ts`, drawn by `EmberFolkLayer.tsx`), asked for by bobdub: Jill keeps the bar,
  with Courage and Dew as guests. Dot looks out of Jill's window and Bell is by her door. The Traveler sits on the farm
  porch, and The Boy feeds the hens. Nate minds his stand and Cliff minds the fishing stand. Hope and Magic talk
  before the mansion, and Poe and Rose walk up and down the road. Those who are dead in the story have their graves
  instead. You talk to them, and to the troll, as to any villager ([villager-talk.md](villager-talk.md)).
  They live by the rules of the home village (`emberIsle/emberLife.ts`; "make everything conform to the rules … but nothing
  should contradict the story", bobdub, 1 January 2027). The village's own needs give each a day by the island's sun: it
  sleeps in its bed, eats and drinks at its table, and spends the day at the place the story gives it, some with an
  evening at the bar. It walks between them by door, stairs and road (`emberPaths.ts`), through no wall, stall, fence or
  water. Hope and Magic sleep in the barn, since nobody lives in the mansion, and Hope and Magic, and Poe and Rose, keep
  together. The troll keeps to its bridge, and sits down there to eat and sleep.
- **How they speak** (`emberIsle/emberVoices.ts`): by name, from the book. MindsGaming gave bobdub the text of *Ember's Brew*
  and said it could be used. The lines it gives Jill, Nate, the Traveler and The Boy are kept word for word in
  `voices/embersBrew.json`, each with its chapter. When one of them has a line that shares a word with what you said, it
  says that, once in a talk, with the book, chapter, author and link under it. Otherwise it answers as any villager does,
  from what people taught the network, and leans towards its own words: the more the book lets it say, the smoother and
  stronger that voice. The others lean on the words of the whole book, and a child on those of both parents. Left out are
  the songs, one long set of directions, and lines about killing, dying and burying. The learner never sees these lines.
  Switching the book off in Infinity's profile takes the voices away.
- **Their children:** the people of the story do not age or die, like the founders of the home village. From 3 January
  2027 a child is born every four days. Poe and Rose are the first parents. Later Nate, Cliff, Courage and Dew may have
  children too, but only with somebody born there, so nobody the story keeps apart becomes a couple. A child takes after
  both parents, sleeps on a mat in the cabin, plays, grows up in some days, helps in the fields, has children of its own,
  and lives 14 to 17 days. All of it follows from names and the shared clock: nothing is sent or stored, and none of it
  enters the home village's roster. A seat is taken only while somebody sits there.
- **The beasts** (`emberIsle/emberAnimals.ts`, drawn by `EmberAnimalLayer.tsx`): Jill's four cows, Dot's wolf with two of
  "his pack", and the frog and the toad with two more of each. They look and stay as in the books, and live like the land's
  hens. Cows graze inside their fence by day and lie down at night. The wolves prowl from dusk to morning, and the frog and
  the toad hop about their bridges by night and sit on their stone and stump by day. Each has a young one when it is old,
  which grows up beside it and takes its place: every 20 days for a cow, 14 for a wolf, 8 for a frog or toad. A knife
  catches a grown one for Food (`world/emberHunting.ts`): it is gone for everyone, one is born there after 10 minutes and
  is grown after 50. The catch travels as the hens' `hen-caught` event with the anchor `ember-animals`, so older devices
  pass it on. Cows and wolves are solid where they are now.
- **Honey bees:** three skeps by the trail from the farm to the bar. They hold a real colony, settled with a daughter of the
  village's queen, and give 3 Honey a day to a Bucket. Broken, they are mended and the bees are back after an hour. The
  people keep them, so the colony is never lost, as in the village. bobdub asked for this on 1 January 2027.
- **Seats** (`emberIsle/emberSeats.ts`, `EmberSeatPrompt.tsx`): beside a chair, stool or bed in a house that nobody of the
  story sits on, a Sit down button puts you on it (`takePlainSeat` in `lib/pub/seating.ts`). Stand up, or walk off.
  The same button serves one stool off the island: on Bob the Cat's land by the vent of the village volcano
  (`lib/brain/craterStool.ts`). It stands there for everybody, is not one of the land's own pieces, and so can't be moved or deleted.
- **What is only drawn:** fires and jars are furniture and cannot be used.
- **Farmer Bill's chickens** are an ordinary flock (`ember-farm`), added last in `land/chickens.ts` so no other flock's
  name or place depends on it.
- **Light:** the nights are long this far south, so twelve posts carry a lantern, a lamp hangs in each lived-in house, and
  the marks show faintly.

## The water

`emberIsle/emberWater.ts` cuts the lake and the rivers into the baked ground, as `pondCarve.ts` does the village pond.
The rivers bend and fall, so their beds are a 0.6 m grid worked out once from the plan's water lines (`EMBER_TRACES`:
`widthM`, `depthM`, `pools`). Walkers, the map and the drawing all read that one grid; the Earth's mesh is cut open where
it lies (`EMBER_CUT_GLSL`). You wade the rivers (about 1 m) and swim in the lake (2.4 m) and beside the ship (1.9 m).

- **Frog's river** comes out of the cave behind the troll, under the bridge, and runs to the shore. Above the cave it is
  underground, as bobdub asked. In *Embers Adventures* Dot follows this river bed under the bridge to the cave.
- **Cliff's ship** lies behind the bar next to the grave (`emberBoats.ts`, `emberBoatParts.ts`): blue and gold sails, a
  crow on the flag, cannons, gems in the wheel, a king's bed in the cabin, and a gangplank to walk aboard. She does not sail.
- **The driftwood ferry** lies on Frog's river, and **the plug** at the bottom of the lake.
- Bridges stand on the ground as it was before the water (`emberBankAt`), not on the river's bed.

## Reading a relic

A gleam floats over each relic. A click or tap on it, or the button that shows within 3 m, unrolls its poem on a scroll
(`components/brain/RelicScroll.tsx`) with its author, its book and a link to that poem on Wattpad.

- Which relic shows which poem, and where it is: `EMBER_RELICS` in `lib/brain/emberIsle/emberRelics.ts`.
- The poems are the author's words, verbatim (spelling included), in `relicPoems.ts`, loaded when a scroll first opens.
- **Songs**: add `'<poem title>': '<YouTube link>'` to `SONGS` in `emberRelics.ts`. No link, no button.
- **The barkeeper's sword** is hidden until its grave is dug (press and hold). This is kept on the member's own device
  (`relicStore.ts`) and never sent, so each visitor finds it buried.

## Ember's Throne

The throne is the dragons' roost itself, the white throne under the Magical Eye on the flat top of their mountain at
the South Pole
(`dragons.ts`, [polar-dragons.md](polar-dragons.md)). The mountain is 90 m high, as high as the volcano: bobdub asked for it
on 31 December 2026, because at its first 440 m it stood out as a spike from space. The planet is so small that anything
lower than about 380 m is under the horizon from the middle of the island, so the mountain can't be seen from there; its dragons come to the island instead, and fly round above the village every 11 minutes or so. The gateway and the tablet stand well
before it instead, about 590 m from the pole, because the dragons strike whoever comes near.

The island is worked out alike on every device; nothing is sent or stored. Wild bees settle on it
like anywhere else from 2 January 2027, 05:11 UTC (`EMBER_BEE_DAY` in `wildHives.ts`); until then only those of the two old islets have places there,
because their shared history began before the land did. The land may be claimed like any other.

Distances in the story are miles (60 from the mountain to town); the plan keeps the layout, not the scale.
