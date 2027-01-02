# The Raven (community test)

The Raven is a ship about 40 m long, at home on her legs beside the village jetty in the public Brain.
She is part of the world: you see her from the beach, walk up her ramp with the same controls you walk
the village with, and look out of her windows at the village, the sea and the sky as they are at that
moment. There is no Board button, no second camera and no separate scene.

From the ramp, one doorway after another: engine room, bunks (seven), galley, bridge. The port half of the
engine room is the shower, and the galley's port side is a small gym. The crew stand about
in them. Walk up to someone and hold E (or press and hold the prompt) until the ring
fills to talk, the same way you raise a building. On the bridge, the **ship log** stand opens the
day's goal, a chat with each of the crew and the story so far. Walking away closes it.

## Finding her

The map (the compass button) always tells where The Raven is, whoever flew her off:

- **On the Earth or in its air** she is the 🐦‍⬛ on the map. Off the map, an arrow at its edge points to her. The line under the
  map says how far and which way, and whether she is in the air or at home by the jetty.
- **Anywhere else** that line says where: "landed on Cindra", "flying over the Moon", or "in space" and how far from the nearest world. The
  pub's door signed THE RAVEN leads aboard her from there.
- **From the Moon or a planet** the map there says the same, so you can tell that she has gone without you, and where to.

How it works: `trackRaven` in `src/lib/brain/ravenTracker.ts` reads what your device already knows of her flight. Nothing is sent for it.

## The ship log

- **The goal** is to complete all seven of the day's tasks between you and your crewmates. It is new every ship's day, at midnight, and each day another of
  the crew sets it. There is nothing to tick: a task counts when you do it at its place aboard. The morning check-in pays too,
  but needs a crewmate, so it is not part of the goal.
- **Bounties** shows the three newest open bounties, and all of them on a press. It is the same list as the [Bounty Board](token-holds.md#the-bounty-board) in the pub; a row opens the bounty's post, which leaves the Brain.
- **The crew** are listed under it: Captain Otto, Mike, Bob, Roger, Robert, Lord Edworthy, Dan, Storyella and Death. Choose
  one and write to them. Each says hello and tells you how things stand, and you can ask where you are, what is left
  to do today, how the story goes, what the ship is short of, who is aboard, the time, or anything you like. Their facts
  are read from the ship at that moment; their manner is written. They are characters, not a language model, so they
  understand simple questions and say so when they don't.
- **They learn from it.** If they don't understand you, what you ask next teaches them what those words meant. What you
  ask one of them most is what they lead with next time. They remember your name, what you say you like and what you ask
  them to remember, and tell each other. "What do you know about me?" shows it, and "forget everything" erases it.
- **The story** moves with the work: every task lights a star, and the first few bring Captain Otto's choice of heading.
  After that, each day with all seven tasks done turns up the next clue, and three clues end a chapter.
- Chatting here is not the day's "Talk to one of the crew": for that you walk up to them.
- Someone who writes that they want to harm themselves is answered out of character and shown where to find real help.

The everyday goals that were ticked by hand ("Get out of bed", "Start work"), their demo tokens and goals of your own are no
longer in the log. Stars and story earned with them are kept.

## The tavern door

On the bridge's starboard wall, ahead of you as you walk in, is a wooden door signed **TAVERN**. Hold E (or the
prompt) and you step into The Green Cat & Red Dragon, the real pub in the village. The same door stands on
the pub's east wall, signed **THE RAVEN**, and brings you back to the bridge. It is a teleporter:
it works both ways wherever she is, on Earth, in the air, in space or on the Moon, so anyone can leave a
journey or join it late. Neither costs anything: your ship's day is where you left it if the voyage is still
under way. She still has seven places, so an eighth person is told she is full. If two people try the last place
at once, whoever arrived later is safely returned to the pub, even in space. If nobody is left aboard she flies
herself home as usual, which ends the voyage.

Once your voyage follows Bob's paw prints, they run from the bunk under the star chart to the door, and on from
the door to the pub's counter, and the lamp over it turns green. Only you see your own prints.

## The pictures on her walls

