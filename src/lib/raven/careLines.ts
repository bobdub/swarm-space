/**
 * The Raven · words for care.ts: Bob, the mood check-in, breathing, questions
 * to write about, Bob's adventures, what friends tell you, and Ember.
 *
 * Same writing rules as crew.ts. Bob is she, asks the obvious question and
 * never gives advice she couldn't follow herself. Nobody diagnoses, cheers a
 * low mood away or says "great job".
 */
import type { Line } from "./crew"
import type { Mood } from "./care"
import type { CrewId } from "./talk"

const bob = (text: string): Line => ({ speaker: "Bob", text })
const line = (speaker: string, text: string): Line => ({ speaker, text })

// ── Bob's welcome ──────────────────────────────────────────────────────

export const WELCOME = {
  hello: [
    bob("(gets up off her towel and comes over to look at you)"),
    bob("Hello. I’m Bob. I live here. Do you live here now?"),
    bob("This is your cabin. That’s your bunk. The towel’s mine."),
    bob("You don’t have to do anything yet. I haven’t."),
  ],
  settle: [bob("Shall we just sit for a minute first? I’m very good at sitting."), bob("I breathe in. Then I breathe out. That’s the whole trick.")],
  mood: [bob("What’s the weather like in you?"), bob("There isn’t a right one. I’m a cat. I like all the windows.")],
  crew: [bob("These are the others. They’re nice. One of them is a bit on fire."), bob("You can talk to them whenever you like. Or just wave.")],
  round: [
    bob("That’s everything, I think. There’s a list, but it can’t chase you. It hasn’t got legs."),
    bob("If you go away for a while, I’ll be here. I’ll probably be asleep."),
  ],
} satisfies Record<string, Line[]>

// ── Mood ───────────────────────────────────────────────────────────────

export const MOODS: ReadonlyArray<{ mood: Mood; icon: string; label: string }> = [
  { mood: 1, icon: "⛈️", label: "Stormy" },
  { mood: 2, icon: "🌧️", label: "Rainy" },
  { mood: 3, icon: "☁️", label: "Cloudy" },
  { mood: 4, icon: "🌤️", label: "Fair" },
  { mood: 5, icon: "☀️", label: "Sunny" },
]

const MOOD_LINES: Record<Mood, string[]> = {
  1: ["That’s a lot of weather. Can I sit next to you while it does that?", "Storms are loud. You don’t have to do anything about it. I’ll stay on this side of you."],
  2: ["Is it the kind you go out in, or the kind you watch from the window?", "I don’t like getting wet either. We could stay in."],
  3: ["Clouds are just the sky having a blanket. Do you want one too?", "Not sunny, not raining. That’s most days. I’ve counted."],
  4: ["Is there a warm bit? I’ll come and lie in it.", "Fair is good. Fair is when I do the windowsill."],
  5: ["Can I have the end of it? Just the bit by your feet.", "It’s bright in here. Was that you?"],
}

/** What Bob says to the n-th check-in. */
export const moodLine = (mood: Mood, n: number): Line => bob(MOOD_LINES[mood][n % MOOD_LINES[mood].length])

/** Shown with the two lowest moods. Points at real people and never guesses at a reason. */
export const LOW_MOOD_HELP = "Bob is good company, but she’s a made-up cat. If this feels like too much to carry, open “Talk to a real person” on this page."

// ── Breathing ──────────────────────────────────────────────────────────

export type BreathPhase = "in" | "hold" | "out"

export interface BreathExercise {
  id: string
  name: string
  about: string
  phases: ReadonlyArray<{ phase: BreathPhase; seconds: number }>
}

/** The even count of five follows the NHS's breathing exercise for stress. */
export const BREATHS: readonly BreathExercise[] = [
  { id: "tide", name: "The tide", about: "In for 5, out for 5. A gentle place to start.", phases: [{ phase: "in", seconds: 5 }, { phase: "out", seconds: 5 }] },
  { id: "long", name: "The long way out", about: "In for 4, out for 6. For winding down.", phases: [{ phase: "in", seconds: 4 }, { phase: "out", seconds: 6 }] },
  {
    id: "box",
    name: "Four walls",
    about: "In, hold, out, hold, 4 each. Skip this one if holding your breath isn’t comfortable.",
    phases: [{ phase: "in", seconds: 4 }, { phase: "hold", seconds: 4 }, { phase: "out", seconds: 4 }, { phase: "hold", seconds: 4 }],
  },
]

