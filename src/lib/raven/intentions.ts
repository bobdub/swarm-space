/**
 * The Raven · “What would you like?” (Voyage 2's choice-driven map).
 *
 * The player says what they want, not how they are. Each answer opens two
 * ways, one quiet and one livelier, and neither is the better one. A way is a
 * short visit from the crew, and sometimes offers a job to add or a page to
 * open. The answer is never saved, counted or read by anything else; only a
 * page the player chooses to keep, or a job they add, stays.
 */
import type { Line } from "./crew"
import type { GoalId } from "./voyage"

export interface Way {
  label: string
  kind: "quiet" | "lively"
  lines: readonly Line[]
  /** A trail job it can add to the list. */
  quest?: GoalId
  /** Opens the Care page, for breathing or writing. */
  care?: string
}

export interface Intention {
  id: "company" | "rest" | "start" | "care" | "make" | "sort"
  label: string
  ways: readonly [Way, Way]
}

const line = (speaker: string, text: string): Line => ({ speaker, text })

export const INTENTIONS: readonly Intention[] = [
  {
    id: "company",
    label: "Some company",
    ways: [
      {
        label: "Just sit with me",
        kind: "quiet",
        lines: [line("Mike", "(sits down at the other end of the bunk)"), line("Mike", "We don’t have to talk. I’m good at this one."), line("Bob", "(gets in between, and takes most of the room)")],
      },
      {
        label: "Let’s do something together",
        kind: "lively",
        lines: [line("Dan", "Give me one word from your day. I’ll give you one from mine, and we’ll see what they make."), line("Dan", "Mine is “lantern”. Write yours down if you like, or keep it in your pocket.")],
        care: "Write something with Dan",
      },
    ],
  },
  {
    id: "rest",
    label: "A rest",
    ways: [
      { label: "Slow right down", kind: "quiet", lines: [line("Bob", "I was about to do nothing. Do you want to do it with me?")], care: "Breathe with Bob" },
      { label: "Get ready to stop for the day", kind: "lively", lines: [line("Roger", "I can hold the ship. It has been held by less."), line("Mike", "Bed’s that way, dude. No rush. It’s not going anywhere.")], quest: "q-trail-rest" },
    ],
  },
  {
    id: "start",
    label: "Help getting going",
    ways: [
      { label: "The gentlest way in", kind: "quiet", lines: [line("Mike", "Don’t start the thing. Start near the thing. Then, like, lean.")], quest: "q-trail-move" },
      { label: "Ten minutes on something", kind: "lively", lines: [line("Captain Otto", "Ten minutes. Then you may turn the ship around."), line("Lord Edworthy", "I shall fetch the sundial.")], quest: "q-trail-work" },
    ],
  },
  {
    id: "care",
    label: "To feel looked after",
    ways: [
      { label: "Something warm and easy", kind: "quiet", lines: [line("Robert", "Sit. I’ve put a blanket near the stove. Not on it. I checked this time."), line("Bob", "You can have the blanket when I’ve finished with it. I’ve finished with this corner.")] },
      { label: "A nice wash", kind: "lively", lines: [line("Bob", "Warm water is the only good water. Shall I show you where it lives?")], quest: "q-trail-wash" },
    ],
  },
  {
    id: "make",
    label: "To make something",
    ways: [
      { label: "Only a few words", kind: "quiet", lines: [line("Storyella", "oooooooooo"), line("Roger", "Translation: begin in the middle. The beginning will turn up when it hears you’ve started.")], care: "Open a page" },
      { label: "Something with my hands", kind: "lively", lines: [line("Dan", "Good. Hands know things. Let them go first.")], quest: "q-trail-make" },
    ],
  },
  {
    id: "sort",
    label: "To get something sorted",
    ways: [
      { label: "One small patch", kind: "quiet", lines: [line("Robert", "Pick a patch no bigger than a cat."), line("Bob", "(lies down, to show how big that is)")], quest: "q-trail-home" },
      { label: "The thing I’ve been avoiding", kind: "lively", lines: [line("Lord Edworthy", "Ah. We are old enemies, that thing and I. You go in front.")], quest: "q-trail-money" },
    ],
  },
]
