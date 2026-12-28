# Talking to villagers

Stand within 5 m of a villager and press and hold on its body until the ring fills (0.7 s). A small window opens with its name, what it is doing now, how well the two of you know each other, and what was said. Drag the window by its top to move it and by any corner to resize it; it stays on the screen and opens where you left it, for every villager on this device. It goes on with its day, so it may walk off: past 9 m it can't hear, and catching up lets the talk go on. A villager asleep or eating at home is spoken to inside its home, not through the wall. The Boundary Marker and a piece waiting to be placed keep their own press.

## What a villager has to go on

For each villager and account:

1. **Name**: the same villager on every device (`npcIdForName`).
2. **What it is doing**: read from the shared routine (`talk/activity.ts`), down to the station it works at, or that it is on its way there.
3. **Does it know the player?** 0 to 1. Rises with what the player says, sooner for a warm villager. Half forgotten after about 10 days apart, later for a caring one.
4. **Does the player know it?** 0 to 1. Rises when it has something to say, and a little (up to 0.25) by standing within 3 m. Half forgotten after about 20 days.
5. **What does the network know?** The answer comes from the shared voice (`EntityVoice`, `DualLearningFusion`), from lines this device learned from people.

3 and 4 are kept on this device for this account (`talk/acquaintance.ts`) and are not sent to anybody, not even the member's other devices.

## First words

| It knows the player | It says |
| --- | --- |
| under 0.3 | "Hello, I am Aria, I am just cutting wood." |
| 0.3 to 0.7 | "Still cutting wood—good to see you again." The "Still" is only there when it was doing the same last time. If the player hardly knows it, it adds its name. |
| 0.7 and up | Nothing: straight into conversation |

Coming back within ten minutes is the same talk: no second introduction, and greeting again gains nothing. About three exchanges reach the middle level.

## Answers

The villager's strongest trait, nudged by its work, picks the kind of answer. Among learned lines that already answer the prompt, it prefers those about its work and its interests. It never uses Infinity's own personality lines, and nothing it says is engraved into a coin. When nothing learned fits, it stays silent and the window says so.

## What Infinity learns

- A villager's line is tagged `npc` where it is made and stored apart (the newest 200). Nothing that feeds the learner reads it.
- The player's words teach Infinity as Brain chat does, only while the player is not shy, and after the answer.
- Saying a villager's line back teaches nothing, and words shared with its last line count for less. Nor does a post, a comment or a chat line that only repeats what a villager said on this device, whether it arrives live or is read from memory.