export const BREATH_WORDS: Record<BreathPhase, string> = { in: "Breathe in", hold: "Hold", out: "Breathe out" }

export const BREATH_ADVICE = "Breathe gently and don’t force it. If you feel dizzy or uncomfortable, stop and breathe normally. If you have a breathing or heart condition, ask a doctor first."

export const BREATH_DONE: readonly Line[] = [
  bob("I did it too. I’ve been doing it all day, actually."),
  bob("(has fallen asleep, breathing in for five and out for five)"),
  bob("That was nice. Did you notice it’s free?"),
]

/** Where a breathing exercise is, `elapsed` whole seconds in. */
export function breathAt(x: BreathExercise, elapsed: number): { phase: BreathPhase; index: number; left: number; seconds: number } {
  const round = x.phases.reduce((n, p) => n + p.seconds, 0)
  let t = elapsed % round
  for (let index = 0; index < x.phases.length; index++) {
    const { phase, seconds } = x.phases[index]
    if (t < seconds) return { phase, index, left: seconds - t, seconds }
    t -= seconds
  }
  return { ...x.phases[0], index: 0, left: x.phases[0].seconds }
}

// ── Questions to write about ───────────────────────────────────────────

export const PROMPTS: readonly Line[] = [
  bob("What was the warmest place you were in today?"),
  line("Mike", "What’s one thing you can put down till tomorrow, dude?"),
  line("Dan", "Name two things you saw. What do they make when you put them together?"),
  line("Captain Otto", "What small distance did you travel today? Log it properly."),
  line("Robert", "If one job could shrink to the size of a teaspoon, which would you pick?"),
  line("Lord Edworthy", "To whom would you write a letter, if you never had to send it? You may begin here."),
  line("Roger", "Please record one thing that worked. It need not be impressive."),
  line("Death", "Who or what are you glad to have known? Take your time. I have the kettle on."),
  bob("What do you wish somebody had asked you today?"),
  line("Mike", "What felt heavy today? You don’t have to fix it. Just point at it."),
]

// ── Bob's adventures ───────────────────────────────────────────────────

export interface Adventure {
  title: string
  lines: readonly Line[]
}

export const ADVENTURES: readonly Adventure[] = [
  {
    title: "The corridor",
    lines: [bob("I went to the end of the corridor. There’s another corridor."), line("Roger", "That is the same corridor. She turned round."), bob("It looked different from that side.")],
  },
  {
    title: "Something warm",
    lines: [
      bob("I found a warm rock behind the engines. I sat on it for a bit. Then it moved."),
      line("Roger", "It is not a rock. It is an egg."),
      bob("I brought it home. Is that all right? I think it likes it when you look after yourself. It goes a bit orange."),
    ],
  },
  {
    title: "The moon that hummed",
    lines: [bob("There’s a small moon that hums. I hummed back."), line("Dan", "What did it say?"), bob("Mostly hmm.")],
  },
  {
    title: "Lost property",
    lines: [bob("I went to the lost property. It was full of left gloves."), line("Mike", "Any wallets?"), bob("One. It was asleep. I didn’t like to wake it.")],
  },
  {
    title: "The queue",
    lines: [bob("I joined a queue. It was a very good queue. Everybody was patient."), line("Lord Edworthy", "What was it for?"), bob("Nobody knew. We all went home feeling calm.")],
  },
  {
    title: "Tea with somebody tall",
    lines: [bob("I met Death by the kettle. He’d made a cup for me. I can’t hold cups."), line("Death", "I held it. It wasn’t a bother."), bob("It was the right temperature, though.")],
  },
  {
    title: "A garden with no floor",
    lines: [bob("There’s a garden where everything grows sideways. I had to lie down to see it properly."), line("Captain Otto", "Did you get up again?"), bob("Eventually. There was no rush. The flowers were lying down too.")],
  },
  {
    title: "The very small shop",
    lines: [bob("I found a shop the size of a shoe. It sells one thing a day."), line("Robert", "What was today’s?"), bob("A nap. I’d already got one.")],
  },
  {
    title: "The star that was tired",
    lines: [bob("One of the stars had gone dim. I asked if it was broken. It said it was resting."), line("Roger", "It is back at full brightness. I have not logged the gap."), bob("Good.")],
  },
  {
    title: "The other side of the rain",
    lines: [bob("I walked through some rain to see where it stopped."), line("Storyella", "oooooooooo"), bob("It just stopped. There wasn’t a sign or anything.")],
  },
]

