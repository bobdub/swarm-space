# Talking to villagers

Stand within 5 m of a villager and press and hold on its body until the ring fills (0.7 s). A small window opens with its name, what it is doing now, how well the two of you know each other, and what was said. Drag the window by its top to move it and by any corner to resize it; it stays on the screen and opens where you left it, for every villager on this device. It goes on with its day, so it may walk off: past 9 m it can't hear, and catching up lets the talk go on. A villager asleep or eating at home is spoken to inside its home, not through the wall. The Boundary Marker and a piece waiting to be placed keep their own press. The people of [Ember's Brew](embers-brew-island.md) are talked to the same way.

## What a villager has to go on

For each villager and account:

1. **Name**: the same villager on every device (`npcIdForName`), called by its friendlier name if it was born here (below).
2. **What it is doing**: read from the shared routine (`talk/activity.ts`), down to the station it works at, or that it is on its way there.
3. **Does it know the player?** 0 to 1. Rises with what the player says, sooner for a warm villager. Half forgotten after about 10 days apart, later for a caring one.
4. **Does the player know it?** 0 to 1. Rises when it has something to say, and a little (up to 0.25) by standing within 3 m. Half forgotten after about 20 days.
5. **What does the network know?** The answer comes from the shared voice (`EntityVoice`, `DualLearningFusion`), from lines this device learned from people.

3 and 4 are kept on this device for this account (`talk/acquaintance.ts`) and are not sent to anybody, not even the member's other devices.

## What it is called

The eight founders have names of their own. A villager born here has a birth name such as `AC-aphc`, which its id, looks, home and routine come from, so that never changes. Beside it, it gets a word the network has learned (`villagerNaming.ts`), such as "Rowan" or "Horizon". There is no list of names.

- **Which words**: people's names first, as mentioned in what was learned ("a letter from Rowan"), and only the first name. Then the things talked about and what they are like, those that sound like a name before the rest ("Rusty" before "Lantern" in "the rusty lantern"). All come from the sentences the language learner keeps. Very plain ones, such as "thing", are passed over. Addresses, handles and unkind words are left out. 3 to 9 letters.
- **Which villager gets which**: a word from sentences its character is drawn to, or one heard more often, is likelier. Words people used come before those in the lines Infinity starts out with. No two get the same word.
- **The same for everybody**: each device has learned different words, so connected players are asked first, on the channel `npc:names`. Between two names given apart the earliest wins, and when two villagers were given the same one the earlier keeps it and the other gets a new word. So a name picked offline can change once when others are met. Names are kept for life, and somebody else's death never changes one.
- With nothing fitting learned yet it goes by its birth name, and a name is looked for again every half minute.

## First words

| It knows the player | It says |
| --- | --- |
| under 0.3 | "Hello, I am Aria, I am just cutting wood." |
| 0.3 to 0.7 | "Still cutting wood—good to see you again." The "Still" is only there when it was doing the same last time. If the player hardly knows it, it adds its name. |
| 0.7 and up | Nothing: straight into conversation |

Coming back within ten minutes is the same talk: no second introduction, and greeting again gains nothing. About three exchanges reach the middle level.

## Answers

The villager's strongest trait, nudged by its work, picks the kind of answer. Among learned lines that already answer the prompt, it prefers those about its work and its interests. It never uses Infinity's own personality lines, and nothing it says is engraved into a coin. When nothing learned fits, it stays silent and the window says so. The people of Ember's Brew have voices of their own from the book ([embers-brew-island.md](embers-brew-island.md)).

## What Infinity learns

- A villager's line is tagged `npc` where it is made and stored apart (the newest 200). Nothing that feeds the learner reads it.
- The player's words teach Infinity as Brain chat does, only while the player is not shy, and after the answer.
- Saying a villager's line back teaches nothing, and words shared with its last line count for less. Nor does a post, a comment or a chat line that only repeats what a villager said on this device, whether it arrives live or is read from memory.