Every room has framed DWMW art, 22 pictures in all, each with a small lamp and its name on a plate. The passage between the
bunk rooms is a gallery of the crew. The galley has Dan's Flower Song, the tavern and the ship leaving the vortex; Botty
hangs over the chest on the bridge, and Bob over the washbasin. They are the same for everyone, are fetched only when you
come within about 30 m of her, and dim with the lamps when her power is gone.

## The DWMW screen

On the forward wall of the starboard bunk room, across from the star chart, a screen plays Dude, Where's My Wallet?:
every episode, oldest first. The film plays on the screen itself, and you can walk about the bunk rooms while it runs.
**Maximize** shows it over the whole window; **Back to the ship** or Esc puts it back on the screen, still playing.
**Turn off** stops it, and so does leaving the bunk rooms.
Watching is just for you: it is not shared like the pub's screen
upstairs, nothing about it is saved, and it earns nothing.

## Flying her

Walk up to the front console and hold E (or press and hold the prompt) to take the controls. The keys and
joystick that walk you about now steer her:

- W and S for speed, A and D to turn, Space or the up button to lift off and climb, C or the down button
  to come down. The joystick and both buttons are on desktop and phone alike, at the lower right as at a
  boat's wheel; the keys are there if you prefer them.
- Over open, fairly flat, dry ground she lands, puts down her legs and ramp, and you can walk off. If she
  can't land there, she says why.
- She rises over hills, trees and houses by herself. Keep climbing past 240 m and she is in space.
- At the controls your view is outside the window, ahead of her beak and wider than on foot, with nothing of her in
  the way. High up it tips down a little, so the edge of the world stays in sight, until you look about yourself. The
  camera switch (V) shows the whole ship from behind instead. Drag to look about; when you steer, the view comes back to
  the bow, so she goes where you look. Letting go gives you back the view you had.
- **The map becomes a chart of space** (the compass button) out there. You are in the middle with her
  bow up, seen from above her decks: the Earth and the Moon to scale, how far above (▲) or below (▼) you they lie, and
  the way to each in words. What is off the chart sits on its edge, on the way to it, and so do the Sun and the star
  figures you have found. Zoom from 2 km across to the whole way round the Sun. Back in the air it is the Earth's map again.
- **Over another world it becomes a map of its ground**, from when she levels off to land and for as long as you are there. See
  "The map on the ground".
- Hold E or "Let go" to leave the controls. She hovers where she is.
- The screen shows her speed and height, and why she can't land. The keys are listed under Controls in the
  builder's Options tab.
- Everyone aboard goes with her and can walk about. One person flies at a time; if they leave or drop out,
  anyone aboard can take over.
- With nobody aboard she flies herself home: after 5 minutes in the air, in space or on another world, or 20 minutes on
  the Earth's ground. Someone outside on a rope counts as aboard, and she waits while anyone walks on the world she
  stands on. Her **anchor** keeps her out for longer (see "The anchor").
- Under way, the tavern door is the only way off. Reload the page, open Explore or lose your connection, and when you
  come back you are aboard again, where you stood, if she is still out: a crewmate stayed aboard, her anchor held, or you
  were gone less than 5 minutes. Standing on the Earth's ground she keeps your place for a day. You come
  back to the deck, not to the controls. If nobody else was aboard, no air, power or heat was used while you were away.

### The autopilot

At the controls, press **Autopilot** and choose a place: another world or, over the Earth, home or the nearest of each kind of
landmark. She takes off, flies there and lands by herself.

- **You can leave the controls.** Hold E or "Let go" and walk about, cook or sleep while she flies. The Crew card says where she is
  bound, and everyone aboard is told when she lands.
- **You have her back the moment you steer.** Any key, the joystick, or the up and down buttons end it, and so does the
  button. Whoever sits down at the controls finds it still on until they do the same.
- **The navigator can change her mind.** Choosing another place at the navigator's post sends her there instead, and so does the
  pilot's line in space.
- **She lands where a pilot could**: on the flattest dry ground nearest the place, up to about 460 m from it. If there is none she says so
  and hovers. "The Earth" and "Home" are beside her berth.