/** The n-th adventure (from 0). After the last, they come round again, without the egg. */
export function adventure(n: number): Adventure {
  if (n < ADVENTURES.length) return ADVENTURES[n]
  const again = ADVENTURES.filter((a) => a.title !== "Something warm")
  return again[(n - ADVENTURES.length) % again.length]
}

export const BOB_HOME: readonly string[] = [
  "(is on the towel)",
  "I’m guarding the bunk. From the bunk.",
  "Did you want this button? I’m on it.",
  "Is it later yet? I was told there’d be a later.",
  "(blinks at you slowly, which is a whole sentence in cat)",
]

// ── What friends tell you ──────────────────────────────────────────────

export const FRIEND_SECRETS: Record<CrewId, Line> = {
  otto: line("Captain Otto", "I still pack a bag before every voyage, in case I lose my nerve. I have never unpacked it. I’ve never needed it either."),
  mike: line("Mike", "I know where I last had the wallet, dude. I just like it when everybody helps me look."),
  bob: bob("I don’t need the towel. I just like to be where you’re going to be."),
  roger: line("Roger", "When it is quiet I replay the sound of everyone at breakfast. It has no navigational value."),
  robert: line("Robert", "My first spell was meant to make me brave. It made toast. I had the toast, and then I was all right."),
  edworthy: line("Lord Edworthy", "I have never finished a list. I have, however, had a great many good mornings while writing them."),
  dan: line("Dan", "The mask is so I can see people before they decide what I am. You can see me fine."),
  storyella: line("Storyella", "oooooooooo (Roger’s log: “She says she was very quiet once, and somebody waited.”)"),
  death: line("Death", "People think I only come at the end. Mostly I’m just passing, and I like to see a light on."),
}

// ── Ember ──────────────────────────────────────────────────────────────

/** Ember comes from the Embers saga by MindsGaming. Nothing here adds to her story: the books below tell it. */
export const EMBER_HATCHES: readonly Line[] = [
  bob("The rock’s got a face."),
  line("Ember", "(sneezes one small spark, and looks as surprised as you do)"),
  line("Mike", "Dude. That’s a baby dragon. I’d know. I was one."),
  bob("She’s called Ember. I asked her. She glowed at that one."),
]

export const EMBER_LINES: readonly string[] = [
  "(hiccups, and the lamp comes on)",
  "(is asleep on Bob, who is asleep on the towel)",
  "(brings you a warm button, puts it down, and waits)",
  "(tries a roar, which comes out as a kettle)",
  "(follows you to the door and back, twice)",
  "(has found the sun on the floor and is holding it down)",
  "(climbs onto your list and curls up on the part you haven’t done)",
]

/**
 * The Embers saga, read on Wattpad. Links only: no text or cover art is copied.
 * Wattpad marks Embers Brew Mature, so its line says so before anyone opens it.
 */
export const EMBER_BOOKS: { author: string; books: ReadonlyArray<{ title: string; about: string; url: string }> } = {
  author: "MindsGaming",
  books: [
    { title: "Embers Relics", about: "the artifacts and relics of the saga", url: "https://www.wattpad.com/story/393102009-embers-relics" },
    { title: "Embers Adventures", about: "adventure poems, with dragons", url: "https://www.wattpad.com/1501416277-embers-adventures" },
    { title: "Embers Ashes", about: "a collection of poems", url: "https://www.wattpad.com/story/376596018-embers-ashes" },
    { title: "Embers Brew", about: "the philosophy of the saga, in poems about life and death (marked Mature on Wattpad)", url: "https://www.wattpad.com/story/376404865-embers-brew" },
  ],
}
