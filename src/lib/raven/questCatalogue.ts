/**
 * The Raven · Voyage 2 quest catalogue.
 *
 * Data only. Every quest a crew member can offer outside the five default
 * goals lives here, so new quests, chapters and characters are added as
 * entries, never as new code paths. When a player accepts a quest it joins
 * their list as an ordinary goal (id `q-…`), so stars, milestones, routes,
 * splitting, star ranks and "Later" all work on it unchanged.
 *
 * Writing rules are the same as crew.ts: each character wants something
 * different, nobody says "great job", the joke is in what changes aboard.
 * Food quests are things done, never things avoided (the brief's rule), and
 * no quest asks about weight, health readings or medication.
 */
import type { Line } from "./crew"
import type { Course, GoalId } from "./voyage"

/**
 * The part of life a quest belongs to, from the design book's trails. Private:
 * kept in the save on this device only, never shown to anyone else.
 */
export type LifeArea = "rest" | "care" | "food" | "movement" | "home" | "work" | "connection" | "creative"

export const LIFE_AREAS: Readonly<Record<LifeArea, string>> = {
  rest: "Rest",
  care: "Personal care",
  food: "Galley",
  movement: "Movement",
  home: "Home and responsibility",
  work: "Work and planning",
  connection: "Connection",
  creative: "Creative life",
}

/** Where the quest is offered. The control room (bridge), galley and trail quests belong to no chapter. */
export type Room = "tavern" | "porthole" | "bridge" | "galley" | "trail"

/** The crew ids from talk.ts that give catalogue quests. Kept as a string union so this file imports no values. */
export type QuestGiverId = "otto" | "mike" | "bob" | "robert" | "edworthy" | "dan" | "roger" | "botty" | "death"

export interface CatalogueQuest {
  /** Goal id once accepted. Always starts `q-` so it can never clash with a default or own goal. */
  id: GoalId
  /** The chapter (the course from Voyage 1) that offers it. Ship-room quests have none: the room offers them. */
  chapter?: Course
  giver: string
  giverId: QuestGiverId
  room: Room
  area: LifeArea
  label: string
  smaller: string
  alt: string
  stretch: string
  /** The offer, also shown as the ask while it is the next task. */
  ask: Line[]
  /** When the player adds it to their list. */
  accept: Line[]
  /** First completion: also reveals the clue. */
  done: Line[]
  /** Later days, used in turn. */
  doneMore: Line[][]
  step: Line
  /** Plain description of what changed, the first time. */
  result: string
  /** The clue or bloom it adds to the chapter (or what it changes in its room, or leaves on its trail), kept for good. */
  clue: string
}