- **Her anchor holds her.** She waits while it is down, and flies on when it is raised.
- If whoever set it goes offline, she stops, and after about eight seconds the device of someone else aboard flies her on. Alone, she waits until
  you are back. With nobody aboard for 5 minutes she turns for home, as always.

How it works: `src/lib/raven/ship/autopilot.ts` holds the same controls a pilot does, so `flight.ts` still decides all she can
do. Where she is bound travels as `a` in her state. Someone on an older version sees her fly with nobody at the controls.

## To the Moon

Climb past 240 m and she lets go of level flight. W and S now add and take off speed, and she keeps what she
has when you let go; A and D turn her, and Space and C (or the two buttons) lift and lower her nose. The
Space that carried you up does nothing more until you let go of it, so she never loops by herself, and S brings her to a stop:
press it again to go astern. She is
faster the farther out she is, so the Moon, 105 km off, is about three minutes away. The pilot's line says how
far it is and which way: point her at it. Click or tap the line to choose another world. When a world stands
between, the line leads you round it instead.

- **The floor stays the floor**, whichever way she points. Walk about, cook, sleep and talk as before. The day
  aboard keeps the village's hours, and the tavern door on the bridge still leads home.
- **Outside on a rope.** In space, hold the button by the back door and out you go, tied to a ring beside the door by a
  16 m rope. Look anywhere, and the walking controls push you the way you look; you drift on until the rope brings you
  up. Hold the rope (E, the button on the screen, or the rope itself) and you haul yourself in; let go and you stay out.
  You are still aboard: she takes you along however she turns, you keep your place, and the crew see you and your rope.
  If she comes down out of space, you are brought in. You leave your post when you go out.
- **Coming down** to the Moon or the Earth she slows, and rights herself with the ground below. Then hold C
  over a flat place, as anywhere else.
- **On the Moon** you walk down the ramp onto its real ground. You weigh a sixth, so a jump goes high and slow.
  Craters are where you see them, the Sun throws your shadow, and the Earth hangs in the sky of the near side.
  You can claim land there with the Boundary Marker, as on the Earth ([land grid](land-grid.md)). There is no building
  there yet.
- **She waits** while anyone walks on the Moon. If she has gone without you, "Go back aboard" or "Back to the
  village" gets you off it.

## The anchor

Across the back door from the way out, on the end of the shower wall, is a button signed **ANCHOR**. Hold it in space, or
where she has landed, and the anchor goes down on its chain. Hold it again to raise it. Anyone aboard can do either.

- **It holds her for her crew.** Everyone aboard is made fast to it, and so is anyone who comes aboard later. While any one
  of them is online in SWARM, in the Brain or on another page, she stays where she is, empty or not.
- **It breaks** when none of them has been online for about 5 minutes, and she flies home. Without an anchor, 5 minutes
  empty is enough.
- **She can't be flown** while it is down. The pilot is told so, and she comes to a stop if she was moving.
- It does not drop in the air, where there is nothing to hold, or at home. Out on a rope the button is out of reach.
- Where she stands on the Earth's ground she waits 20 minutes instead of 5, with a broken anchor or none.

If she went home while you were away, you are told when you come back to the Brain.

How it works: `src/lib/raven/ship/anchor.ts`. The anchor is one record passed on in presence (`rg`), so she outlasts whoever
dropped it. Whether a crew member is online is judged by each device in the Brain: heard there in the last 75 seconds,
linked to it, or known by their beacon. Your own device notes that you are online from every page (`watchAnchor` in
`main.tsx`), for when you come back with nobody else there to tell. Back too late, it
looks for another of the crew online for up to 45 seconds before it takes her as gone home. Someone on a version from before the anchor does not
know of it, and their device may send her home sooner.

## The three planets

Far past the Moon three small planets go round the same Sun. Choose one on the pilot's line, or let the navigator
set the course from anywhere, and point her at it. More than 3 km from every world her deep-space drive
takes over: the farther she is from everything the faster she goes, up to 2,000 km a second, and she slows by herself
as she nears one, so each is about eight minutes out. From the Earth they are points of light.

