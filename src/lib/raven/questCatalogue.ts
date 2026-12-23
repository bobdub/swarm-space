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

/** Where the quest is offered. The control room (bridge) and galley quests belong to no chapter. */
export type Room = "tavern" | "porthole" | "bridge" | "galley"

/** The crew ids from talk.ts that give catalogue quests. Kept as a string union so this file imports no values. */
export type QuestGiverId = "otto" | "mike" | "bob" | "robert" | "edworthy" | "dan" | "roger"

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
  /** The clue or bloom it adds to the chapter (or what it changes in its room), kept for good. */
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
]

/** The catalogue entry for a goal id, if it is a catalogue quest. */
export const catalogueQuest = (id: GoalId): CatalogueQuest | undefined => QUEST_CATALOGUE.find((q) => q.id === id)

export const questsFor = (chapter: Course): CatalogueQuest[] => QUEST_CATALOGUE.filter((q) => q.chapter === chapter)

/** The quests a ship room offers outside the chapters (the control room, the galley). */
export const questsIn = (room: Room): CatalogueQuest[] => QUEST_CATALOGUE.filter((q) => q.room === room && !q.chapter)