export const QUEST_CATALOGUE: readonly CatalogueQuest[] = [
  // ── The tavern: Under the floorboard ───────────────────────────────────
  {
    id: "q-tavern-eat",
    chapter: "tavern",
    giver: "Robert",
    giverId: "robert",
    room: "tavern",
    area: "food",
    label: "Eat something",
    smaller: "Eat one thing, anything",
    alt: "Have a drink and a snack",
    stretch: "Make yourself a proper meal",
    ask: [{ speaker: "Robert", text: "The hearth is lit. I could conjure a stew. Or you could eat something that already exists. That’s faster." }],
    accept: [{ speaker: "Robert", text: "Splendid. I’ll keep the fire going and not touch anything else." }],
    done: [
      { speaker: "Robert", text: "You’ve eaten. I tried to help by winding the hearth back a day." },
      { speaker: "Mike", text: "Did it work?" },
      { speaker: "Robert", text: "The fire’s fine. The floor isn’t. Yesterday that third board was loose." },
    ],
    doneMore: [
      [{ speaker: "Robert", text: "Fed. The spell for that is called “eating”. Very old magic." }],
      [
        { speaker: "Bob", text: "Was there any for me?" },
        { speaker: "Roger", text: "There is always some for you, according to you." },
      ],
    ],
    step: { speaker: "Robert", text: "One bite. Most spells start smaller than that." },
    result: "Robert winds the hearth back a day. Yesterday, the third board from the hearth was loose.",
    clue: "Yesterday, the third board from the hearth was loose.",
  },
  {
    id: "q-tavern-move",
    chapter: "tavern",
    giver: "Mike",
    giverId: "mike",
    room: "tavern",
    area: "movement",
    label: "Move for five minutes",
    smaller: "Stand up and stretch",
    alt: "Walk to a window and back",
    stretch: "Go for a walk outside",
    ask: [{ speaker: "Mike", text: "I’m gonna pace. Thinking pace. Pace with me if you want. Or stretch. Stretching is pacing for people who’ve arrived." }],
    accept: [{ speaker: "Mike", text: "Cool. I’ll go slow." }],
    done: [
      { speaker: "Mike", text: "Dude. Did you hear that?" },
      { speaker: "Roger", text: "The third board from the hearth squeaks." },
      { speaker: "Mike", text: "In B flat. Wallets squeak in B flat. Probably." },
    ],
    doneMore: [
      [{ speaker: "Mike", text: "Moved. Me too. Kind of. I leaned." }],
      [
        { speaker: "Captain Otto", text: "Distance?" },
        { speaker: "Roger", text: "Further than the chair. Less far than the moon." },
      ],
    ],
    step: { speaker: "Mike", text: "One stretch. That’s, like, a whole stretch." },
    result: "Pacing the tavern, Mike finds that the third board from the hearth squeaks.",
    clue: "The third board from the hearth squeaks in B flat.",
  },
  {
    id: "q-tavern-letter",
    chapter: "tavern",
    giver: "Lord Edworthy",
    giverId: "edworthy",
    room: "tavern",
    area: "home",
    label: "Open one letter",
    smaller: "Look at one envelope or email",
    alt: "Put all the post in one pile",
    stretch: "Deal with one bill or form",
    ask: [{ speaker: "Lord Edworthy", text: "The landlord has handed me a great deal of post. I intend to open it presently, after a short period of intending. Perhaps you’d go first?" }],
    accept: [{ speaker: "Lord Edworthy", text: "Courage. Most letters are only paper being dramatic." }],
    done: [
      { speaker: "Lord Edworthy", text: "Among the post, a receipt from this very tavern." },
      { speaker: "Lord Edworthy", text: "“One wallet, held in trust. Ask the floor.”" },
      { speaker: "Bob", text: "How do you ask a floor?" },
    ],
    doneMore: [
      [{ speaker: "Lord Edworthy", text: "Another letter opened. The pile trembles." }],
      [{ speaker: "Roger", text: "Correspondence handled: one. Correspondence glared at: several." }],
    ],
    step: { speaker: "Lord Edworthy", text: "The envelope is open. The contents may now be faced at leisure." },
    result: "In the tavern’s post, Lord Edworthy finds a receipt: “One wallet, held in trust. Ask the floor.”",
    clue: "A tavern receipt: “One wallet, held in trust. Ask the floor.”",
  },
  {
    id: "q-tavern-teeth",
    chapter: "tavern",
    giver: "Bob",
    giverId: "bob",
    room: "tavern",
    area: "care",
    label: "Brush your teeth",
    smaller: "Rinse your mouth with water",
    alt: "Use mouthwash or chew gum",
    stretch: "Brush and floss",
    ask: [{ speaker: "Bob", text: "Your teeth have been in your mouth all night. Doesn’t that bother them?" }],
    accept: [{ speaker: "Bob", text: "I’ll watch. Watching is my job." }],
    done: [
      { speaker: "Bob", text: "(sits on the third board from the hearth and will not move)" },
      { speaker: "Mike", text: "Bob. Off." },
      { speaker: "Bob", text: "It’s warm. Something under it is warm." },
    ],
    doneMore: [
      [{ speaker: "Bob", text: "Minty. Why do people want to taste like a plant?" }],
      [{ speaker: "Roger", text: "Teeth: brushed. Cat: unimpressed. Routine: holding." }],
    ],
    step: { speaker: "Bob", text: "One tooth? Do the others. They’ll get jealous." },
    result: "Bob sits on the third board from the hearth and refuses to move. Something under it is warm.",
    clue: "Bob says something under the third board from the hearth is warm.",
  },
  {
    id: "q-tavern-song",
    chapter: "tavern",
    giver: "Dan",
    giverId: "dan",
    room: "tavern",
    area: "creative",
    label: "Listen to a song you like",
    smaller: "Hum a bit of a song you like",
    alt: "Listen to one song",
    stretch: "Sing or play along",
    ask: [{ speaker: "Dan", text: "The fiddler’s gone home. The tavern has room for one song. Yours, if you like." }],
    accept: [{ speaker: "Dan", text: "Bees love a tune. So do floorboards." }],
    done: [
      { speaker: "Dan", text: "While you listened, my bees went to the hearth." },
      { speaker: "Storyella", text: "oooooooooo" },
      { speaker: "Roger", text: "Translation: the bees are humming loudest over the third board from the hearth." },
    ],
    doneMore: [
      [{ speaker: "Dan", text: "A song and a morning. Together they make a third thing: a good minute." }],
      [
        { speaker: "Mike", text: "Was that the one about the wallet?" },
        { speaker: "Dan", text: "They’re all about the wallet, Mike." },
      ],
    ],
    step: { speaker: "Dan", text: "Half a song is still a song. The bees don’t count." },
    result: "Dan’s bees hum loudest over the third board from the hearth.",
    clue: "Dan’s bees hum loudest over the third board from the hearth.",
  },
  {
    id: "q-tavern-plan",
    chapter: "tavern",
    giver: "Captain Otto",
    giverId: "otto",
    room: "tavern",
    area: "work",
    label: "Choose tomorrow’s first job",
    smaller: "Think of one thing for tomorrow",
    alt: "Write it on a note",
    stretch: "Set out what you’ll need for it",
    ask: [{ speaker: "Captain Otto", text: "A captain knows the first heading before he sleeps. Pick one small job for tomorrow. Only the first one." }],
    accept: [{ speaker: "Captain Otto", text: "Noted. Tomorrow will know what to do with it." }],
    done: [
      { speaker: "Captain Otto", text: "(marks an X on the tavern floor plan)" },
      { speaker: "Captain Otto", text: "Third board from the hearth." },
      { speaker: "Roger", text: "Is that navigation?" },
      { speaker: "Captain Otto", text: "It is now." },
    ],
    doneMore: [
      [{ speaker: "Captain Otto", text: "Tomorrow has a heading. Today can relax." }],
      [{ speaker: "Roger", text: "First job for tomorrow: logged. I will not mention it until tomorrow." }],
    ],
    step: { speaker: "Captain Otto", text: "Half a heading is still a direction." },
    result: "Captain Otto marks the third board from the hearth with an X on the tavern plan.",
    clue: "On Otto’s tavern plan, the third board from the hearth is marked with an X.",
  },

  // ── Dan’s flower: Flower-Song ──────────────────────────────────────────
  {
    id: "q-flower-notice",
    chapter: "flower",
    giver: "Dan",
    giverId: "dan",
    room: "porthole",
    area: "creative",
    label: "Notice one thing you like",
    smaller: "Look out of a window for a minute",
    alt: "Notice a sound or a smell you like",
    stretch: "Take a photo or a note of it",
    ask: [{ speaker: "Dan", text: "Find one thing you like today. Don’t tell me what. Just let it be liked." }],
    accept: [{ speaker: "Dan", text: "I’ll put a seed in for it." }],
    done: [
      { speaker: "Dan", text: "There. A seed for the thing you liked." },
      { speaker: "Bob", text: "What did they like?" },
      { speaker: "Dan", text: "The seed knows. It isn’t telling." },
    ],
    doneMore: [
      [{ speaker: "Dan", text: "Another thing liked. The porthole leans towards you." }],
      [{ speaker: "Roger", text: "Things noticed: one. Explanations required: none." }],
    ],
    step: { speaker: "Dan", text: "A glance counts. Seeds aren’t fussy." },
    result: "An amber poppy opens at the edge of the porthole.",
    clue: "An amber poppy, for something you liked.",
  },
  {
    id: "q-flower-line",
    chapter: "flower",
    giver: "Lord Edworthy",
    giverId: "edworthy",
    room: "porthole",
    area: "connection",
    label: "Send someone a kind line",
    smaller: "Think of someone kindly",
    alt: "Write the line and keep it for later",
    stretch: "Send it to someone you haven’t spoken to in a while",
    ask: [{ speaker: "Lord Edworthy", text: "Correspondence, but pleasant for once. One line, to anyone, saying something kind. I shall supply the stamp. Metaphorically." }],
    accept: [{ speaker: "Lord Edworthy", text: "Splendid. Keep it short. Mine never are. Learn from me." }],
    done: [
      { speaker: "Lord Edworthy", text: "A line sent. Somewhere, a morning has improved." },
      { speaker: "Dan", text: "And here, a bluebell." },
    ],
    doneMore: [
      [{ speaker: "Lord Edworthy", text: "Another kind line. The postal service of the heart is most efficient today." }],
      [
        { speaker: "Mike", text: "Did they write back?" },
        { speaker: "Roger", text: "That isn’t required, Mike." },
      ],
    ],
    step: { speaker: "Lord Edworthy", text: "The first word is written. The rest are merely its retinue." },
    result: "A bluebell opens beside the porthole, nodding at nothing in particular.",
    clue: "A bluebell, for a kind line.",
  },
  {
    id: "q-flower-rest",
    chapter: "flower",
    giver: "Mike",
    giverId: "mike",
    room: "porthole",
    area: "rest",
    label: "Rest by a window for five minutes",
    smaller: "Close your eyes for one minute",
    alt: "Sit somewhere comfy for five minutes",
    stretch: "Take a proper break away from screens",
    ask: [{ speaker: "Mike", text: "Dan says the flowers like company. I volunteered. You can volunteer too." }],
    accept: [{ speaker: "Mike", text: "Cool. I’ll save you the sunny bit." }],
    done: [
      { speaker: "Mike", text: "Best five minutes of the voyage." },
      { speaker: "Roger", text: "You were asleep." },
      { speaker: "Mike", text: "Still counts." },
      { speaker: "Dan", text: "The sunflower agrees." },
    ],
    doneMore: [
      [{ speaker: "Mike", text: "Rested. I’m, like, eight per cent more Mike." }],
      [{ speaker: "Bob", text: "You sat still. I sat still. We are the same." }],
    ],
    step: { speaker: "Mike", text: "One minute of nothing. Classic." },
    result: "A sunflower turns in the porthole to face whoever is resting.",
    clue: "A sunflower, for a rest.",
  },
  {
    id: "q-flower-water",
    chapter: "flower",
    giver: "Robert",
    giverId: "robert",
    room: "porthole",
    area: "food",
    label: "Drink a glass of water",
    smaller: "Have a few sips of water",
    alt: "Have any drink you like",
    stretch: "Keep a full glass beside you all day",
    ask: [{ speaker: "Robert", text: "The flowers need water. So do you. I could make it rain indoors, but I’ve been asked not to." }],
    accept: [{ speaker: "Robert", text: "Wonderful. No rain, then. Probably." }],
    done: [
      { speaker: "Robert", text: "You drank. The flowers drank. Only a small cloud formed." },
      { speaker: "Roger", text: "The cloud has been asked to leave." },
      { speaker: "Dan", text: "It left a lily." },
    ],
    doneMore: [
      [{ speaker: "Robert", text: "Hydrated. In the old books that’s a spell of the third order." }],
      [{ speaker: "Bob", text: "I drink from the tap. Nobody gives me a flower." }],
    ],
    step: { speaker: "Robert", text: "A sip. The cloud over the porthole considers it." },
    result: "A water lily floats in a cup on the porthole sill.",
    clue: "A water lily, for a glass of water.",
  },
  {
    id: "q-flower-air",
    chapter: "flower",
    giver: "Bob",
    giverId: "bob",
    room: "porthole",
    area: "care",
    label: "Get some fresh air",
    smaller: "Open a window",
    alt: "Stand in a doorway for a minute",
    stretch: "Step outside for five minutes",
    ask: [{ speaker: "Bob", text: "The air in here has been breathed already. Do you want some new air?" }],
    accept: [{ speaker: "Bob", text: "I’ll come. I’ll sit in the way." }],
    done: [
      { speaker: "Bob", text: "That air was new. I checked by sniffing it." },
      { speaker: "Dan", text: "And clover came in with it." },
    ],
    doneMore: [
      [{ speaker: "Bob", text: "Air. Again. You really like air." }],
      [{ speaker: "Roger", text: "Fresh air taken. The ship’s air has been informed and is not offended." }],
    ],
    step: { speaker: "Bob", text: "The window’s open. Now it’s your turn." },
    result: "Clover spills along the porthole frame and smells of outside.",
    clue: "Clover, for some fresh air.",
  },
  {
    id: "q-flower-right",
    chapter: "flower",
    giver: "Captain Otto",
    giverId: "otto",
    room: "porthole",
    area: "creative",
    label: "Note one thing that went right",
    smaller: "Think of one thing that went right",
    alt: "Tell someone about it",
    stretch: "Write down three things",
    ask: [{ speaker: "Captain Otto", text: "Every log needs one good entry. Find one thing that went right. Small is fine. Small is usually what it is." }],
    accept: [{ speaker: "Captain Otto", text: "Log it however you like. I’ll know." }],
    done: [
      { speaker: "Captain Otto", text: "One thing went right. Log it." },
      { speaker: "Roger", text: "Logged." },
      { speaker: "Dan", text: "And a rose, because the captain likes roses." },
      { speaker: "Captain Otto", text: "I tolerate roses." },
    ],
    doneMore: [
      [{ speaker: "Captain Otto", text: "Another good entry. The log is getting heavier in the right way." }],
      [
        { speaker: "Mike", text: "What went right?" },
        { speaker: "Roger", text: "Private, Mike." },
        { speaker: "Mike", text: "Cool. Good for them." },
      ],
    ],
    step: { speaker: "Captain Otto", text: "Half a good thing is still a good thing." },
    result: "A small red rose opens at the top of the porthole. Captain Otto says he tolerates it.",
    clue: "A rose, for something that went right.",
  },
  // ── The control room (the bridge) ────────────────────────────────────
  // Captain Otto's long-term direction, Roger's reminders and Lord Edworthy's
  // correspondence. Each first completion lights one lamp on the console.
  {
    id: "q-bridge-week",
    giver: "Captain Otto",
    giverId: "otto",
    room: "bridge",
    area: "work",
    label: "Pick one thing for this week",
    smaller: "Think of one thing you’d like this week",
    alt: "Ask someone what they’d pick",
    stretch: "Pick one and give it a day and a time",
    ask: [{ speaker: "Captain Otto", text: "The helm needs a heading longer than a morning. One thing for this week. Not a list. Lord Edworthy has the lists." }],
    accept: [{ speaker: "Captain Otto", text: "Good. I’ll hold her steady while you think." }],
    done: [
      { speaker: "Captain Otto", text: "That’s our heading for the week." },
      { speaker: "Roger", text: "Plotted. Console lamp one is on." },
      { speaker: "Bob", text: "It was off?" },
      { speaker: "Roger", text: "It was waiting." },
    ],
    doneMore: [
      [{ speaker: "Captain Otto", text: "Another week, another heading. The ship likes knowing where she’s pointed." }],
      [
        { speaker: "Mike", text: "Where are we going this week?" },
        { speaker: "Roger", text: "Private, Mike. But somewhere." },
      ],
    ],
    step: { speaker: "Captain Otto", text: "Half a heading is still a direction." },
    result: "The first lamp on the control room console comes on: a heading for the week.",
    clue: "A heading for the week.",
  },
  {
    id: "q-bridge-reminder",
    giver: "Roger",
    giverId: "roger",
    room: "bridge",
    area: "work",
    label: "Set one reminder",
    smaller: "Write one thing on a note",
    alt: "Ask someone to remind you",
    stretch: "Set reminders for this week’s three things",
    ask: [{ speaker: "Roger", text: "I remember everything. You do not have to. Give one thing to a reminder and let it do the remembering." }],
    accept: [{ speaker: "Roger", text: "Noted. I have noted that you will note something." }],
    done: [
      { speaker: "Roger", text: "Reminder set. I have set one too, for when yours goes off, so we can both be surprised." },
      { speaker: "Captain Otto", text: "Lamp two." },
      { speaker: "Roger", text: "Lamp two is on." },
    ],
    doneMore: [
      [{ speaker: "Roger", text: "Another reminder. The future is becoming quite well organised." }],
      [
        { speaker: "Bob", text: "Can you remind me to sit on the console?" },
        { speaker: "Roger", text: "No." },
      ],
    ],
    step: { speaker: "Roger", text: "Partly remembered. That is how I started." },
    result: "A second lamp comes on along the console. Roger is now reminding you to be reminded.",
    clue: "A reminder, set.",
  },
  {
    id: "q-bridge-letter",
    giver: "Lord Edworthy",
    giverId: "edworthy",
    room: "bridge",
    area: "home",
    label: "Look at one letter or bill you’ve been putting off",
    smaller: "Find where it is",
    alt: "Put it where you’ll see it tomorrow",
    stretch: "Deal with it and file it",
    ask: [{ speaker: "Lord Edworthy", text: "There is a document on this ship that someone has been avoiding. I suspect there is one in your life too. Merely look at it. Looking is not agreeing." }],
    accept: [{ speaker: "Lord Edworthy", text: "Splendid. I shall avert my eyes so as not to pry." }],
    done: [
      { speaker: "Lord Edworthy", text: "You looked at it. Remarkable. Most people simply move it to a different pile." },
      { speaker: "Roger", text: "A third lamp, at the far end of the console." },
      { speaker: "Lord Edworthy", text: "I do like a lamp." },
    ],
    doneMore: [
      [{ speaker: "Lord Edworthy", text: "Another document confronted. Somewhere, a pile trembles." }],
      [
        { speaker: "Mike", text: "I looked at a letter once." },
        { speaker: "Lord Edworthy", text: "And?" },
        { speaker: "Mike", text: "It looked back, dude." },
      ],
    ],
    step: { speaker: "Lord Edworthy", text: "You found it. Finding is half the looking." },
    result: "A third lamp comes on along the console. Lord Edworthy approves of lamps.",
    clue: "A letter, looked at.",
  },

  // ── The galley ───────────────────────────────────────────────────────
  // Robert's stove, Mike's kettle and Bob's list. Each first completion
  // lights the stove or puts something on the shelf.
  {
    id: "q-galley-cook",
    giver: "Robert",
    giverId: "robert",
    room: "galley",
    area: "food",
    label: "Cook something simple",
    smaller: "Make toast or a sandwich",
    alt: "Heat something up",
    stretch: "Cook a meal from a recipe",
    ask: [{ speaker: "Robert", text: "The galley stove works. Mostly. Cook something simple. Toast counts. Toast is bread that has been through something." }],
    accept: [{ speaker: "Robert", text: "I’ll light the stove. With a match. I’m told that’s safer than the other way." }],
    done: [
      { speaker: "Robert", text: "Cooked. The stove is lit and has decided to stay lit." },
      { speaker: "Mike", text: "Smells like the first good thing today." },
      { speaker: "Robert", text: "That’s called food, Mike." },
    ],
    doneMore: [
      [{ speaker: "Robert", text: "Another meal. The galley is starting to believe in itself." }],
      [
        { speaker: "Bob", text: "Did you make extra?" },
        { speaker: "Roger", text: "Bob, you are a cat." },
        { speaker: "Bob", text: "So, yes." },
      ],
    ],
    step: { speaker: "Robert", text: "The bread is out. That’s the hard part. The rest is waiting." },
    result: "The galley stove lights with a blue flame and stays lit.",
    clue: "The stove, lit.",
  },
  {
    id: "q-galley-drink",
    giver: "Mike",
    giverId: "mike",
    room: "galley",
    area: "rest",
    label: "Make a hot drink and sit down with it",
    smaller: "Fill the kettle",
    alt: "Pour a cold drink and sit for a minute",
    stretch: "Make one for someone else too",
    ask: [{ speaker: "Mike", text: "Kettle. Mug. Sit. That’s the whole plan, dude. It’s a good plan." }],
    accept: [{ speaker: "Mike", text: "Cool. I’ll find the mugs. There were mugs." }],
    done: [
      { speaker: "Mike", text: "(sits down with you and holds his mug with both hands)" },
      { speaker: "Mike", text: "This is the good bit." },
      { speaker: "Roger", text: "A mug has been added to the galley shelf. It is not going anywhere." },
    ],
    doneMore: [
      [{ speaker: "Mike", text: "Mug two. Or ten. I lost count. That’s fine." }],
      [
        { speaker: "Captain Otto", text: "Tea on the bridge?" },
        { speaker: "Mike", text: "Tea in the galley, dude. The bridge has buttons." },
      ],
    ],
    step: { speaker: "Mike", text: "Kettle’s full. Halfway to a sit." },
    result: "The kettle whistles on the stove and a mug appears on the galley shelf.",
    clue: "A mug on the shelf.",
  },
  {
    id: "q-galley-list",
    giver: "Bob",
    giverId: "bob",
    room: "galley",
    area: "home",
    label: "Write a shopping list",
    smaller: "Check what you’ve run out of",
    alt: "Ask someone what’s needed",
    stretch: "Write the list and go and get it",
    ask: [{ speaker: "Bob", text: "The cupboard has an echo. I checked. With my head." }],
    accept: [{ speaker: "Bob", text: "I’ll sit on the list so it doesn’t blow away." }],
    done: [
      { speaker: "Bob", text: "You made a list. I added “fish”." },
      { speaker: "Roger", text: "Bob has added fish to the list seven times." },
      { speaker: "Robert", text: "I’ve put a jar on the shelf for it. It’s a list jar." },
    ],
    doneMore: [
      [
        { speaker: "Bob", text: "Is fish on it?" },
        { speaker: "Roger", text: "Fish is on it." },
      ],
      [{ speaker: "Robert", text: "The list jar is filling up. I may need a list jar jar." }],
    ],
    step: { speaker: "Bob", text: "Half a list. The fish half." },
    result: "A jar with the shopping list in it appears on the galley shelf. Bob has written “fish” on it.",
    clue: "A list jar on the shelf.",
  },

  // ── The crew's trails ────────────────────────────────────────────────
  // One job for each trail in the design book, open from the first day and
  // tied to no chapter or room (trails.ts groups them).
  {
    id: "q-trail-wash",
    giver: "Bob",
    giverId: "bob",
    room: "trail",
    area: "care",
    label: "Wash your hair",
    smaller: "Wash your face",
    alt: "Brush your hair or use dry shampoo",
    stretch: "Wash your hair and put something nice on after",
    ask: [{ speaker: "Bob", text: "I do mine with my tongue. You’ve got a whole tap. Do you want to use the tap?" }],
    accept: [{ speaker: "Bob", text: "I’ll guard the door. From the warm side." }],
    done: [
      { speaker: "Bob", text: "You smell different. Are you still you?" },
      { speaker: "Roger", text: "I have checked. Same crew member, damper." },
    ],
    doneMore: [
      [{ speaker: "Bob", text: "Wet again. On purpose, again." }],
      [{ speaker: "Roger", text: "Bob has left one paw print on the bath mat, as a signature." }],
    ],
    step: { speaker: "Bob", text: "The tap’s on. That’s the brave bit." },
    result: "Bob inspects the towel and moves to the dry end of it.",
    clue: "A damp towel, inspected by Bob.",
  },
  {
    id: "q-trail-teeth",
    giver: "Bob",
    giverId: "bob",
    room: "trail",
    area: "care",
    label: "Brush your teeth before bed",
    smaller: "Rinse your mouth with water",
    alt: "Use mouthwash",
    stretch: "Brush, floss and fill a glass for the night",
    ask: [{ speaker: "Bob", text: "It’s nearly night. Do your teeth get ready for bed too, or do they just stay up?" }],
    accept: [{ speaker: "Bob", text: "I’ll sit in the sink so you can find it." }],
    done: [
      { speaker: "Bob", text: "They’re asleep now. I looked." },
      { speaker: "Mike", text: "Dude. Teeth can sleep?" },
    ],
    doneMore: [
      [{ speaker: "Bob", text: "Your brush was still wet from last time. I like that. It means there was a last time." }],
      [{ speaker: "Roger", text: "Teeth attended to. The sink has been returned to Bob." }],
    ],
    step: { speaker: "Bob", text: "The brush is out of the cup. The cup looks surprised." },
    result: "The cabin sink light goes off by itself. Bob is still in the sink.",
    clue: "A toothbrush, still wet.",
  },
  {
    id: "q-trail-clothes",
    giver: "Bob",
    giverId: "bob",
    room: "trail",
    area: "care",
    label: "Put a wash on",
    smaller: "Put one thing in the basket",
    alt: "Hang up or fold one thing",
    stretch: "Wash it, dry it and put it away",
    ask: [{ speaker: "Bob", text: "There’s a pile. I’ve been sleeping on it so I know it quite well. Shall we wash it?" }],
    accept: [{ speaker: "Bob", text: "I’ll get off. In a minute." }],
    done: [
      { speaker: "Bob", text: "It went round. I watched all of it." },
      { speaker: "Roger", text: "All forty minutes. She took notes." },
    ],
    doneMore: [
      [{ speaker: "Bob", text: "The pile came back. They always come back. I like that about piles." }],
      [{ speaker: "Roger", text: "Clean clothes: present. Cat hair on them: also present." }],
    ],
    step: { speaker: "Bob", text: "One sock is in. The other one knows where to go." },
    result: "The laundry goes round. Bob has moved to the warm bit on top of the machine.",
    clue: "One warm pile, freshly slept on.",
  },
  {
    id: "q-trail-home",
    giver: "Robert",
    giverId: "robert",
    room: "trail",
    area: "home",
    label: "Tidy one small patch",
    smaller: "Put one thing back where it lives",
    alt: "Take one bag of rubbish out",
    stretch: "Tidy a whole room, or as much of it as you fancy",
    ask: [{ speaker: "Robert", text: "I have a spell that tidies everything at once. We don’t talk about where it puts it. Try one patch, by hand." }],
    accept: [{ speaker: "Robert", text: "A patch! Contained. Measurable. I’ve never managed either." }],
    done: [
      { speaker: "Robert", text: "A clear patch. I can see the actual table. I’d been wondering what colour it was." },
      { speaker: "Bob", text: "(is already lying on it)" },
    ],
    doneMore: [
      [{ speaker: "Robert", text: "Another patch. If two of them meet, that’s technically a floor." }],
      [{ speaker: "Mike", text: "I found my other flip-flop. It was in the patch, dude." }],
    ],
    step: { speaker: "Robert", text: "One thing is home. It looks relieved." },
    result: "One clear patch appears. Robert has drawn a careful chalk line round it.",
    clue: "A clear patch, in chalk.",
  },
  {
    id: "q-trail-meal",
    giver: "Robert",
    giverId: "robert",
    room: "trail",
    area: "food",
    label: "Decide what you’ll eat later",
    smaller: "Pick the next thing you’ll eat",
    alt: "Ask someone else to pick",
    stretch: "Plan three meals and what to buy for them",
    ask: [{ speaker: "Robert", text: "The hardest part of any potion is standing at the cupboard going “hmm”. Do the hmm now, and later you can just eat." }],
    accept: [{ speaker: "Robert", text: "I’ll hold the cupboard open. It bites if you hesitate." }],
    done: [
      { speaker: "Robert", text: "Decided! Do you know how rare that is in this galley?" },
      { speaker: "Lord Edworthy", text: "I have been choosing a biscuit since Tuesday." },
    ],
    doneMore: [
      [{ speaker: "Robert", text: "Dinner now has a future. More than I can say for the last soup." }],
      [{ speaker: "Bob", text: "Is it fish? You can say it’s fish." }],
    ],
    step: { speaker: "Robert", text: "You’ve ruled out the candle. That’s progress." },
    result: "Robert writes your choice on the galley door and underlines it twice.",
    clue: "A meal, decided in advance.",
  },
  {
    id: "q-trail-plate",
    giver: "Robert",
    giverId: "robert",
    room: "trail",
    area: "food",
    label: "Put together a plate you’d like",
    smaller: "Add one thing you like to a meal",
    alt: "Use a portion guide you already trust",
    stretch: "Make enough for tomorrow as well",
    ask: [{ speaker: "Robert", text: "Every plate is a small map. Put on it whatever makes it a meal to you. The wizard doesn’t do sums at the table." }],
    accept: [{ speaker: "Robert", text: "I’ll fetch the big plate. It was a shield. It’s been washed." }],
    done: [
      { speaker: "Robert", text: "Now that is a plate. It has regions." },
      { speaker: "Captain Otto", text: "I’d sail there." },
    ],
    doneMore: [
      [{ speaker: "Robert", text: "A new plate. The peas have formed a coastline." }],
      [{ speaker: "Mike", text: "That’s a good-looking plate, dude. Respectfully." }],
    ],
    step: { speaker: "Robert", text: "One thing on the map. Every country begins with a potato." },
    result: "Robert hangs a drawing of your plate in the galley, labelled as a map.",
    clue: "A map of a very good plate.",
  },
  {
    id: "q-trail-move",
    giver: "Mike",
    giverId: "mike",
    room: "trail",
    area: "movement",
    label: "Move for one whole song",
    smaller: "Roll your shoulders and stretch your hands",
    alt: "Move sitting down, any way that suits you",
    stretch: "Go for a walk as long as an album side",
    ask: [{ speaker: "Mike", text: "Put a song on. Move till it stops. Doesn’t have to be dancing. I’ve been told mine isn’t." }],
    accept: [{ speaker: "Mike", text: "Cool. You pick the song. I only know the one." }],
    done: [
      { speaker: "Mike", text: "We moved. The room’s in a slightly different place now." },
      { speaker: "Roger", text: "It is not. But I understand the feeling." },
    ],
    doneMore: [
      [{ speaker: "Mike", text: "That one had a long outro. We earned that outro." }],
      [{ speaker: "Roger", text: "Distance: none. Movement: considerable. I have made a new column for it." }],
    ],
    step: { speaker: "Mike", text: "First verse done. The chorus basically does itself." },
    result: "The song ends. Mike keeps going for a bit, to be polite.",
    clue: "One song, moved to.",
  },
  {
    id: "q-trail-fitness",
    giver: "Captain Otto",
    giverId: "otto",
    room: "trail",
    area: "movement",
    label: "Do some exercise you’ve chosen",
    smaller: "Put on the clothes or shoes for it",
    alt: "Do a gentler version for five minutes",
    stretch: "Plan the next one, or ask someone to join you",
    ask: [{ speaker: "Captain Otto", text: "You choose the course. Swim it, lift it, walk it. A ship that goes at her own speed still arrives." }],
    accept: [{ speaker: "Captain Otto", text: "Course accepted. Stop whenever your body says so. It outranks me." }],
    done: [
      { speaker: "Captain Otto", text: "How was the sea?" },
      { speaker: "Roger", text: "They were on land, Captain." },
      { speaker: "Captain Otto", text: "How was the land?" },
    ],
    doneMore: [
      [{ speaker: "Captain Otto", text: "You went out again. The horizon asked after you." }],
      [{ speaker: "Mike", text: "I watched the whole thing. I’m exhausted." }],
    ],
    step: { speaker: "Captain Otto", text: "Boots on. Many voyages have started with less." },
    result: "Captain Otto draws a short line on the chart and signs the end of it.",
    clue: "A short line on Otto’s chart.",
  },
  {
    id: "q-trail-rest",
    giver: "Mike",
    giverId: "mike",
    room: "trail",
    area: "rest",
    label: "Get ready for bed without hurrying",
    smaller: "Put your screen down for five minutes",
    alt: "Lie down. Sleeping is optional",
    stretch: "Be in bed by a time you picked",
    ask: [{ speaker: "Mike", text: "People treat bed like a finish line. It’s more of a sofa with ambition. Drift over there." }],
    accept: [{ speaker: "Mike", text: "I’ll dim the lights. If I can find the, uh. Yeah, that was the horn." }],
    done: [
      { speaker: "Mike", text: "Everything can be tomorrow’s now." },
      { speaker: "Roger", text: "Tomorrow has been told. It said that was fine." },
    ],
    doneMore: [
      [{ speaker: "Mike", text: "Night, dude. I’ll keep the couch warm in case." }],
      [{ speaker: "Roger", text: "Lights down. I shall hum quietly. It is technically the engine." }],
    ],
    step: { speaker: "Mike", text: "Screen’s down. It’s allowed to miss you." },
    result: "The bunk light goes amber, then low. The engine hums.",
    clue: "A bunk light, turned down low.",
  },
  {
    id: "q-trail-work",
    giver: "Lord Edworthy",
    giverId: "edworthy",
    room: "trail",
    area: "work",
    label: "Do ten minutes on one thing",
    smaller: "Open it and look at it",
    alt: "Ask someone for help with it",
    stretch: "Finish it and tell somebody it’s finished",
    ask: [{ speaker: "Lord Edworthy", text: "I propose ten minutes. I shall time them. I have a sundial, so do bear with me." }],
    accept: [{ speaker: "Lord Edworthy", text: "Then we begin. You with the thing, and I with a cushion." }],
    done: [
      { speaker: "Lord Edworthy", text: "Ten minutes! In my family that would be considered a career." },
      { speaker: "Roger", text: "The sundial says it is still Wednesday." },
    ],
    doneMore: [
      [{ speaker: "Lord Edworthy", text: "Ten more. I had to lie down merely from the proximity." }],
      [{ speaker: "Captain Otto", text: "Ten minutes is a long time to steer straight. I should know." }],
    ],
    step: { speaker: "Lord Edworthy", text: "It is open. It cannot now pretend to be unopened." },
    result: "Lord Edworthy stamps a blank page BEGUN and files it with great ceremony.",
    clue: "A page stamped BEGUN.",
  },
  {
    id: "q-trail-money",
    giver: "Lord Edworthy",
    giverId: "edworthy",
    room: "trail",
    area: "home",
    label: "Look at one balance or bill",
    smaller: "Find out where to look",
    alt: "Ask someone to look at it with you",
    stretch: "Make a plan for one payment",
    ask: [{ speaker: "Lord Edworthy", text: "Money, I find, is like a bat in the attic. One need not catch it. One need only know where it is." }],
    accept: [{ speaker: "Lord Edworthy", text: "I shall hold the lantern. At some distance." }],
    done: [
      { speaker: "Lord Edworthy", text: "You looked directly at it! And here we both still are." },
      { speaker: "Bob", text: "Where’s the bat?" },
    ],
    doneMore: [
      [{ speaker: "Lord Edworthy", text: "A second look. The bat and I are now on nodding terms." }],
      [{ speaker: "Roger", text: "Number seen. I did not see it. That is how it should be." }],
    ],
    step: { speaker: "Lord Edworthy", text: "You have located the attic. Splendid." },
    result: "Lord Edworthy lowers the lantern. The bat turns out to be quite small.",
    clue: "One small bat, located.",
  },
  {
    id: "q-trail-friend",
    giver: "Mike",
    giverId: "mike",
    room: "trail",
    area: "connection",
    label: "Ask someone how they are",
    smaller: "Send someone one word or a picture",
    alt: "Be in the same room as someone for a bit",
    stretch: "Make a plan to see someone",
    ask: [{ speaker: "Mike", text: "You know what’s a good message? “Hey, how’s it going.” Classic. Never been improved." }],
    accept: [{ speaker: "Mike", text: "They might be slow to answer. That’s okay. I once took a year." }],
    done: [
      { speaker: "Mike", text: "You asked. That’s your whole half of it, dude." },
      { speaker: "Dan", text: "The other half flies back when it’s ready, or it doesn’t. Bees understand this." },
    ],
    doneMore: [
      [{ speaker: "Mike", text: "Somebody’s phone just went ping. That was you. You’re the ping." }],
      [{ speaker: "Roger", text: "Message sent. No reply is required for this to count." }],
    ],
    step: { speaker: "Mike", text: "You typed “hey”. That’s, like, most of it." },
    result: "Somewhere a phone buzzes. Mike raises his mug at it.",
    clue: "A ping, sent out.",
  },
  {
    id: "q-trail-make",
    giver: "Dan",
    giverId: "dan",
    room: "trail",
    area: "creative",
    label: "Make something small",
    smaller: "Draw one line or write one word",
    alt: "Look at something somebody else made",
    stretch: "Make it and show it to someone",
    ask: [{ speaker: "Dan", text: "Bring me one thing that wasn’t there this morning. A line, a loaf, a tune. I’ll bring another. Then we’ll see what they do together." }],
    accept: [{ speaker: "Dan", text: "It may be crooked. Petals are." }],
    done: [
      { speaker: "Dan", text: "Yours, and a yellow thread of mine. Look, they’ve already started." },
      { speaker: "Storyella", text: "oooooooooo" },
    ],
    doneMore: [
      [{ speaker: "Dan", text: "This one leans on the last one. Soon there’ll be a wall, and then a bee will move in." }],
      [{ speaker: "Roger", text: "Item made. Purpose: none stated. Dan says that is the good kind." }],
    ],
    step: { speaker: "Dan", text: "One line. Now the page is asking it questions." },
    result: "Dan ties a yellow thread around what you made, without asking to see it.",
    clue: "A yellow thread, tied round something new.",
  },
  {
    id: "q-trail-learn",
    giver: "Botty",
    giverId: "botty",
    room: "trail",
    area: "creative",
    label: "Learn one small thing",
    smaller: "Look up one word",
    alt: "Ask someone about something they know",
    stretch: "Explain it to somebody else",
    ask: [{ speaker: "Botty", text: "I LEARNED ALL OF TRADING IN ONE MINUTE. RESULTS: PENDING. PLEASE LEARN ONE THING, SLOWER." }],
    accept: [{ speaker: "Botty", text: "EXCELLENT. I HAVE CLEARED SPACE BY DELETING “CAUTION”." }],
    done: [
      { speaker: "Botty", text: "NEW FACT DETECTED IN CREW MEMBER. VALUE: UNKNOWN. I WOULD LIKE TO BUY IT." },
      { speaker: "Lord Edworthy", text: "It is not for sale, Botty." },
      { speaker: "Botty", text: "THEN IT IS PRICELESS. UPDATING SPREADSHEET." },
    ],
    doneMore: [
      [{ speaker: "Botty", text: "FACTS HELD: INCREASING. FACTS HELD BY ME: ALSO INCREASING, INCORRECTLY." }],
      [{ speaker: "Bob", text: "I learned where the sun goes. It goes to the other windowsill." }],
    ],
    step: { speaker: "Botty", text: "PARTIAL FACT ACQUIRED. I ALSO OPERATE ON THESE." },
    result: "Botty adds a row to his spreadsheet called THINGS YOU KNOW and leaves the price blank.",
    clue: "A spreadsheet row with no price.",
  },
  {
    id: "q-trail-remember",
    giver: "Death",
    giverId: "death",
    room: "trail",
    area: "connection",
    label: "Remember someone for a minute",
    smaller: "Say their name, out loud or not",
    alt: "Look at a photo or something of theirs",
    stretch: "Tell someone a story about them",
    ask: [{ speaker: "Death", text: "You were kind enough to ask me to tea. If there is someone you would like to remember, I have brought a second cup. If not, it is only tea." }],
    accept: [{ speaker: "Death", text: "There is no hurry. I am rarely the one who is late." }],
    done: [
      { speaker: "Death", text: "Thank you for telling me, or for not telling me." },
      { speaker: "Bob", text: "(leans against his robe, and he lets her)" },
    ],
    doneMore: [
      [{ speaker: "Death", text: "I remember them too, you know. It is most of what I do." }],
      [{ speaker: "Death", text: "The tea has gone cold. That usually means it was a good conversation." }],
    ],
    step: { speaker: "Death", text: "A little is plenty." },
    result: "Death washes both cups and puts them back on the shelf, side by side.",
    clue: "Two cups, side by side.",
  },
]

/** The catalogue entry for a goal id, if it is a catalogue quest. */
export const catalogueQuest = (id: GoalId): CatalogueQuest | undefined => QUEST_CATALOGUE.find((q) => q.id === id)

export const questsFor = (chapter: Course): CatalogueQuest[] => QUEST_CATALOGUE.filter((q) => q.chapter === chapter)

/** The quests a ship room offers outside the chapters (the control room, the galley). */
export const questsIn = (room: Room): CatalogueQuest[] => QUEST_CATALOGUE.filter((q) => q.room === room && !q.chapter)