| Planet | What it is | Pull (Earth 9.81) | Its day | From the Earth |
| --- | --- | --- | --- | --- |
| Cindra | iron and ash, cracks of glowing lava, burnt-out cones | 4.6 m/s² | 45 minutes | 41,500 to 90,500 km |
| Verdane | copper-green tablelands in steps | 3.3 m/s² | 24 minutes | 60,500 to 110,000 km |
| Nivara | a shell of ice with sunken cracks and low domes | 1.7 m/s² | 80 minutes | 82,000 to 131,500 km |

You land, walk down the ramp and go home from them as on the Moon. Each has its own weight, so you walk and jump
differently, and each turns: stay a while and the Sun sets. She waits while anyone walks there.

**Mind the lava on Cindra.** The glowing cracks kill at a touch, and you wake as a ghost in the village pub. Most can be
jumped. She will not land where her ramp would come down in one.

**Mind the cliffs on Verdane.** Run off a steep one and you fall, which costs up to a fifth of your Health; leap off and it costs a third. The gentler
slopes can be walked down.

**Mind the cold on Nivara.** It takes your Health for as long as you are off the ship: a quarter of an hour from full to
nothing. Aboard, or on her ramp, you are out of it. Who dies of either wakes as a ghost in the village pub too.

**Space goes on past them.** You may fly anywhere, with nothing to land on, out to 160,000 km from the Earth. The space map
always shows the way back to the Earth and the Moon.

