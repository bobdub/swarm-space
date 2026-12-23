/**
 * What the crew say about the things you do in the world. The words are
 * written here; which of them you hear is learned (`crewMind.ts`).
 */
import type { Line } from '../crew';
import type { AboardCrewId } from './shipLayout';

export const GAME_TOPICS = ['wood', 'stone', 'water', 'forage', 'dig', 'fish', 'hens', 'cook', 'build', 'sail', 'stars', 'ghost', 'reborn'] as const;
export type GameTopic = (typeof GAME_TOPICS)[number];

const NAME: Record<AboardCrewId, string> = {
  otto: 'Captain Otto', roger: 'Roger', bob: 'Bob', robert: 'Robert', dan: 'Dan', edworthy: 'Lord Edworthy', mike: 'Mike',
};

/** Reads after "you've been", "from" and "to". */
const DOING: Record<GameTopic, string> = {
  wood: 'gathering wood', stone: 'gathering stone', water: 'fetching water', forage: 'foraging', dig: 'digging',
  fish: 'fishing', hens: 'visiting the hens', cook: 'cooking', build: 'building', sail: 'boating',
  stars: 'star spotting', ghost: 'being a ghost', reborn: 'coming back to life',
};

const FIRST: Record<AboardCrewId, Record<GameTopic, string>> = {
  otto: {
    wood: 'I heard timber. Good. A ship is mostly timber and confidence, and we were low on one of them.',
    stone: 'You’ve been at the rocks. Ballast, I call it. Everyone else calls it rocks.',
    water: 'You fetched water. Finest cargo there is. I once sailed three weeks with only soup.',
    forage: 'Provisions! Taken straight off the island. I’d have saluted, but I was asleep.',
    dig: 'You’ve been digging. If you find a chest, act surprised. I may have buried it.',
    fish: 'You landed a fish! I watched the whole fight from the porthole. I’d have lost.',
    hens: 'You’ve met the hens. Never play cards with them.',
    cook: 'I smelled that from the bridge. A crew that eats together turns up more or less together.',
    build: 'You built something! From up here it looks like a landmark. I’ve put it on the chart.',
    sail: 'You took a boat out. How was she? Don’t tell the Raven I asked.',
    stars: 'You found a star pattern. That’s navigation, that is. The rest is just steering.',
    ghost: 'You were a ghost for a bit. Happens to the best captains. We kept your bunk.',
    reborn: 'Back among the living! Permission to come aboard, granted twice.',
  },
  roger: {
    wood: 'Noted: wood gathered. The tree has been thanked on your behalf.',
    stone: 'Noted: stone gathered. Gravity remains unaffected.',
    water: 'Noted: water collected. Hydration of crew: theoretically possible.',
    forage: 'Noted: food found in the wild. Nobody had to be woken for it.',
    dig: 'Noted: one new hole. I have added it to the list of holes.',
    fish: 'Noted: fish caught. The sea has declined to comment.',
    hens: 'Noted: contact with hens. Diplomatic relations continue.',
    cook: 'Noted: hot food. This is the best entry in the log so far this week.',
    build: 'Noted: structure completed. It was not there before. Now it is.',
    sail: 'Noted: you took another vessel. I am not jealous. I am a ship’s voice.',
    stars: 'Noted: constellation identified. It has been up there waiting for someone to say so.',
    ghost: 'Noted: you were briefly a ghost. I kept talking to you in case it helped.',
    reborn: 'Noted: you have returned to life. I have moved you back to the correct column.',
  },
  bob: {
    wood: 'Why do trees fall over when you ask them that hard?',
    stone: 'Is it still a rock if you own it?',
    water: 'You touched water. On purpose. Do you need the towel? You can’t have the towel.',
    forage: 'You found food just lying about outside? Who’s in charge of outside?',
    dig: 'If you dig a hole and nobody sits in it, whose is it? Mine, I think.',
    fish: 'Did I smell a fish? I’m not asking for me. I am asking for me.',
    hens: 'I’ve looked at the hens. The hens have looked at me. We’ve left it there.',
    cook: 'Is that dinner? Did you make it warm and then just… not call me?',
    build: 'You built a thing. Has it got a warm bit? I’ll find the warm bit.',
    sail: 'You went on the water in a smaller boat. Why, when this one has cushions?',
    stars: 'You joined up some dots in the sky. Did they mind?',
    ghost: 'You were see-through. I sat where your lap would have been. It was fine.',
    reborn: 'You’re solid again. Good. Sit down. Stay there.',
  },
  robert: {
    wood: 'You turned a tree into planks-to-be. That’s transformation. That’s the hard school of magic.',
    stone: 'Stone! The slowest spell there is. Took a million years. You picked it up in one go.',
    water: 'Water carried, not spilled. I’ve seen wizards fail that exam.',
    forage: 'You asked the island for lunch and it said yes. Best spell of the day.',
    dig: 'Digging is just a teleport spell for dirt, done honestly.',
    fish: 'You pulled a fish out of the sea. I once pulled one out of a hat. It was an awful day for the hat.',
    hens: 'The hens know a word of power. It’s “bok”. Don’t tell the apprentices.',
    cook: 'Fire, food, patience. That’s alchemy, and unlike mine it can be eaten.',
    build: 'There was nothing there, then you held your nerve, and now there’s a thing. Textbook conjuring.',
    sail: 'You made the wind push a boat about. I’ve only ever got it to slam doors.',
    stars: 'You read a shape in the stars. The orb is a bit put out. That’s normally its job.',
    ghost: 'Ah, you tried the ghost spell. Very advanced. Terrible catering.',
    reborn: 'You reversed being a ghost! I’ve been trying that on a houseplant for years.',
  },
  dan: {
    wood: 'The tree gave you wood, and you gave the tree a story. It will tell the next one.',
    stone: 'You carried a stone. Now you know something the stone knows. Heavy, isn’t it?',
    water: 'Water was in the sea, then the sky, then your hands. It says hello from all three.',
    forage: 'You gathered. The bees do that too. Welcome to the job.',
    dig: 'You opened the ground a little. The worms would like to know if you’re coming back.',
    fish: 'You caught a fish. For a minute there, you were both holding the same string.',
    hens: 'The hens hum when they think nobody is listening. Same note as my flower.',
    cook: 'Fire and fish make a third thing. Supper. Two things always make a third thing.',
    build: 'You put a piece on the world that wasn’t there. The wind has to go round it now. It doesn’t mind.',
    sail: 'You went where the bees don’t go. What does the middle of the water smell like?',
    stars: 'You found a picture in the sky. Flowers do the same with bees. Hello, look here.',
    ghost: 'You were light for a while. Lighter than pollen. It’s all right to be that.',
    reborn: 'You came back. Flowers do that as well. Nobody asks them to explain.',
  },
  edworthy: {
    wood: 'I am told you have acquired timber. I shall write to the tree with my condolences.',
    stone: 'Stone, gathered by hand! My ancestors had people for that. The people were also my ancestors.',
    water: 'You fetched water. Most civilised. I shall add a small amount of it to my flask.',
    forage: 'Foraging! Like a common duke. I am impressed, and slightly peckish.',
    dig: 'You have been excavating. If you should strike a slipper, it is almost certainly mine.',
    fish: 'A fish, caught in person! I have begun a letter to it. “Dear Sir, hard luck.”',
    hens: 'You have been among the hens. Formidable creatures. One of them outranks me.',
    cook: 'A hot meal, prepared on an actual fire. I dressed for dinner just from the smell.',
    build: 'You have erected a building! I should like to open it. I have scissors. I require a ribbon.',
    sail: 'Boating! Splendid. One must always own up to the smaller vessel.',
    stars: 'You have located a constellation. I have written to it before. It is a slow correspondent.',
    ghost: 'I understand you were deceased. How trying. I postponed your invitations.',
    reborn: 'You are alive! I shall tear up the eulogy. It was mostly about slippers.',
  },
  mike: {
    wood: 'You chopped wood, dude? I got tired just hearing it.',
    stone: 'Rocks. Nice. They’re good at staying put. Respect.',
    water: 'You got water. That’s, like, the main one. Good job, seriously.',
    forage: 'You just found snacks? Outside? That’s the best news I’ve had all day.',
    dig: 'You dug a hole. Was my wallet in it? No? Cool. Worth asking.',
    fish: 'Dude, a fish! I fished once. Mostly I sat. I was really good at the sitting.',
    hens: 'The hens are chill once you stop needing anything from them.',
    cook: 'You cooked! Even one hot thing counts. That’s a whole good day right there.',
    build: 'You built that? Like, all of it? You held on till it was done. That’s the bit I find hard.',
    sail: 'You went out on a boat. I’m on a boat too. We’re basically the same guy.',
    stars: 'You looked up long enough to find a shape. That’s my kind of exercise.',
    ghost: 'You were a ghost, huh. Some days are like that. Eat something. No rush.',
    reborn: 'Hey, you’re back. Didn’t doubt it. Okay, I doubted it a bit.',
  },
};

