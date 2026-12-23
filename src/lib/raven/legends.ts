/**
 * The Raven · the legends the crew tell about a player's constellations.
 *
 * Content only. Each chart in the star book has three, each with a name
 * Captain Otto can offer, a shape of seven stars and the story. To add one,
 * add an entry: nothing else needs changing.
 *
 * Writing rules are the ones at the top of crew.ts. Dan or whoever was there
 * tells it, somebody corrects them, and nobody says "great job".
 */
import type { Line } from "./crew"
import type { ChartId } from "./starBook"

/** The charts a constellation can come from: every one but the Silver Stars themselves. */
export type SkyArea = Exclude<ChartId, "silver">

export interface Legend {
  /** Stable: saved with a constellation once it is named. */
  id: string
  /** The name Captain Otto offers. */
  name: string
  /** Star positions on a 10 by 10 square, y upwards. */
  points: readonly (readonly [number, number])[]
  /** Paths through the points, by index. */
  lines: readonly (readonly number[])[]
  story: readonly Line[]
}

const say = (speaker: string, text: string): Line => ({ speaker, text })

export const LEGENDS: Readonly<Record<SkyArea, readonly Legend[]>> = {
  "first-steps": [
    {
      id: "first-slipper",
      name: "The First Slipper",
      points: [[0, 3], [1, 6], [4, 5], [7, 4.5], [9.5, 3], [9, 1.5], [1, 1.5]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 0]],
      story: [
        say("Dan", "A giant got up one morning and left a slipper behind, and the sky put it on to see how it felt."),
        say("Roger", "The sky has no feet. I have looked."),
        say("Bob", "Then why does it keep getting up?"),
      ],
    },
    {
      id: "blanket-tent",
      name: "The Blanket Tent",
      points: [[0, 0], [2.5, 4.5], [5, 9], [7.5, 4.5], [10, 0], [5, 0], [5, 4.5]],
      lines: [[0, 1, 2, 3, 4, 5, 0], [5, 6]],
      story: [
        say("Dan", "It was a blanket that wanted to be a mountain. Somebody crawled out from under it, and there was a view."),
        say("Roger", "It was a blanket. The view was of a bucket."),
        say("Mike", "Still a view, dude."),
      ],
    },
    {
      id: "slow-sunrise",
      name: "The Slow Sunrise",
      points: [[0, 2], [2, 5.5], [5, 7], [8, 5.5], [10, 2], [5, 2], [5, 10]],
      lines: [[0, 1, 2, 3, 4, 5, 0], [2, 6]],
      story: [
        say("Dan", "One morning the sun couldn’t face the whole sky, so it did the bottom bit first and had a sit down."),
        say("Roger", "Sunrise was four minutes long. I timed it."),
        say("Captain Otto", "Four minutes for you, Roger. Nobody asked the sun."),
      ],
    },
  ],
  shipshape: [
    {
      id: "clean-towel",
      name: "The Only Clean Towel",
      points: [[1, 9], [9, 9], [8.5, 5], [8.5, 1], [5, 2], [1.5, 1], [1.5, 5]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 0]],
      story: [
        say("Dan", "There was one clean towel in all the heavens, and every star took a turn with it."),
        say("Roger", "That explains the state of it."),
        say("Bob", "I was asleep on it the whole time. Nobody mentions that part."),
      ],
    },
    {
      id: "great-bathtub",
      name: "The Great Bathtub",
      points: [[0, 6], [1, 2], [4, 1], [8, 1.5], [10, 6], [5, 6], [9.5, 9]],
      lines: [[0, 1, 2, 3, 4, 5, 0], [4, 6]],
      story: [
        say("Dan", "A sea captain sailed round the world in this bath and came home very clean."),
        say("Roger", "The bath was in a bathroom. The bathroom was in Leeds."),
        say("Captain Otto", "Leeds is on the world. I’ll allow it."),
      ],
    },
    {
      id: "broom-star",
      name: "The Broom",
      points: [[9, 10], [6.5, 7], [4, 4], [1, 3.5], [0, 0.5], [3, 0], [5, 2]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 2]],
      story: [
        say("Robert", "I enchanted a broom to tidy the sky. It swept the stars into a corner and called that finished."),
        say("Lord Edworthy", "We have been admiring the corner ever since."),
        say("Roger", "It missed a bit. The bit is called the Moon."),
      ],
    },
  ],
  galley: [
    {
      id: "kettle",
      name: "The Kettle",
      points: [[2, 1], [8, 1], [7.5, 6], [5, 8.5], [2.5, 6], [0, 6.5], [10, 4.5]],
      lines: [[0, 1, 2, 3, 4, 0], [4, 5], [2, 6, 1]],
      story: [
        say("Dan", "It was put on at the beginning of the universe, and it’s very nearly boiled."),
        say("Roger", "The lid is off. That is why."),
        say("Mike", "So nobody’s late for tea. Ever. That’s beautiful."),
      ],
    },
    {
      id: "long-spoon",
      name: "The Long Spoon",
      points: [[10, 10], [7.5, 7.5], [5, 5], [3, 4.5], [0.5, 2.5], [1, 0.5], [4, 1.5]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 2]],
      story: [
        say("Dan", "The spoon was too long to feed yourself with, so everybody had to sit across from somebody."),
        say("Roger", "Or cut the handle down. Nobody suggested it."),
        say("Lord Edworthy", "One doesn’t cut down a spoon mid-soup, Roger."),
      ],
    },
    {
      id: "last-biscuit",
      name: "The Last Biscuit",
      points: [[5, 10], [9, 7.5], [9, 3], [5, 0], [1, 3], [4, 5], [1, 7.5]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 0]],
      story: [
        say("Dan", "Everyone was so polite about the last biscuit that it outlived them all and went up to the sky."),
        say("Roger", "There is a bite out of it."),
        say("Bob", "I don’t see what you’re getting at."),
      ],
    },
  ],
  miles: [
    {
      id: "long-walk",
      name: "The Long Walk",
      points: [[0, 0], [3, 1.5], [1.5, 4], [5, 5], [8, 4], [7, 7.5], [10, 10]],
      lines: [[0, 1, 2, 3, 4, 5, 6]],
      story: [
        say("Dan", "Someone went out for milk and came back with a map of everywhere."),
        say("Roger", "They forgot the milk."),
        say("Captain Otto", "Log the map. We’ll drink it black."),
      ],
    },
    {
      id: "sea-boot",
      name: "The Sea Boot",
      points: [[3, 10], [7, 10], [6.5, 4], [10, 2.5], [10, 0], [3, 0], [3, 5]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 0]],
      story: [
        say("Dan", "This boot walked to the edge of the world and leaned over for a look."),
        say("Bob", "By itself?"),
        say("Roger", "The other one is still in the hall. It says it was not told."),
      ],
    },
    {
      id: "open-gate",
      name: "The Open Gate",
      points: [[0, 0], [0, 8], [4, 10], [4, 2], [10, 0], [10, 8], [4, 6]],
      lines: [[0, 1, 2, 6, 3, 0], [4, 5]],
      story: [
        say("Dan", "Nobody knows what the gate was for. People went through it and felt taller."),
        say("Roger", "There is no fence. You can walk round."),
        say("Mike", "Dude. You’d miss the gate."),
      ],
    },
  ],
  promises: [
    {
      id: "knotted-rope",
      name: "The Knotted Rope",
      points: [[0, 5], [3, 6.5], [6, 8.5], [7.5, 5], [5, 2], [3, 3.5], [10, 6]],
      lines: [[0, 1, 2, 3, 4, 5, 3, 6]],
      story: [
        say("Dan", "Each knot was something somebody said they’d do. When the last knot came loose, the rope reached the shore."),
        say("Roger", "Untied rope is longer. That is all that happened."),
        say("Captain Otto", "That’s what he said, Roger."),
      ],
    },
    {
      id: "unrolled-list",
      name: "The Unrolled List",
      points: [[1, 10], [7, 10], [6.5, 6], [7, 2], [10, 0.5], [1, 1.5], [1.5, 6]],
      lines: [[0, 1, 2, 3, 5, 6, 0], [3, 4]],
      story: [
        say("Lord Edworthy", "I dropped a list overboard in 1807. It is still unrolling. I believe item one was “pick up list”."),
        say("Bob", "What’s item two?"),
        say("Lord Edworthy", "We shall know in about a century."),
      ],
    },
    {
      id: "patient-anchor",
      name: "The Patient Anchor",
      points: [[5, 10], [5, 7.5], [2.5, 7], [7.5, 7], [5, 0], [0.5, 3], [9.5, 3]],
      lines: [[0, 1, 4], [2, 1, 3], [5, 4, 6]],
      story: [
        say("Captain Otto", "That anchor held a ship through a storm by doing the same thing all night."),
        say("Mike", "What thing?"),
        say("Roger", "Being heavy. It was very good at it."),
      ],
    },
  ],
  friends: [
    {
      id: "two-lanterns",
      name: "The Two Lanterns",
      points: [[5, 10], [2, 6], [1, 2.5], [3.5, 2.5], [8, 6], [6.5, 2.5], [9, 2.5]],
      lines: [[0, 1, 2, 3, 1], [0, 4, 5, 6, 4]],
      story: [
        say("Dan", "Two boats hung out lanterns so they wouldn’t bump, then stayed near enough to see each other’s."),
        say("Roger", "Recommended distance is forty metres. They kept to twelve."),
        say("Storyella", "(moves one lantern a little closer) oooooooooo"),
      ],
    },
    {
      id: "waving-paw",
      name: "The Waving Paw",
      points: [[3, 0], [2.5, 4], [1, 7], [4, 9.5], [7, 9], [8.5, 5.5], [6.5, 0]],
      lines: [[0, 1, 2, 3, 4, 5, 6, 0]],
      story: [
        say("Dan", "It’s been waving since before there was anyone to wave back. Now look."),
        say("Bob", "It’s asking for the door to be opened."),
        say("Roger", "I opened it. It did not come in."),
      ],
    },
    {
      id: "long-table",
      name: "The Long Table",
      points: [[0, 6], [3.5, 6.5], [6.5, 6.5], [10, 6], [9, 0], [1, 0], [5, 9.5]],
      lines: [[0, 1, 2, 3, 4], [0, 5], [1, 6, 2]],
      story: [
        say("Lord Edworthy", "There is always one more chair at that table. I’ve counted, and then someone sits down, and there is still one more."),
        say("Roger", "It is the same chair."),
        say("Bob", "It’s my chair. I share."),
      ],
    },
  ],
  poems: [
    {
      id: "lost-bee",
      name: "The Bee Who Stopped",
      points: [[5, 5], [8, 4], [10, 5.5], [6.5, 9], [3, 8.5], [2, 4], [0, 5.5]],
      lines: [[6, 5, 0, 1, 2], [0, 3, 4, 0]],
      story: [
        say("Dan", "A bee stopped halfway to a flower to look at another flower. That’s the whole story. It’s my favourite."),
        say("Roger", "Nothing happens in it."),
        say("Dan", "I know!"),
      ],
    },
    {
      id: "open-book",
      name: "The Open Book",
      points: [[0, 8], [5, 6.5], [10, 8], [10, 1.5], [5, 0], [0, 1.5], [5, 10]],
      lines: [[0, 1, 2, 3, 4, 5, 0], [4, 1, 6]],
      story: [
        say("Dan", "It fell open at the good page, so nobody’s ever dared close it."),
        say("Lord Edworthy", "I’ve read that page. It is mostly about a pond."),
        say("Mike", "What happens to the pond?"),
        say("Lord Edworthy", "It continues."),
      ],
    },
    {
      id: "umbrella",
      name: "The Lone Umbrella",
      points: [[0, 6], [2.5, 8.5], [5, 10], [7.5, 8.5], [10, 6], [5, 6], [4, 0]],
      lines: [[0, 1, 2, 3, 4, 5, 0], [5, 6]],
      story: [
        say("Dan", "It isn’t lost. It’s out looking for rain."),
        say("Roger", "There is no rain in space."),
        say("Bob", "Has anyone told the umbrella?"),
        say("Mike", "Nah. Let it have this."),
      ],
    },
  ],
  own: [
    {
      id: "uncharted-star",
      name: "The One Not on the Map",
      points: [[5, 10], [10, 5], [5, 0], [0, 5], [5, 5], [8, 8], [2, 2]],
      lines: [[0, 4, 2], [1, 4, 3], [5, 4, 6]],
      story: [
        say("Captain Otto", "Forty years with these charts and I’ve never seen that one."),
        say("Roger", "It is not on any of them. I have drawn it in pencil."),
        say("Captain Otto", "Use the pen, Roger."),
      ],
    },
    {
      id: "spare-key",
      name: "The Spare Key",
      points: [[2, 8], [0, 6], [2, 4], [4, 6], [8, 6], [10, 6], [10, 3.5]],
      lines: [[0, 1, 2, 3, 0], [3, 4, 5, 6]],
      story: [
        say("Botty", "SPARE KEY LOCATED. LOCK UNKNOWN. CONCLUSION: IT IS A VERY GOOD KEY."),
        say("Robert", "I could make it a lock."),
        say("Lord Edworthy", "Robert, please leave the sky as you found it."),
      ],
    },
    {
      id: "paper-ship",
      name: "The Paper Ship",
      points: [[0, 4], [2.5, 0], [7.5, 0], [10, 4], [5, 4], [5, 10], [8, 5.5]],
      lines: [[0, 1, 2, 3, 4, 0], [4, 5, 6, 4]],
      story: [
        say("Dan", "Somebody folded a ship out of a page they weren’t using, and it went further than the big ones."),
        say("Roger", "Paper is not seaworthy."),
        say("Captain Otto", "Neither are we. We mostly don’t mention it."),
      ],
    },
  ],
}

export const ALL_LEGENDS: readonly Legend[] = Object.values(LEGENDS).flat()