How it works: `src/lib/brain/planets.ts` holds only each planet's size, density, distance from the Sun, day and tilt.
Gravity moves them (`gravitySky.ts`). Their mass and pull are worked out from those, with the constant of gravity that gives this Earth its 9.81 m/s²
(the same sum gives the Moon's pull to within 2%). The pull weakens with height, and the spin takes a little off it at
the equator. The ground is one mesh for drawing and walking (`globe.ts`, shared with the Moon). A frame that turns with
the planet carries the ship and everyone on it. Between worlds she is reckoned from the Earth against the stars
(`ship/worlds.ts`), since she keeps the Earth's own way round the Sun. The scene goes along with a traveller far out
(`followTraveller` in `earth.ts`), so numbers stay fine there, and worlds past the camera's reach are points of light (`FarWorlds.tsx`). Nothing more is sent for this but `k` in her state and `rw`, where you walk on a planet. Someone on an older
version does not see her past the Moon.

### The map on the ground

On the Moon and the three planets the map shows the ground round you, north up, so you can find a place to settle:

- **Hills and hollows** in the colours of that world, higher ground lighter, slopes shaded.
- **Lava** on Cindra, bright orange, as far out as 500 m across.
- **Land.** Yours is green, other people's orange, roads grey. Zoomed in to 80 m across you see the squares land is claimed in,
  and under the map it says whether the one you stand on is open.
- **What is built**: 🏡 houses, 🍺 bars and a dark square for each single piece. Violet dots are other people.
- **The way back.** The Raven (🐦‍⬛) and your nearest land (🚩) are pinned to the edge when they are off the map, and the
  way to her is told in words. When she is not on that world, they say where she is instead.

It zooms from 80 m to 2.2 km across. The compass goes by that world's own north there. What is claimed and built is described
in [land grid](land-grid.md) and [player buildings](player-buildings.md), and how the ground is reshaped in [terraforming](terraforming.md): the map shows it as it is now.

How it works: `src/lib/brain/groundMap.ts` reads the ground, land and buildings, `src/components/brain/groundMapDraw.ts` draws
them, and `mapWorld` in `ship/spaceChart.ts` says which map serves. Nothing is sent or stored.

A planet moves metres between a step of the physics and the frame after it, so the physics takes whoever walks on one along
at the top of each frame (`carryAlong` in `uqrcPhysics.ts`), and `placedAt(id)` says at which pose a body's place is true.
Read a place on another world with that pose. Read with any other, the map shakes and land can't be claimed, because the
block under you seems to change (fixed 1 January 2027).

## A crew of seven

She has seven places. The first seven aboard have them; an eighth is set down at the foot of the ramp and told she
is full. One of the seven flies, and each of the others can take a post: stand by it and hold. One person to a
post, and walking away leaves it.

| Post | Where | What it does |
| --- | --- | --- |
| Co-pilot | port console by the front window, bridge | she turns half as fast again |
| Navigator | port console, bridge | picks a place to go; the pilot sees its distance and direction |
| Lookout | starboard console, bridge | tells the pilot whether the ground below is fit to land on |
| Cook | galley counter | second helpings for everyone who eats |
| Life support | panel in the engine room | everyone aboard slowly mends Health |
| Engineer | panel in the engine room | she speeds up and climbs half as fast again |

The Crew card at the top left lists who is aboard, who has each post and who is asleep. If the pilot lets go,
drops out or leaves the page for ten seconds, she holds steady and anyone aboard can take over; everyone is
told. Someone who drops out while she is under way is put back aboard when they return, for as long as that voyage
lasts, up to a day, if there is still room. With nobody left aboard it lasts 5 minutes, unless her anchor is down. Walking off while she stands gives your place up, and so does the
button below.

The ship's news is told in the Brain's chat, never in a pop-up: who comes aboard or leaves, who has the controls, the autopilot,
the anchor, a crewmate turned ghost, tasks, Credits and the new day. What can flicker with a shaky connection is told only once
it has lasted 5 seconds. A pop-up is kept for what you must act on at once (air, power or heat running out, nowhere to land
while you fly her) and for an answer to what you just did (the ship is full, a door is shut, you are back in the village). Each device writes those lines for its own player; they are not sent.

**The button by the back door** takes you home to the village circle while she stands on the ground. Hold it. Its
sign says VILLAGE there and SPACEWALK from the moment she lifts off. In the air it stays shut and the tavern door is
the way off. Out in
space it lets you out on a rope instead (see "Outside on a rope"); from there the way home is the tavern door.

**Bob the Green Cat** chooses a place each dawn, never the same two days running. Stand by her and hold "shoo her off" (Q) and she trots to another of her six
places, away from you: the pilot's or lookout's console, the gym mat, Lord Edworthy's desk, the washbasin or beside the
warm reactor. She stays there until someone shoos her again or the next dawn, and everyone aboard sees her in the same spot.

## A day aboard

Taking the controls begins the voyage, and a day's tasks for everyone aboard. The hours are the world's own,
read from the sun over the village on the shared clock, wherever she flies. A game day is about 3 hours 26
minutes. The ship's day turns over at the village's midnight, with the clock on the bridge, and the card at the top left
shows the time and ticks the tasks off. The list is the crew's: a task any of you does is ticked for everyone aboard, and
says so when it was a crewmate. You can still do it yourself, and it pays only whoever does it. Exercise needs a breakfast
of your own. A day finished between you moves each player's story on once, whoever did the last task. Between midnight and 6:00 the new day's morning tasks are still to come.

| Task | When | Where |
| --- | --- | --- |
| Eat breakfast | 6:00 to 12:00 | galley counter |
| Drink water | any time | galley tap |
| Take a shower | 6:00 to 12:00 | engine room, port side |
| Exercise | after breakfast, before 18:00 | gym |
| Look after the engines | any time | engine room valves |
| Talk to one of the crew | 6:00 to 18:00 | anywhere aboard |
| Sleep for an hour | any time | bunks |

**Sleep** passes on the shared clock and cannot be hurried: one game hour is about 8½ real minutes. Broken
sleep adds up within one day, and an hour begun before midnight and not finished counts on into the new day. That hour does the day's task, but nothing wakes you: sleep as long as you like, and
walk or press "Get up" when you want to. It counts only while Swarm Space is open in a tab, in the background or not.
It slowly mends Health, about 100 of 1000 an hour. By day, hunger and an empty ship take Health faster than sleep
gives it back, so someone who sleeps on past dawn without eating, or while the crew's tasks go undone, gets worse. One person
to a bunk.

**Food.** The ship has two breakfasts for you, one a day. After that you eat from the **stew pot** on the
stove, or cooked food from your own bag. Anyone aboard can put food from their bag in the pot, at any time,
and anyone can eat from it: a fish or a chicken makes one bowl, a shark two, and fruit, honey and eggs go in by
the handful. What is in the pot is the same for everyone, and is thrown out a day after anyone last touched it.
A ghost is fed at any hour. Hunger works as it does ashore.

## Staying alive

She sets off full of **air, power and heat**. Each runs down over 36 hours of daylight, the same for everyone aboard,
and **holds still all night**, from 18:00 to 6:00. Three of the day's tasks fill it again:

| Supply | Filled by | Brought back slowly, at any hour, by |
| --- | --- | --- |
| Air | a shower | the life support post, or at once by landing on Earth |
| Power | looking after the engines | the engineer's post |
| Heat | exercise | the life support post, or at once by landing on Earth |

A post fills an empty one in about ten minutes. One person who does each task once a day, in its hours, never runs
out. The gauges are on the bridge, across the galley door from the clock, and on the day card. At a quarter left the
ship warns everyone aboard. When one is gone, everyone aboard loses Health: 1000 points in about 42 minutes, faster
when two or three are gone. Without power the lamps also burn low. At night an empty
one costs nobody anything, and someone asleep does not grow hungry either, so nothing gives a sleeper a reason to get
up before morning. Nothing is lost while she stands on the Earth with
her ramp down, and you lose none while you are ashore, offline or have the page out of view, unless you are asleep in a bunk. The ship
herself goes on using air while anyone is aboard.

**Ghosts.** If your Health reaches zero aboard, you stay with the ship as a ghost. You can walk about, fly her, take
a post and share food, but not do the day's tasks. Eating brings you back: a breakfast from the ship if you have one
left, a bowl from the pot, or your own food, so a crewmate can save you by sharing theirs. The Crew card says who is a
ghost. A ghost who has not eaten by the end of the next day goes back to the village, with all their stars, Credits
and belongings. A dawn you were not aboard for, or had the page out of view for, does not count.

## Credits

Each of the seven tasks pays 10 Credits, and so does the **morning check-in** at the bridge clock (6:00 to 12:00): 80
for a whole day. While you sleep you see the day's total, and it goes when you wake.

A task pays only when it is done at its place, in its hours, **while you are connected to another person and a
crewmate is aboard**, and once a day however many voyages you make. Alone or offline you earn nothing, and nothing is
paid later for it. A guest has no account to pay into, so earns nothing.

These are real Credits. They go into your balance like a post reward, show in Wallet history as "The Raven: ..." and
are noted on the ledger. The practice Credits that came before had no value and were not carried over.

**What to know about the numbers.** A day here is a game day, and there are seven to a real one, so somebody aboard in
company round the clock could earn 560, or 630 with the calendar. There is no server: each device works out its own
pay, so two people who agree to cheat, or one person with two devices, cannot be stopped.

The clock on the bridge, beside the door to the galley, shows the world's time and date, the same as the one
in the bar (`docs/features/world-clock.md`).

## The crew's calendar

On the galley side of the wall the clock hangs on, a calendar shows this month's 28 days and all 13 months of the
year. Every month has its own picture, large over its days and small beside its name. Once a day, one person aboard can **check the day off**: stand at it and hold. The date turns at the village's
midnight, as the ship's day does. The first to do it has it for the whole crew, and with a crewmate aboard it pays them 10
Credits, beside the day's tasks. A day nobody checked stays blank, and a new year starts a clean page.

The ticks pass between people who are aboard together and are kept on each device, so two crews who have never met may
have different ticks. If two people check at the same moment the earlier one counts. The reward comes about six
seconds later, once that is settled.

## Book.Fate
Dan (the fictional crewmember known as SatoriD, not the real person's account) holds a little illustrated album.
Approach Dan and choose **Book.Fate** as a separate action from talking, or press **Open Book.Fate** in his chat in the
ship log. Turn the pages with the arrows or the slider, or add JPEG, PNG or WebP screenshots, several at once if you like.
They come up one by one for a caption: Keep photo, Skip photo, or Keep all. Each is dated by the world's calendar on the
day you keep it. Images are resized and redrawn before saving. The book holds 365 photos of your own.
The inscription and any starter pages are supplied with the app. Each member's added photos are encrypted in their
own browser's Raven saves, not in the crew's presence, not in Infinity's learning, and not synced to another device.
Guests keep them only for the visit. Download an individual photo to share it yourself. The album does not post or
send anything on your behalf, and adds no rewards. Removing a photo needs a second confirmation. Resetting the
voyage does not erase your album.

## Good to know

- **Where:** the public village (`/brain`) only, not project hubs or live-chat rooms.
- **Shared:** the ship and where everyone stands aboard are the same for all players. Your chats, the
  day aboard, the stars on the bunk room's chart, the console lamps and Botty's chest are your own and only you see them.
- **Private:** your story and your chats with the crew are encrypted in this browser's own storage, one save per account.
  They are not posted, synced to peers or learned by Infinity, and they do not follow an account to
  another device. The device key is not tied to the account password, so someone with access to the
  same browser profile could reach them.
- **The crew learn from your game.** What you gather, cook, build, sail and find in the world feeds a
  learning network of their own (`src/lib/raven/ship/crewMind.ts`): the same engine as Infinity's, as a
  separate instance. They bring up what you did, learn what you usually do next, and each learns which
  subjects you ask for more about or walk away from. The network picks the subject; the words are written
  (`crewMindLines.ts`). It is saved in this browser per account, unencrypted, and is never sent to peers.
  Each subject also leaves a small trace in this device's UQRC field, as every learning event does.
  Of the ship log's chats it is told only which of these subjects you brought up; the words stay in the encrypted
  record (`crewChatLog.ts`). A Shy Node teaches the crew nothing, and resetting the voyage makes
  them forget. Two players' crews therefore know different things.
- **Stars are only stars.** They never touch Credits, SWARM or the ledger. Only the ship's daily tasks pay (see "Credits").
- **The call carries on.** Going aboard is only walking; the voice room never changes.
- **YouTube** loads only when someone presses play on the DWMW screen.

## How the ship is built

- `src/lib/raven/ship/shipLayout.ts`: the deck, ramp, walls and fittings in the ship's own frame. Both the
  drawing and the physics read it, so move a wall there and nowhere else.
- `src/lib/raven/ship/berth.ts`: where she stands at home, worked out from shared terrain, how she would stand
  anywhere else, and the conversion between her frame and the Earth's.
- `src/lib/raven/ship/flight.ts`: the flight. One Raven for everyone. The pilot's device moves her and sends her
  state in presence (`rv`, beside the boats'), with where each person stands aboard (`rd`); the others work out
  where she is on the shared clock. The latest `e` (epoch) wins. Everyone who knows where she is passes it on,
  so she outlives her pilot. It runs after each physics tick and moves everyone aboard as one rigid piece.
- News of a crewmate arrives between two physics ticks, when the frame has already moved on. `hear` puts them down at the
  Earth's pose of the last tick (`placing`), because the next tick reads their place at that pose. With the newer pose they
  fell out of the ship in space, so nobody saw them and no task paid (fixed 2 January 2027).
- She is drawn part way between two physics ticks, exactly as bodies are (`renderBlend` in `uqrcPhysics.ts`).
  Draw anything aboard inside her group or it will shake at speed.
- `src/lib/raven/ship/crew.ts`: who has the seven places, the posts and the bunks, settled the same way on every
  device from what each person sends in `rd` (when they came aboard, what they hold and since when).
- `src/lib/raven/ship/crewTasks.ts`: the tasks the crew have done today on this voyage, passed on in presence (`rt`) by
  everyone aboard. Older versions neither send nor show them.
- `src/lib/raven/ship/crewNews.ts`: when a change aboard has lasted long enough to be told in the chat.
- `src/lib/raven/ship/crewCalendar.ts`: the year's checked days and who has today's, passed on in presence (`rn`).
- `src/components/brain/raven/ship/monthArt.ts`: the 13 month pictures, drawn from shapes, on `CalendarBoard.tsx`.
  Days are only ever added, and the earliest check-off wins.
- `src/lib/raven/ship/gallery.ts`: which picture hangs where; `Gallery.tsx` draws them and `shipParts.ts` their frames. Add a
  line to hang another: its test fails if it has no wall behind it, or covers a doorway or something already up.
- `src/lib/raven/ship/stewPot.ts`: the pot. Bowls put in and eaten, counted per device under a random id and
  passed on as `rk`. The counts only go up and the higher wins, so the order news arrives in does not matter.
- `src/lib/raven/ship/anchor.ts`: the anchor, who it is made fast to, and when it breaks.
- `src/lib/raven/ship/supplies.ts`: air, power and heat. Only the moment each was last full is kept and passed on
  (`ra`); the latest wins, so the gauges agree on every device. `useSurvival.ts` is what they do to you.
- `src/lib/raven/ship/spaceChart.ts`: what the map shows off the Earth; drawn by `src/components/brain/spaceMapDraw.ts` in `MiniMapHUD.tsx`.
- `src/lib/raven/ship/purse.ts`: what a day pays and when. It pays only through `awardTaskCredits` in `src/lib/credits.ts`.
- `src/lib/raven/ship/shipDay.ts`: the hours (`shipClock`), the tasks and the food, one save per account on this device.
- `src/lib/raven/ship/shipStory.ts`: the day's goal, and how a task done moves the voyage's story, through the voyage's own rules.
- `src/lib/raven/ship/crewChat.ts`: what a message is about, what each of the crew answers and what they learn. The facts come
  from `shipNews.ts`; the record is `crewChatLog.ts`, encrypted by `save.ts` beside the voyage.
- `src/lib/brain/footing.ts`: standing on something other than the Earth. A footing has its own frame, its own
  up and its own gravity, and the physics steps a body inside it. The Moon is one, always; the ship is one while
  she carries her own gravity (`ShipPose.origin` is set). The camera, the avatars and the shadows ask it which
  way is up. Add a new place to stand here, not in the physics.
- `src/lib/brain/moon.ts`: the Moon's shape, craters and ground. `globe.ts` and `globeGeometry.ts` draw the very triangles
  that `moonGroundAt` stands you on.
- `src/lib/raven/ship/worlds.ts`: what the flight knows of a world it can land on. Space begins at its `level`.
- `src/lib/raven/ship/tavernDoor.ts`: the door between the bridge and the pub. Going through moves only your own
  body; `TavernDoorAshore.tsx` draws the pub's side and `PubGameLayer` prompts for it like the rest of the pub.
- `src/lib/raven/ship/shipDeck.ts`: registers her with `sea/deckSupport.ts`, the same surfaces as the jetty,
  the boats and the pub's upstairs, so the floor, other people's feet and the camera agree.
- `src/components/brain/raven/ship/`: the drawing, baked into a few meshes. Windows are real gaps in the
  hull. Lamplight is part of her material; do not add point lights, which every surface in the world pays for.
- Wild trees and boulders keep clear of her berth (`isUnderRaven` in `nature/wildLand.ts`).

Not yet: the tavern chapter's story (the floorboard and its clues) is still told in the ship log, not in the pub itself.

## Switching it off

- One browser: open `/brain?raven=off` (`?raven=on` brings it back).
- Everyone: build with `VITE_RAVEN=off`. Saves are kept either way.

## Where the code comes from

The voyage's rules, story and characters came from [`bobdub/the-raven`](https://github.com/bobdub/the-raven), which is now a separate self-care app. Nothing more comes across without bobdub's answer (see the checkpoint in `AGENTS.md`).
The ship log is Swarm Space's own (`ShipLogPanel.tsx`): the imported `RavenPanel.tsx` and its hand-ticked goals are still
copied, for the sync to work, but no longer shown.
The last imported source commit and exact shared paths are in `scripts/raven-sync.manifest.json`.
Use [Raven sync proposals](raven-sync.md) for updates, not a whole-directory copy. The Swarm-owned
ship directories, `RavenLayer.tsx`, the feature flag and the local licence must remain as they are;
the sync preserves the `SaveError` compatibility patch. The standalone offline helper, cabin, bridge,
galley, tavern and dock views remain excluded because the real ship replaces them.

Passing a light or offering company to real crewmates is not offered here yet. The standalone adapters
are simulations, and the native Swarm host does not pass CompanyControls or fictional crewmates into the log.
The imported Voyage 3 logic, UI and simulation tests are available for a later native mesh adapter, not active
in-world player interaction.

The Raven's art, text and code are [CC BY 4.0](../../public/raven/LICENSE.txt):
The Raven · Dude, Where's My Wallet? (DWMW), by bobdub and the DWMW crew.