const AGAIN: Record<AboardCrewId, (doing: string, n: number) => string> = {
  otto: (d, n) => `That makes ${n} times, ${d}. On my first ship they’d have made you captain of it.`,
  roger: (d, n) => `Tally for ${d}: ${n}. I have started a new page.`,
  bob: (d, n) => `You’ve been ${d} ${n} times. Do you get a nap after? I’d want a nap after.`,
  robert: (d, n) => `${n} times now, ${d}. Practice is just a spell with a very long incantation.`,
  dan: (d, n) => `${n} times, ${d}. A path is only a lot of footsteps that agreed.`,
  edworthy: (d, n) => `${n} occasions of ${d}. I have had to order a second ledger.`,
  mike: (d, n) => `${n} times, ${d}. Dude. You just kept starting. That’s the whole trick.`,
};

const HABIT: Record<AboardCrewId, (from: string, to: string) => string> = {
  otto: (a, b) => `I’ve read your course. After ${a}, it’s usually ${b}. Shall I mark it on the chart?`,
  roger: (a, b) => `Pattern found. ${cap(a)} is usually followed by ${b}. Next heading estimated accordingly.`,
  bob: (a, b) => `It’ll be ${b} next, won’t it? You always do that after ${a}. I watch.`,
  robert: (a, b) => `I didn’t need the orb for this one. First ${a}, then ${b}. You’re very consistent.`,
  dan: (a, b) => `First ${a}, then ${b}. You have a song, you know. That’s how it goes.`,
  edworthy: (a, b) => `I observe that ${b} tends to follow ${a}. I have pencilled it into your diary.`,
  mike: (a, b) => `So it’s ${b} next, right? It’s always ${b} after ${a}. I like that about you.`,
};

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const line = (who: AboardCrewId, text: string): Line => ({ speaker: NAME[who], text });

export const firstLine = (who: AboardCrewId, topic: GameTopic): Line => line(who, FIRST[who][topic]);
export const againLine = (who: AboardCrewId, topic: GameTopic, n: number): Line => line(who, AGAIN[who](DOING[topic], n));
export const habitLine = (who: AboardCrewId, from: GameTopic, to: GameTopic): Line => line(who, HABIT[who](DOING[from], DOING[to]));
