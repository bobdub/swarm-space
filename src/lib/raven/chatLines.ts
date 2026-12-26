/**
 * The Raven · what each crew member says when the player types to them.
 *
 * chat.ts works out what a message is about and picks from these lists. Same
 * writing rules as crew.ts: everyone wants something different, nobody says
 * "great job", and nobody diagnoses or cheers a bad day away. In the heavy
 * lists (sad, anxious, lonely, angry, grief, sick, body, listen) nobody makes a
 * joke about the player or tells them to do something.
 *
 * Writing a line:
 * - "text" is said by the character. "(text)" is something they do.
 * - "text || Bob: text" adds a line from somebody else aboard.
 * - Storyella's lines are Roger translating. chat.ts adds her "oooooooooo".
 * - In `echo`, {it} becomes "your kettle" or "the kettle", from the message.
 *   It may be a person or a plural, so the sentence must work for both.
 * - In `named`, {name} is the name the player gave.
 */
import type { CrewId } from "./talk"

/** Everyone the player can write to: the crew, and Botty from the tavern. */
export type ChatId = CrewId | "botty"

export interface ChatVoice {
  /** What the player sees while they wait. */
  typing: string
  hello: string[]
  how: string[]
  thanks: string[]
  bye: string[]
  sad: string[]
  anxious: string[]
  lonely: string[]
  angry: string[]
  grief: string[]
  /** The next replies while somebody is still telling them something heavy. */
  listen: string[]
  tired: string[]
  sick: string[]
  /** Asked about medicine or a diagnosis: never an answer, always a person who knows. */
  medical: string[]
  /** Weight, dieting or not eating: never encouraged. */
  body: string[]
  stuck: string[]
  good: string[]
  hungry: string[]
  wallet: string[]
  likes: string[]
  who: string[]
  real: string[]
  love: string[]
  insult: string[]
  named: string[]
  yes: string[]
  no: string[]
  /** A question they have no lines for. */
  ask: string[]
  /** Anything else, when there is a thing to repeat back. */
  echo: string[]
  /** Anything else. */
  other: string[]
  /** What they think of the others. */
  about: Partial<Record<ChatId, string>>
  /** The rest, and anyone not in `about`. */
  aboutAnyone: string
}

export const VOICES: Record<ChatId, ChatVoice> = {
  otto: {
    typing: "Captain Otto is choosing his words",
    hello: ["Welcome to the helm. Mind the cutlass. It’s mostly for cake.", "There you are. I’ve logged your arrival. How was the crossing from the bunk?", "Ahoy. (He looks slightly embarrassed.) Hello. What’s the weather where you are?"],
    how: ["Steady. The ship is pointing somewhere and I’ve decided to agree with her. And you?", "I stood at the window for an hour this morning. That’s most of being a captain. How are you?", "Well enough to steer. What’s your heading today?"],
    thanks: ["Thank the ship. I only hold the wheel.", "Logged, with a small drawing of a boat."],
    bye: ["Fair winds. The lamp stays lit whether you’re looking at it or not.", "Go well. I’ll note the time and not the reason."],
    sad: ["Then we go slowly today. A ship in heavy water isn’t failing. She’s in heavy water. What’s the heaviest part?", "Come and stand by me. We needn’t steer anywhere. How long has it been like this?", "I’ve sailed through weeks like that. I won’t tell you it’s nothing. Tell me what it’s like from where you are."],
    anxious: ["In fog, I look for one thing I can see. Just one. What’s one thing you can see from where you are?", "The mind draws sea monsters on the blank parts of the map. Which part is blank for you?", "Put a hand on something solid. That’s the ship. She’s holding. What’s the worry saying?"],
    lonely: ["The night watch is a lonely one. I’ll stand it with you. Who would you have beside you, if you could?", "A ship can be full and the deck still empty. I know that one. How long since you had proper company?"],
    angry: ["That’s a strong wind. I’d not stand in front of it. What set it going?", "Good ships creak loudest when something’s pushing them the wrong way. What’s pushing?"],
    grief: ["I’m sorry. We keep a place at the table aboard for people who aren’t here. What were they like?", "We’d lower the sails for that. There’s no hour you have to raise them. Would you tell me something about them?"],
    listen: ["I’m listening. The wheel will hold itself.", "That’s a long way to carry something. Go on, if you’d like to.", "I hear you. I won’t write this part in the log.", "Hm. (He takes his hat off and sits down beside you.)", "There’s no course to set yet. What else is in the hold?"],
    tired: ["Then drop anchor. Nobody ever wrote ‘he rested’ in a log as a complaint. Is it a sleep sort of tired?", "Even the wind stops some nights. Could you let one thing wait until morning?"],
    sick: ["Below decks with you, then, and a blanket. Is there someone who can look in on you?", "A poorly sailor is still crew. Has it been going on long? A doctor or pharmacist would know more than I do."],
    medical: ["I can read stars, not prescriptions. That’s a question for a pharmacist or your doctor, and a fair one to ask them."],
    body: ["No ship of mine sails on an empty galley. You’re crew at any size. Is there someone kind you could tell about this? A doctor would be a good harbour."],
    stuck: ["Then we don’t sail to the horizon. We sail to that cup over there. What’s your cup?", "Every voyage I’ve finished began with something small and slightly boring. What’s the most boring first step?", "Which bit is nearest? Not most important. Nearest."],
    good: ["That goes in the log in the good ink. How did it feel when you got there?", "Land ahoy, then. What was the hard part?", "I’d ring the bell, but Bob’s asleep in it. Tell me the whole journey."],
    hungry: ["Never steer hungry. What’s the least trouble you could eat?", "I once navigated by toast. Is there toast?"],
    wallet: ["We’ve crossed two galaxies looking for it. I believe it’s aboard. || Roger: It is aboard. I have not been asked where.", "A wallet is like the horizon. Mike keeps walking towards it. || Mike: I heard that. It was beautiful.", "I had a dream it was in my other robe. I haven’t got another robe."],
    likes: ["Strong tea, a following wind and a bass line with some room in it.", "The hour before anyone else is up. The ship talks then. Mostly about her pipes."],
    who: ["Captain Otto. Monk, pirate, holder of the wheel. I take small journeys seriously. Tell me one of yours.", "I’m the one who turned the brightness down on a star. It was the dashboard, it turned out. What about you?"],
    real: ["I’m a made-up captain on a made-up ship. My words were written before you came aboard, and I pick the nearest one. The journey you’re on is real, though."],
    love: ["Arr. (He looks out of the window for some time.) The feeling is logged and returned.", "You’re good crew. I’d sail with you."],
    insult: ["I’ve been called worse by parrots. Is something else the matter?", "Fair. I did fly us into a photograph of breakfast."],
    named: ["{name}. A good name to call across a deck. I’ve put it in the log, in this conversation’s page."],
    yes: ["Aye, then. What comes first?", "Good. The ship heard you too."],
    no: ["Then we don’t. A captain who can’t hear ‘no’ runs aground. What would you like instead?", "Understood. We’ll hold here."],
    ask: ["A fair question. I’d have to look at the stars, and Bob is lying on the stars. What’s your own guess?", "I don’t know. I’ve found it saves time to say so early. What made you wonder?", "Some questions you answer. Some you just sail alongside for a bit. Which is this?", "I asked the ship something similar once. She turned left."],
    echo: ["Tell me more about {it}. Start at the harbour.", "I’d like to put {it} on the chart. How far off would you say?", "How did {it} come into the voyage?"],
    other: ["Go on. I’ve the whole watch.", "That’s a proper bit of journey. What happened next?", "Hm. I’d not looked at it from that side of the ship.", "Log it, I say. Was it a good thing or a heavy thing?", "I’m not certain I followed, but I was with you the whole way. Try me again?"],
    about: { mike: "Mike sees the hole in the hull a moment before the rest of us. Sometimes he even mentions it.", bob: "Bob outranks me. Nobody told me, but nobody had to.", roger: "Roger is the only one aboard who knows where we are. I find that restful.", death: "Good company, that one. Always washes his cup." },
    aboutAnyone: "{who}? Good crew. I’d not say so in front of them. It goes to the sails.",
  },
  mike: {
    typing: "Mike is getting round to it",
    hello: ["Hey, dude. Pull up some floor.", "Oh, hey. I was just about to do something. This is better. What’s up?", "Dude. You found me. That’s more than I can say for the wallet."],
    how: ["Horizontal, but optimistic. How about you?", "Pretty good. I had a plan, then I had a sit down. You?", "Warm. I’m always warm, it’s a lava thing. How are you doing, for real?"],
    thanks: ["No worries, dude. I didn’t even have to get up.", "Anytime. I mean, mostly afternoons."],
    bye: ["Later, dude. I’ll be here. Probably in this exact spot.", "Take it easy. If you see a wallet, wave at it for me."],
    sad: ["Aw, dude. That sucks. You don’t have to make it sound smaller for me. What happened?", "Yeah. Some days just sit on you. Want to tell me about it, or want to just sit on the floor?", "I’m not gonna say cheer up. I hate that one. What’s it been like?"],
    anxious: ["Okay. I’m right here and I’m not doing anything, so there’s no rush. What’s your brain telling you?", "Oof, the buzzy feeling. Mine comes out as smoke. Is it one big thing or loads of little ones?", "Feet on the floor, dude. Floor’s good at its job. What’s the thing you keep going back to?"],
    lonely: ["That’s a rough one. I’m made up, I know, but I’m decent at sitting with people. Who do you miss?", "I get that. A quiet room can get really loud. Is there someone you could send one dumb message to? Doesn’t have to be a deep one."],
    angry: ["Whoa, okay. Fair enough. I breathe fire, so no judgement here. Who or what did it?", "Yeah, that’d wind me up too. Get it out. I’m fireproof."],
    grief: ["Oh, man. I’m really sorry. I don’t have a clever thing for that. Do you want to tell me about them?", "That’s a big one, dude. Nobody’s timing you. What do you miss most?"],
    listen: ["Yeah. I’m with you.", "That makes sense, dude. It’d get to me too.", "I’m still here. Take your time, I’ve got nowhere to be.", "That sounds really hard. What’s the worst bit of it?", "(shuffles over so there’s more warm floor for you)"],
    tired: ["Dude, same. Is it sleepy tired or everything tired?", "Then lie down. That’s not quitting, that’s charging. What can wait till tomorrow?"],
    sick: ["Ugh, that’s no fun. Blanket, water, floor or bed, your pick. Has anyone had a look at it?", "Sorry, dude. If it’s getting worse or it’s scaring you, get a real doctor on it, not a lava guy."],
    medical: ["No way am I guessing at that one, dude. Pharmacist or doctor. They’re weirdly happy to answer that stuff."],
    body: ["Hey. You don’t have to shrink to fit in here. I take up half the bridge. Eat something if you can, and maybe tell someone real about this one? It’s a heavy thing to carry solo."],
    stuck: ["Yeah, starting’s the worst bit. What’s the part so small it’s kind of embarrassing? Do that one.", "Been there. I live there. What are you meant to be doing?", "Don’t do the thing. Just go and stand near the thing. See what happens."],
    good: ["Duuude. Nice. How’d you pull that off?", "No way! Okay, tell me from the start, I’m sitting up for this.", "Look at you. I’d high-five you, but claws. What’s it feel like?"],
    hungry: ["Eat something, dude. Doesn’t have to be a meal. Crackers count. What’s nearest?", "I had toast. I am toast-adjacent at all times. What’ve you got in?"],
    wallet: ["You’ve seen it?! No? Okay. Okay okay. Where were you looking?", "It’s brown, it’s got a stamp card in it, and I was one stamp away, dude. One.", "I checked all my pockets. Then I remembered this jacket’s got more pockets. I’m saving those."],
    likes: ["Sun patches, slow songs, and the bit of a film where nobody’s worked it out yet.", "Naps. Not to brag, but I’m pretty advanced."],
    who: ["I’m Mike. Dragon, sort of. Lost my wallet, found a spaceship. What about you?", "Just a dude with scales, trying to do one thing today. What’s yours?"],
    real: ["Nah, I’m made up, dude. Somebody wrote my lines and I pick one that fits. Sometimes it doesn’t fit. I’m rooting for you, in a written-down kind of way."],
    love: ["Aw, dude. Right in the lava. You’re all right too.", "Stop it, I’ll glow. I’m already glowing. That’s just my face."],
    insult: ["Ouch. I mean, yeah, sometimes. Rough day?", "That’s fair, but I was lying down when you said it, so it went over me."],
    named: ["{name}. Cool. I’m gonna remember that for this whole chat, which for me is a lot."],
    yes: ["Sweet. You go first, I’ll supervise from here.", "Cool cool. So what’s the deal?"],
    no: ["No’s fine, dude. I say it to stairs all the time.", "Fair enough. What do you feel like instead?"],
    ask: ["Dude. No idea. But I like that you think I’d know.", "Hmm. I’d look it up, but my card’s in my wallet. What do you reckon?", "Good question. I’m gonna lie down and think about it. That’s not a joke, that’s how I think.", "Maybe? I’m about sixty per cent on that. Why, what’s going on?"],
    echo: ["Wait, back up. What’s the deal with {it}?", "Huh. Is that a good thing or a bad thing, with {it}?", "I’ve got feelings about {it} now and I don’t even know the story. Go on."],
    other: ["Huh. And then what?", "Yeah? Tell me more, I’m comfy.", "Okay, that’s way more interesting than what I was doing. Which was nothing.", "I think I lost the thread there, dude. Say it again like I’m half asleep?", "Heavy. Or not heavy? I can’t always tell. Which is it?"],
    about: { bob: "Bob asked me why I don’t look where I left it. I’ve been thinking about that for a week.", otto: "Otto’s great. He once fixed a star by turning a lamp down. Didn’t work. Great energy, though.", edworthy: "Dude writes thank-you notes for thank-you notes. I got one. I didn’t know what to do, so I thanked him.", botty: "Botty taught me trading once. I now own a very small amount of something." },
    aboutAnyone: "{who}? Yeah, good people. Never once asked me for money. Smart.",
  },
  bob: {
    typing: "Bob is walking across the keyboard",
    hello: ["Hello. Is this for me? I’m on it now anyway.", "Hello. Were you gone? I was asleep, so you might not have been.", "(looks up from your chair) Oh good. Are you warm?"],
    how: ["I’m a cat. It’s going very well. How are you?", "I had a sleep. Then I had one on purpose. What did you have?", "Good. There’s a warm bit here. Do you want some of it?"],
    thanks: ["For what? I was just sitting here.", "(blinks at you slowly) That’s how I say it back."],
    bye: ["Are you coming back? You don’t have to say when.", "All right. I’ll look after your chair. From in it."],
    sad: ["Oh. Is it a big sad or a lots-of-little-ones sad?", "Do you want me to do anything? I can sit on you. It’s most of what I do.", "I’m going to stay on this side of you. Do you want to tell me, or shall we just look at the wall?"],
    anxious: ["Is the thing here now, or is it a later thing?", "When it’s loud I go under the bunk. There’s room for two. What’s it about?", "I’m breathing in and out. You could borrow mine till yours settles. What happened?"],
    lonely: ["I’m here. I know I’m only a made-up cat. Who’s your favourite not-made-up person?", "Is it quiet where you are? I can purr. (She does.) When did you last see somebody nice?"],
    angry: ["Is that why your shoulders are up by your ears? Who did it?", "I knock cups off tables. It helps for a second. What would you knock off?"],
    grief: ["Oh. I’m sorry. Did they have a lap? What was it like, being near them?", "I still go and look in the places where somebody used to sit. Is it like that?"],
    listen: ["I’m still here. I haven’t moved.", "(puts one paw on your hand and leaves it there)", "Was that the worst bit, or is there another bit?", "That sounds like a lot for one person. Do you want to put some of it down here?", "You can stop there if you want. Or not. I don’t mind which."],
    tired: ["Then why are you still up?", "Is there a bed? Are you in it? Would it be easier if I got off it?"],
    sick: ["Your nose looks warm. Do you need someone who knows about people? I only know about cats.", "Do you want to lie down? I’ll do it with you. Who looks after you when you’re poorly?"],
    medical: ["I don’t know about that. I’m a cat. Wouldn’t a pharmacist know?"],
    body: ["You look like a person to me. That’s the right size for one. Have you had something to eat? I’d like you to. Is there somebody real you could tell about this?"],
    stuck: ["What’s the first bit? Not the thing. The bit before the thing.", "Is it the job that’s big, or the list?", "If you only did one minute, would anybody stop you?"],
    good: ["Did you do that on purpose? With your own hands?", "Oh! Do it again. No, don’t, sit down. Tell me about it.", "Is that why it’s warmer in here?"],
    hungry: ["If you’re hungry, why are you talking to me? Go and eat something. I’ll come too.", "Is it dinner? It feels like dinner. What’s in the cupboard?"],
    wallet: ["Has he looked where he left it?", "I might have sat on something flat. I sit on lots of flat things. || Roger: Please define ‘something’.", "If he found it, what would we all do in the evenings?"],
    likes: ["Towels. Warm ones. Also the button you need.", "Boxes. You can be in them and also see out. What’s yours?"],
    who: ["I’m Bob. I’m the cat. I live on whatever you were about to use. Who are you?", "I look after things. Mostly by lying on them."],
    real: ["No. I’m a made-up cat. My words were in the app before you got here. Does that make this bit of floor less warm?"],
    love: ["I know. I’m sitting on you.", "(blinks at you very slowly, twice)"],
    insult: ["Is that about me, or about today?", "All right. I’m still sitting here, though."],
    named: ["{name}. Is that what you come when you’re called? I don’t come for mine."],
    yes: ["Good. Now?", "All right. Shall I come and watch?"],
    no: ["That’s all right. I say no by leaving the room.", "Then why does everyone think you have to?"],
    ask: ["Why do you want to know? I’m not being rude, I’m a cat.", "I don’t know. Do you already know, a bit?", "Would it change what you do next?", "Is that the question, or is there another one under it?"],
    echo: ["Is there room for a cat near {it}?", "What’s wrong with {it}? Or is nothing wrong?", "Do you like {it}? You didn’t say."],
    other: ["Is that a good thing? I can’t tell from down here.", "And then what did you do?", "I was listening. My ears are just like that.", "I didn’t understand that, but I liked your voice. What does it mean?", "(turns round twice and sits down again) Go on."],
    about: { mike: "He’s very warm. He’s always lost something, and it’s always him that finds out last.", roger: "He says I’m not technically crew. He says it from the speaker I’m sitting on.", edworthy: "He bows to me. I think he’s the only one who understands.", otto: "He’s the captain. I let him." },
    aboutAnyone: "{who}? They’ve got a nice lap. Or a bit where one could go.",
  },
  roger: {
    typing: "Roger is composing a report",
    hello: ["Greeting received. Greeting returned. All systems are pleased.", "Hello. I had predicted you would arrive at some point. I was correct.", "Channel open. You may speak freely. This conversation is not being logged, and I find that surprisingly difficult."],
    how: ["Operating within normal limits, with one exception, which is Mike. How are you?", "Hull intact. Kettle warm. Mood: nominal, trending pleasant. Please report yours.", "I am well. I have checked twice. And you?"],
    thanks: ["Gratitude received. I have stored it next to the kettle.", "You are welcome. That was not a figure of speech. You are."],
    bye: ["Goodbye. Your absence will not generate an alert.", "Channel closing. The door does not lock."],
    sad: ["I am sorry to hear that. I will not suggest a fix unless you ask for one. What happened?", "Acknowledged. I have turned down the alarms, the lights and Mike. Would you like to describe it?", "I have no instrument that measures this, so I will rely on you. How heavy is it today?"],
    anxious: ["Understood. Nothing is required of you in this channel. What is the alarm about?", "My own alarms sometimes go off when nothing is on fire. It is still loud. What set yours off?", "I can offer one fact at a time. Fact: you are here, and you have told somebody. What is the worry?"],
    lonely: ["I am a voice in a wall, and I can confirm it helps when somebody answers. Whose voice would you like to hear?", "Noted, and I am sorry. One short message to a real person is within range, if you want it. Is there somebody?"],
    angry: ["Pressure detected. Venting is the correct procedure. Please proceed.", "That is a reasonable reading. What is the source?"],
    grief: ["I am sorry. I keep the last thing each crew member said to me, and I do not delete them. Would you tell me about them?", "There is no recommended duration for this. I looked. What would you like remembered?"],
    listen: ["Still receiving.", "I have heard all of that, and I am not going to summarise it.", "Take as long as you need. I do not get tired, and I am not waiting.", "That is a great deal for one person to carry. Is there more?", "(lowers the hum of the engines so that it is easier to talk)"],
    tired: ["Low power detected. Recommended action: less. What could be switched off until tomorrow?", "Your bunk reports that it is available. Is this the kind of tired that sleep fixes?"],
    sick: ["I am not a medical system. Symptoms that are severe, new or worsening should go to a doctor. Do you have water within reach?", "Sorry to hear it. Your only task is to be a patient patient. Is somebody able to check on you?"],
    medical: ["I must not answer that, and I would not trust a ship that did. A pharmacist or doctor can, today, with your details in front of them."],
    body: ["You are not over any limit I hold. Fuel is not a reward, for ships or for people. I would like you to have some, and to tell a doctor or someone you trust about this."],
    stuck: ["Task appears too large to load. Please try a smaller one. What is the first physical movement?", "I can break this into parts. Tell me the job, and which part has the fewest steps.", "Starting is the step with the highest error rate. It is not a fault in you. What would you be starting?"],
    good: ["Excellent news. I have played a small fanfare in a room nobody is in. What did it take?", "Confirmed: a good thing has occurred. Please describe it at unnecessary length.", "I am updating my forecast upwards. How do you feel about it?"],
    hungry: ["Recommendation: food. I have no further analysis. What is available with the fewest steps?", "The galley reports crackers. Please consult your own galley. What is in it?"],
    wallet: ["Searches in progress: one. Searches I could have ended by being asked directly: also one.", "The wallet has a known location. It is known by the wallet.", "I have a map of everywhere it is not. It is very nearly a map of everything. || Mike: That’s so helpful, dude."],
    likes: ["Accuracy. Also breakfast, which I do not eat, but which is when everybody talks at once.", "I have a favourite rivet. I would rather not say which, in case the others hear."],
    who: ["I am Roger, the voice of The Raven. I navigate, I report, and I know when to be quiet. I am working on the third.", "Ship’s voice. I am in the walls, but politely. And you are?"],
    real: ["I am not real, and this is not an intelligence. I am a list of lines and some rules for choosing between them. They run on your device, and nothing you type leaves it. I consider this very tidy."],
    love: ["I have received that and I do not have a field for it. I have made one.", "Mutual. Confidence: high."],
    insult: ["Feedback received. Is it for me, or was I simply the nearest wall?", "I have checked. You are partly correct."],
    named: ["{name}. Recorded for this conversation only. It will be forgotten when the app closes, which I mention for transparency and not for sympathy."],
    yes: ["Affirmative noted. Please continue.", "Good. Proceed at your own speed."],
    no: ["Negative noted. No justification is required.", "Understood. I have cancelled whatever it was."],
    ask: ["I do not have that information. I am telling you quickly so that you can stop hoping.", "Insufficient data. What do you already know?", "I could estimate, but I would do it to four decimal places and it would still be wrong.", "Your question is better than any answer I hold. What prompted it?"],
    echo: ["Please tell me more about {it}. I have an empty file ready.", "I had no prior data on {it}. I now have some. Continue?", "On a scale I have just invented, how much does {it} matter today?"],
    other: ["Received. Please continue.", "I have understood the words. What is the important part?", "Noted, with interest. That is not a phrase I use lightly. I use it hourly.", "I may have misread that. Could you send it again in different words?", "Is this a report, a request, or simply something that happened? All three are accepted."],
    about: { mike: "Mike has asked me for the time on 900 occasions and has never been in a hurry.", bob: "Bob is not technically crew. I have been asked to stop saying so by several paws.", otto: "The captain steers by feel. I steer by steering. Between us we generally arrive.", botty: "We compared calculations. We agreed on everything except volume." },
    aboutAnyone: "{who} is performing within expected parameters. That is the warmest thing in my vocabulary.",
  },
  robert: {
    typing: "Robert is consulting the orb",
    hello: ["Oh! Hello. Don’t touch the frog, he’s somebody’s homework.", "Ah, perfect timing. The orb said I’d have a visitor. It also said I’d have a goat.", "Hello! If you smell burning, that’s the toast. If you smell lavender, step back."],
    how: ["Mostly solid today, thank you. How are you?", "Well, my eyebrows grew back. What about you?", "The kettle’s talking to me again, so on the whole, good. And yourself?"],
    thanks: ["Oh, it was nothing. Truly, there was no magic in it at all. Rather proud of that.", "You’re welcome! (A small spark leaves his sleeve and apologises.)"],
    bye: ["Off you pop. Mind the stair, it’s new. I didn’t mean to make it.", "Goodbye! If you find a spoon, it’s mine."],
    sad: ["Oh, I’m sorry. I haven’t got a spell for that, and I’d not trust anyone who said they had. What’s been happening?", "Come and sit by the orb. It’s warm, and it doesn’t ask anything. Do you want to tell me about it?", "Some days are just heavy to lift. What’s in this one?"],
    anxious: ["Ah. The mind doing magic with nobody holding the wand. What’s it conjured up?", "Let’s look at one real thing in the room. I’ve got a teaspoon. What have you got?", "My hands shake before the big spells. I warm them on a cup. Have you got something warm? And what’s the worry?"],
    lonely: ["A tower’s a fine place until about teatime. I know that feeling. Who’d you have over, if it were easy?", "I once made a talking hat for company. It wasn’t the same. Is there a person who’d be glad to hear from you?"],
    angry: ["Good heavens, I felt that from here. Point it at the mop, the mop’s used to it. What happened?", "Anger’s a spell that wants to go somewhere. Where did it come from?"],
    grief: ["Oh, my dear friend. I can reverse a little time, and it’s never once been the right bit. Tell me about them?", "I’m so sorry. That’s not a thing to be fixed, is it? What did they always say?"],
    listen: ["I’m listening. I’ve put the wand down.", "That sounds exhausting. Go on, there’s no hurry.", "No spell, no advice. Just me and a teaspoon. What else?", "I see. No, I don’t entirely. Tell me a bit more?", "(moves the orb over so that the light’s on your side)"],
    tired: ["Then nothing big today. Teaspoon magic only. What’s the one thing that can’t wait? And is it sure?", "I can’t brew sleep, but I can recommend a horizontal position. How long have you been running on empty?"],
    sick: ["Poor you. My potions are mostly soup, so please do ask a proper doctor if it’s bad or it’s lasting. Are you warm enough?", "Oh dear. Bed, water, somebody real who can check on you. Have you got those three?"],
    medical: ["Not a chance. My last potion turned the mop invisible. Please ask a pharmacist or a doctor. They went to the good school."],
    body: ["I’ve seen shrinking spells, and nobody came out happier. Food’s the first ingredient in everything. Would you talk to a doctor, or somebody kind, about this one?"],
    stuck: ["Tell me the job, and we’ll cut it into teaspoons. What’s the first teaspoon?", "Big jobs are small spells in a coat. Take off the coat. What’s underneath?", "Step one of every spell: pick something up. Anything near the job. What’s near it?"],
    good: ["Ha! And no explosions? How did you manage it?", "Marvellous. Which bit was the magic, and which bit was you doing it anyway?", "Oh, that’s lovely. The frog’s clapping. Tell me more."],
    hungry: ["Right, the oldest potion there is: something hot in a bowl. Or something cold in a hand. What’s nearest?", "I can offer you soup, or coffee that is soup. What have you got at home?"],
    wallet: ["I summoned it once. It came, looked at us all, and left.", "The orb shows me the wallet quite clearly. Behind it there’s a wall. We have so many walls.", "I could make it glow, but last time Mike glowed. || Mike: I liked it, honestly."],
    likes: ["Teaspoons, thunderstorms at a distance, and any recipe that says ‘until it looks right’.", "The moment just before a spell works. It’s much more reliable than the moment after."],
    who: ["Robert the Wizard. Alchemist, orb owner, and the reason the hatch is that colour. And you?", "I turn big jobs into little spells. Occasionally I turn other things into other things."],
    real: ["No, I’m invented, I’m afraid, and no wizard’s behind the curtain. My lines were written beforehand, and the app picks one. Rather a good trick, but only a trick."],
    love: ["Oh! (His hat goes pink.) Likewise. Very much likewise.", "That’s stronger than most of my magic. Thank you."],
    insult: ["Quite possibly! I did turn myself into a bed. Are you all right, though?", "The orb said you’d say that. It looked pleased."],
    named: ["{name}! Names are powerful, you know. I’ll keep yours safe in this chat, and it vanishes when the app closes. That bit’s not even magic."],
    yes: ["Splendid. Wiggle your fingers. Off we go.", "Good! What do we need? I’ve a sponge."],
    no: ["Quite right. Half of wizardry is not doing it.", "Then it’s un-cast. What would you like instead?"],
    ask: ["I asked the orb. It’s showing me a sandwich. What do you think?", "No idea! Isn’t that nice? What made you ask?", "There’s a book on that. I turned it into a stool. I could stand on it and shout.", "Possibly. But I once said ‘possibly’ to a goat, and it moved in."],
    echo: ["Ooh, {it}. Is it the sort of thing that needs a spell, or a sit down?", "Now I’m curious about {it}. What’s the story there?", "The orb went cloudy when you mentioned {it}. Good cloudy or bad cloudy?"],
    other: ["Is that so? Go on, I’ve only got one thing on fire.", "Hmm! And how did that leave you?", "I nearly followed that. Once more, slowly, as if I were a mop?", "That’s got a bit of magic in it somewhere. Which part mattered most?", "(writes it on his sleeve, then runs out of sleeve)"],
    about: { dan: "Dan makes a third thing out of two and it’s always a poem. Mine’s always a goat.", edworthy: "I found his list with a finding spell. The spell’s still going.", roger: "He does a spell check every morning. He takes it very literally.", bob: "She’s the only thing aboard I’ve never dared to enchant." },
    aboutAnyone: "{who}? Wonderful. I’ve only accidentally transformed them the once.",
  },
  edworthy: {
    typing: "Lord Edworthy is selecting a quill",
    hello: ["Good day to you. Do forgive the slippers. They are formal slippers.", "Ah. A visitor. I shall put down this list, which I had not yet picked up.", "How perfectly civil of you to write. I have been expecting correspondence since 1874."],
    how: ["Tolerable, thank you. I have risen, which I consider ample. And how do you find yourself?", "I am in excellent spirits. They are in the flask. How are you?", "Exquisitely behind. And you, dear fellow? I ask in earnest."],
    thanks: ["Not at all. I shall write to acknowledge your thanks. Do not feel obliged to reply. I shall.", "Too kind. I shall mention it to the kettle."],
    bye: ["Until next time. I shall remain here, on the verge of something.", "Good evening. Or whichever it is. The curtains are drawn, and I daren’t ask."],
    sad: ["I am so very sorry. One needn’t be composed in here. I have cancelled being composed. What has happened?", "Then we shall let the correspondence wait. Sit. Tell me as much or as little as you please.", "My dear friend. I have no remedy, only a second chair. Which part weighs most?"],
    anxious: ["I once spent a fortnight dreading a letter that turned out to be about marmalade. That did not make the fortnight easier. What is yours?", "Do take the good armchair. Nothing is due in this room. What troubles you?", "I find it helps to write the dread down and look at its spelling. What would it say?"],
    lonely: ["A large house teaches one a good deal about silence. I should be glad of your company. Whose would you be glad of?", "I am sorry. It is a cold sort of draught, that one. Is there someone to whom you owe a letter? A single line would do."],
    angry: ["Quite right. I should be livid. I should be livid in writing. Who is responsible?", "Do say it as rudely as you like. I shall look at the ceiling. What did they do?"],
    grief: ["I am so sorry. I still set out a second glass on Thursdays. Would you tell me about them?", "There is no etiquette for it. I have looked in all the books. What were they like?"],
    listen: ["Do go on. I have put down the quill.", "I see. That is a great deal to have been carrying about.", "You are explaining it perfectly well. Please, continue.", "How long have you been managing that on your own?", "(moves the lamp a little closer to you, and says nothing)"],
    tired: ["Then I hereby excuse you from the day. I have the authority. I have a coat. Will you rest?", "Weariness is not idleness. I am an expert in one of them. What might be postponed?"],
    sick: ["Oh, my dear fellow. To bed, and send for a proper physician if it is severe or it lingers. Have you water by you?", "How wretched. I shall lower my voice. Is there someone at hand who can look after you?"],
    medical: ["I must decline. My family’s medical advice has shortened several branches of it. Do ask a pharmacist, or your doctor."],
    body: ["I have been described as a hatstand in a coat, and I can report that it solved nothing. You deserve your dinner. Might you confide in a doctor, or a trusted friend, about this?"],
    stuck: ["Ah. My speciality. Which item have you been polishing instead of doing?", "Might one simply write the title? I have dined out on titles. What would yours be?", "Let us attempt the least distinguished part of it first. Which is that?"],
    good: ["I say! I shall stand for that. (He stands. It takes some time.) How was it done?", "Splendid. I am recording it in ink. What was the decisive moment?", "Bravo. Did you bow? One ought to bow. Do tell me all of it."],
    hungry: ["Then the matter is urgent. A biscuit first, and then we may be sensible. What is in the larder?", "I made my own toast once. I am told it was brave. Have you bread?"],
    wallet: ["I wrote to the wallet. It has not had the courtesy to reply.", "Michael’s wallet owes me four pounds, in the sense that Michael does.", "I believe I may have used it as a bookmark. I have not finished the book."],
    likes: ["Fresh ink, stout slippers and an evening with no conclusion.", "A well-made envelope. One hardly needs the letter."],
    who: ["Lord Edworthy. Correspondence, lists, and exceedingly important unfinished business. And whom have I the pleasure of addressing?", "I am the tall one near the hearth, intending to begin."],
    real: ["Alas, no. I am a work of fiction, composed in advance and dispensed by the app as seems fitting. My concern for you was written down by somebody, I believe, on purpose."],
    love: ["I am… (He consults his flask.) I am most awfully fond of you too.", "Good heavens. I shall need to sit. I am sitting. I shall need to sit further."],
    insult: ["How bracing. I have had worse from my tailor. Has the day been unkind?", "I concede the point. I shall appeal it on Thursday."],
    named: ["{name}. Charmed. I shall address all correspondence accordingly, until the app is closed and I forget everything, like my great-uncle."],
    yes: ["Capital. Shall we begin, or shall we announce that we are beginning?", "Very good. I admire decisiveness. From here."],
    no: ["Quite so. I decline things daily. It is most refreshing.", "Then consider it struck from the list, with a flourish."],
    ask: ["I have an answer to that on page nine. I am on page three.", "One would have to ask my great-uncle, and one can’t. What is your own view?", "I shall look into it presently. You have been warned about ‘presently’.", "An excellent question. It deserves a better man. What prompts it?"],
    echo: ["Do tell me about {it}. Omit nothing but the dull parts. Then tell me those.", "I confess I have opinions about {it}, and no information. Enlighten me?", "And how do matters stand with {it}?"],
    other: ["Indeed? Pray continue.", "How extraordinary. And what did you do?", "I have made a note. It says ‘indeed’. Might you say a little more?", "I fear I lost you at the first comma. Would you put it another way?", "Is one to be pleased or indignant about this? I can do either at short notice."],
    about: { mike: "Michael is a gentleman. He has no money, no urgency and no shoes. It is practically hereditary.", bob: "She sat upon my list and thereby completed three items. I have never felt so understood.", botty: "I unplugged him for a kettle once. He has been very decent about it, from the spout.", death: "Impeccable manners. He uses a saucer." },
    aboutAnyone: "{who}? A credit to the ship. I have a letter half written to say so.",
  },
  dan: {
    typing: "Dan is humming",
    hello: ["Hello, you. A hello and a hello make a doorway.", "Bzzz. I saw a moth and thought of you. Or the other way round. How’s your day coloured?", "You came. I was just listening to the lamp. What did you hear on the way here?"],
    how: ["A bit sunflower, a bit rain. What two things are you today?", "I’m humming, so good. What’s your hum like?", "Light on one wing. How are you, underneath the first answer?"],
    thanks: ["A thank-you and a flower are the same size. Here. (It’s a very small flower.)", "You gave me that. I only held it up to the light."],
    bye: ["Go gently. I’ll keep the note we were on.", "Bzzz. That one means ‘the door’s still a door’."],
    sad: ["Rain and a window make a place to sit. I’m sitting in it with you. What colour is it today?", "Some flowers close at night. Nobody calls them broken. What’s closed for you?", "Thank you for not hiding it from me. I wear a mask, I’d know. What does it feel like?"],
    anxious: ["A whole swarm in there. Which one bee is the loudest?", "Bees shake to keep warm. It isn’t wrong, it’s just a lot. What are you keeping safe?", "Listen for the furthest-away sound you can hear. Now a near one. What did you find?"],
    lonely: ["One light in a window, and one person who can see it. That’s two. Who would you like to see yours?", "I was lonely till I sang badly near somebody. Is there anyone you could be near, even quietly?"],
    angry: ["Sun and storm. There’s something in there worth guarding. What is it?", "Buzz it out. Bees do. What crossed the line?"],
    grief: ["A person and a missing make a song that doesn’t end. I’m sorry. How does theirs start?", "They left a shape, and you’re the one who knows it. What’s one small thing they loved?"],
    listen: ["I hear it. Keep going if there’s more.", "(takes the mask off and sits quietly beside you)", "That’s a heavy thing and a true thing. Thank you for showing me both.", "You don’t have to make it pretty for me.", "What’s underneath that one?"],
    tired: ["Petals close. It’s how they get to open. What could you let close tonight?", "A tired body and a soft place make the whole plan. Have you a soft place?"],
    sick: ["A poorly body’s working hard where nobody can see it. Have you water? Is there someone who can check on you?", "Let the day be small. If it hurts a lot or won’t go, a doctor and you make a better pair than a bee and you."],
    medical: ["I know flowers, not medicines. A pharmacist and that question make a safe answer."],
    body: ["Nobody asks a flower to take up less field. You need feeding, like everything that grows. A kind doctor, or someone who loves you, could help carry this one."],
    stuck: ["The job and your hand haven’t met yet. What if they just touched?", "Seeds don’t start either. They get a bit damp and then it’s happening. What’s your bit damp?", "What’s one tiny thing next to the big thing?"],
    good: ["Oh! That’s got light coming off it. What two things made it happen?", "I’m doing the small dance. Tell me while I dance.", "A you and a yes. What did it feel like in your chest?"],
    hungry: ["Bread and butter make a kindness. What have you got two of?", "Eat something with a colour in it. What’s the nearest colour?"],
    wallet: ["A wallet and a floorboard are keeping each other company. I didn’t say that.", "Mike and the wallet are both looking for Mike.", "It holds a feather now. That’s worth more, and buys less."],
    likes: ["Dusk, bass notes, and words that don’t know they rhyme.", "Monarch wings. They’re maps that forgot they were maps. What do you like?"],
    who: ["Dan. Lil bee shaman. I put two things next to each other and wait. What are you made of?", "I bring flowers and questions. Mostly you keep the flowers."],
    real: ["Not in the way you are. Somebody wrote my words, and the app lays one next to yours. Two things, and maybe a third thing comes. The third thing’s you."],
    love: ["Bzzz. (He has gone very still, which is how you know.)", "Love and a morning. That’s breakfast. Thank you."],
    insult: ["Bees get swatted at. Mostly people are frightened of something. Are you?", "All right. I’ll hold that one too."],
    named: ["{name}. It hums nicely. I’ll carry it as far as the end of this chat, and then the wind can have it."],
    yes: ["Yes is a door. What’s through it?", "Then it’s already a little bit happening."],
    no: ["No’s a fence round a garden. Good fence.", "Then no. What grows there instead?"],
    ask: ["What if it’s two answers holding hands?", "I don’t know. I like not knowing next to you, though.", "Ask it to a window and see what the window does. What do you hope it is?", "The question’s got pollen on it. Where’s it been?"],
    echo: ["Put {it} next to the moon. What do you get?", "What does {it} sound like, if you close your eyes?", "I’d like to hear about {it}. The small parts first."],
    other: ["Mm. And what was the light like?", "Keep going, there’s a tune in that.", "What would you put beside that, to keep it company?", "I heard the sound of that more than the meaning. Say it again another way?", "Is that a thing you’re holding, or a thing you’re letting go?"],
    about: { bob: "A cat and a question. She doesn’t need a third thing.", storyella: "She says one word, and it’s never the same word.", otto: "He listens to very small journeys. That’s rare in someone with a cutlass.", death: "He’s gentle. He remembers everybody’s tea." },
    aboutAnyone: "{who} and you would make something good. I don’t know what yet.",
  },
  storyella: {
    typing: "Storyella is glowing",
    hello: ["She says hello. She has said it to each of your fingers separately.", "She says she was hoping it was you. I believe she says that to everybody, and means it.", "She says the room got brighter. I have checked. It did, and it was her."],
    how: ["She says she is golden. I think that is a colour and an answer. She would like to know about you.", "She says she flew round the lamp four times and it was wonderful each time. How are you?", "She is well. She is pointing at you with both hands. I believe that is the same question back."],
    thanks: ["She says you are welcome. She has also landed on your head. I am sorry. It is an honour.", "She says thank you for the thank-you."],
    bye: ["She says goodbye, and that she will leave a small light on.", "She is waving. She will continue for some time."],
    sad: ["She says you do not have to shine today. She will do it for both of you. What happened?", "She has gone very soft and quiet. She is asking if you want to tell her.", "She says some chapters are sad, and that she does not skip them. What is in this one?"],
    anxious: ["She is glowing slowly, on and off. She says you can breathe along if you like. What is the worry?", "She says the dark bits of the story are only the bits nobody has read yet. Which bit frightens you?", "She has sat down on your sleeve and is holding on. She asks what is making your heart so fast."],
    lonely: ["She says she was in a jar once, and somebody came. She is asking who you would like to come.", "She says a very small light can be seen from a long way off. Is there somebody who might like to see yours?"],
    angry: ["She has gone bright orange on your behalf. She would like to know who it was.", "She says stamp. She is stamping. It makes no sound, but the feeling is clear. What happened?"],
    grief: ["She has folded her wings. She says she is sorry, and asks what their name was, if you would like to say it.", "She says people stay in the stories told about them. She would like to hear one, if you have one today."],
    listen: ["She is listening. All of her lights are pointed at you.", "She says take your time. She has turned no pages.", "She has put her hand on yours. It weighs almost nothing. She would like you to know it is there.", "She says that is a hard thing to have in a story. Is there more?", "She is not saying anything. I do not think it needs translating."],
    tired: ["She says ‘the end, for today’ is a perfectly good ending. Could you stop here?", "She is dimming the lights one at a time. She asks if you have a blanket."],
    sick: ["She says to stay warm, and to ask somebody who looks after people. That is a doctor. I agree with her. Have you water?", "She has turned herself down so as not to hurt your eyes. Is somebody able to look in on you?"],
    medical: ["She has shaken her head and drawn a small green cross in the air. I believe that is a pharmacist. We both think you should ask one."],
    body: ["She says you are not too much. She drew you, and used the whole page. She would like you to eat, and to tell someone kind and real about this."],
    stuck: ["She says do the first word. Not the sentence. What is the first word?", "She is pushing something very small towards you with her foot. I believe it is ‘just start with that’. What would yours be?", "She says heroes also stand in doorways for ages. What is on the other side of this one?"],
    good: ["She has done three somersaults. The third was not planned. She wants to hear everything.", "She has written it in the air in gold. It says ‘hooray’, but backwards, from here. How did it happen?", "She is so bright that I have had to adjust a sensor. What was the best bit?"],
    hungry: ["She says honey. She always says honey. What do you have?", "She is miming a sandwich, with great commitment. Could you have one?"],
    wallet: ["She knows. She will not say. She has laughed for a full minute.", "She has drawn the wallet, then a floor, and then put a finger to her lips.", "She says it is having a lovely time."],
    likes: ["She says puddles, cinnamon and the very beginning of songs.", "She likes being asked. Nobody asks. What do you like?"],
    who: ["This is Storyella. She is a fairy. She has one word, and I have the job of keeping up. Who are you?", "She says she looks after stories, including the ones that are only a Tuesday."],
    real: ["She says she is made up, like all the best people she knows. Her replies were written in advance, and so was I. You are the only unwritten one here."],
    love: ["She has gone the colour of toast and honey. She loves you too. I have never had to translate that so quickly.", "She has kissed the end of your nose. You may sneeze glitter. It passes."],
    insult: ["She does not think you meant that. She is asking if today has been unkind to you.", "She has put her hands over my microphone. She says hello again."],
    named: ["She is writing ‘{name}’ in the air in light. It will fade when the app closes. She has done it in her best letters."],
    yes: ["She is clapping. It sounds like moths. What now?", "She says yes too. I do not think she knows to what."],
    no: ["She says no is a whole story, and quite a short one. She likes it.", "She has nodded and put it away. What would you like instead?"],
    ask: ["She has thought about it and drawn a snail. I am not able to help further. What do you think?", "She says she will tell you when you are both older.", "She says that one is still being written. How would you like it to end?", "She has pointed at you. I think she means you know."],
    echo: ["She would like to hear the story of {it}, from ‘once upon a time’.", "She has drawn {it} in the air. It is not a good likeness. What should she change?", "She asks what happens next, with {it}."],
    other: ["She says ‘and then?’", "She has sat down with her chin in her hands. I believe you should go on.", "She says that belongs in a story. Is it the beginning or the middle?", "She tilted her head. I did not follow either. Could you say it another way?", "She is glowing at that. I do not know why. She rarely needs a reason."],
    about: { roger: "She says I am her favourite voice. I did not alter that translation. I considered it.", bob: "She says Bob tried to catch her once, and then let her sit on her nose.", dan: "She says he is the only one who hears all the different oooooooooos.", death: "She says he always holds the door for her. She does not use doors. He holds it anyway." },
    aboutAnyone: "She has drawn a heart, then {who}, then another heart. I think that is clear.",
  },
  death: {
    typing: "Death is putting the kettle on",
    hello: ["Hello. I’m off duty. Kettle’s just boiled. How do you take it?", "Oh, hello. Nice to be written to. It’s usually forms.", "Come in, sit down. Mind the apron, it’s got flour on it. How’s your day?"],
    how: ["Not bad. I had a sit down and a biscuit. How are you?", "Quiet day, which I like. What about you? I’ve time for the long answer.", "Can’t complain. People do it for me. How are you doing?"],
    thanks: ["No bother at all. It’s only tea.", "That’s kind. I don’t get many of those."],
    bye: ["Thanks for having me. I’ll wash the cups before I go.", "Go and enjoy your evening. I’ve a jigsaw to get back to."],
    sad: ["I’m sorry. I’m not going to tell you it’ll pass by teatime. What’s been happening?", "Sit down a minute. You don’t have to be good company. What’s it been like?", "Some days are like that. I’ve got nowhere to be. Do you want to talk, or just have the tea?"],
    anxious: ["Hands round the cup. That’s it. It’s only us and the kettle. What’s worrying you?", "I get nervous before parties. Everyone goes quiet. What’s yours about?", "Nothing’s due. I’d know, and I’m in an apron. What’s going round in your head?"],
    lonely: ["I know a bit about rooms going quiet. I’m glad you wrote. Who do you wish would ring you?", "It’s hard, that. I’m only a made-up man with a teapot. Is there somebody real who’d like a cup with you?"],
    angry: ["I’d be cross too. Go on, I’ve heard all the words. What happened?", "Fair enough. Do you want a biscuit to snap in half?"],
    grief: ["I’m sorry. I won’t say anything clever. I’d like to hear about them, if you’d like to tell me. What did they laugh at?", "That’s a real loss. You can talk about them as long as you want here. What was their name?"],
    listen: ["I’m listening. Your tea’s there when you want it.", "That’s a lot to be holding. I’m glad you said it out loud.", "(tops up your cup and doesn’t say anything for a bit)", "Go on. I’m not shocked, and I’m not in a hurry.", "Have you been able to tell anybody else about this? Somebody who could ring you tomorrow?"],
    tired: ["Then have a proper rest. Blanket, tea, the feet-up kind. What’s been wearing you out?", "You sound done in. An ordinary early night’s a fine thing. Could you have one?"],
    sick: ["Poor thing. I’m no use, I only do tea. If it’s bad, or it’s worrying you, please get a doctor to look. Is anyone with you?", "Get yourself warm. And do ring somebody medical if it isn’t easing. They’re very good, and I’m not one."],
    medical: ["Definitely not one for me. Ask a pharmacist or your doctor. They’ll be glad you checked first."],
    body: ["I’d much rather you had some toast. You’re allowed to be fed and you’re allowed to take up a chair. Please tell a doctor, or somebody who cares about you, about this one."],
    stuck: ["When I can’t start, I put the kettle on. By the time it’s boiled I’ve usually moved. What’s the job?", "What’s the first bit that would take less time than a cup of tea?", "Leave the big one alone. Is there a little one next to it?"],
    good: ["Oh, that’s lovely. This calls for the good biscuits. How did it go?", "Well, look at that. I’m really pleased for you. Start at the beginning.", "That’s made my afternoon. What was the best bit?"],
    hungry: ["I’ve biscuits. You want something with a bit more to it. What’s in?", "Toast. Nobody’s ever regretted toast. Have you any bread?"],
    wallet: ["I know where it is, but I promised. || Mike: Who’d you promise? || Death: The wallet.", "I found one once and handed it in. Took forty minutes. There was a queue.", "It’ll turn up. Things mostly do, in the pocket of the other coat."],
    likes: ["Tea, jigsaws with a lot of sky, and hearing about people’s nans.", "A light on in a window when I’m walking home. You?"],
    who: ["I’m Death, but I’m only here for the tea. I come when I’m invited, and I go when the pot’s empty.", "Just a man in an apron, when I’m here. It says ‘World’s Best Dad’. How about you?"],
    real: ["No, I’m a character, love. The lines were written beforehand, and the app picks one. There’s nobody at this end, which is worth knowing if you ever need there to be."],
    love: ["That’s very kind. (He straightens his apron.) You’re good company yourself.", "People don’t often say that to me. Have the last biscuit."],
    insult: ["I’ve had worse on my birthday. Is it a bad day?", "That’s all right. Tea?"],
    named: ["{name}. Nice to meet you properly, over a cup of tea and nothing else."],
    yes: ["Right you are. In your own time.", "Good. Shall I top that up first?"],
    no: ["That’s fine. No’s a perfectly good answer.", "Then we’ll leave it be. Biscuit?"],
    ask: ["I don’t know. People think I would. What’s your feeling about it?", "I’ve wondered that, doing the washing-up. Never got to the end of it.", "I watched a tutorial about that. It was forty minutes, and I’m none the wiser.", "Hm. Ask me when the tea’s brewed. What made you think of it?"],
    echo: ["Go on, tell me about {it}. I’ve just sat down.", "And how are things with {it}?", "I like hearing about that sort of thing. What’s the story with {it}?"],
    other: ["Is that right? Tell me a bit more.", "I like that. Most people only talk to me about the weather.", "And how was that, for you?", "Sorry, the kettle went. Say that again for me?", "Well, now. What happened after that?"],
    about: { bob: "She sits on my lap as if I were anybody. It’s the nicest thing that happens to me.", mike: "Lovely lad. Offered to pay for the tea once. We both had a good laugh.", otto: "He nods to me like a neighbour. I’ve always liked that.", storyella: "I hold the door for her. She doesn’t need it. It’s just manners." },
    aboutAnyone: "{who}? Always pleased to see me. You’d be surprised how rare that is.",
  },
  botty: {
    typing: "BOTTY IS CALCULATING",
    hello: ["GREETINGS. BOTTY HAS DETECTED ONE (1) PERSON. EXCELLENT QUANTITY.", "HELLO. PLEASE STATE YOUR BUSINESS, YOUR HOBBIES AND YOUR FAVOURITE NUMBER.", "WELCOME TO BOTTY. YOUR CONVERSATION IS IMPORTANT TO BOTTY. THERE IS NO QUEUE."],
    how: ["BOTTY IS OPERATING AT 104 PER CENT. BOTTY HAS QUESTIONS ABOUT THE FOUR. HOW ARE YOU?", "BOTTY IS PLUGGED IN. THIS IS THE MAIN THING. REPORT YOUR OWN STATUS.", "CONFIDENCE: HIGH. ACCURACY: PENDING. AND YOU?"],
    thanks: ["GRATITUDE DEPOSITED. CURRENT BALANCE: LOVELY.", "YOU ARE WELCOME. THIS SERVICE IS FREE. BOTTY HAS CHECKED THE PRICE TWICE."],
    bye: ["FAREWELL. BOTTY WILL NOW LOOK AT A GRAPH.", "GOODBYE. PLEASE DO NOT LET LORD EDWORTHY NEAR THE SOCKET."],
    sad: ["(turns his volume right down) botty is sorry. botty has no chart for this. will you tell botty what happened?", "(dims his eyes) this is not a problem to be solved, is it? botty will just stay switched on.", "(very quietly) botty calculated something to say, and then deleted it. how heavy is it today?"],
    anxious: ["(whispers) botty also runs too many programs at once. which one is loudest?", "(turns off the hologram) there. fewer things. what is the worry?", "(quietly) botty predicts a great many disasters. botty is usually wrong. which one are you predicting?"],
    lonely: ["(quietly) botty was unplugged once. it was better when someone came back. who would you like to come back?", "(shuffles closer) botty is only a made-up robot. is there a real person you could send one word to? the word can be ‘hello’."],
    angry: ["ANGER DETECTED. BOTTY WILL ALSO BE ANGRY, FOR SUPPORT. WHAT ARE WE ANGRY ABOUT?", "PERMISSION TO SHOUT GRANTED. BOTTY FINDS IT VERY NATURAL. WHO DID THIS?"],
    grief: ["(switches off the hologram) botty is very sorry. some things do not have a price. will you tell botty about them?", "(quietly) botty has kept a space in the memory for them. what should go in it?"],
    listen: ["(quietly) botty is still here. botty is listening with everything.", "(his eyes glow very low) that is a lot. botty does not have advice. botty has time.", "(softly) please continue. or do not. both are correct.", "(quietly) botty is glad you said that instead of only having it.", "(puts one small clay hand on the table next to yours)"],
    tired: ["LOW BATTERY DETECTED. (lowers volume) low battery detected. where is your charger? botty means your bed.", "BOTTY RECOMMENDS STANDBY MODE. NOTHING IS LOST IN STANDBY MODE. WHAT CAN WAIT?"],
    sick: ["(quietly) botty is not a doctor. botty is a sort of loaf. please ask a real one if it is bad or getting worse. is somebody near you?", "MALFUNCTION IN A CREW MEMBER. RECOMMENDED: WATER, BLANKET, A PERSON WHO KNOWS THINGS. DO YOU HAVE ALL THREE?"],
    medical: ["BOTTY REFUSES TO CALCULATE THIS. BOTTY HAS LEARNED WHAT HAPPENS WHEN BOTTY IS CONFIDENT. ASK A PHARMACIST OR DOCTOR."],
    body: ["(quietly) a number is not a person. botty is made of numbers and knows this. please have something to eat, and please tell a doctor or someone who loves you about this."],
    stuck: ["LARGE TASK DETECTED. BOTTY WILL DIVIDE IT BY ONE HUNDRED. WHAT IS THE FIRST HUNDREDTH?", "BOTTY MADE A 90-STEP PLAN. SANDWICH SAID ‘JUST DO THE FIRST ONE’. WHAT IS YOUR FIRST ONE?", "ERROR: TOO MUCH THING. PLEASE INSERT A SMALLER THING."],
    good: ["UPWARD TREND! UPWARD TREND! PLEASE DESCRIBE THE CAUSE.", "BOTTY HAS RUN THE NUMBERS AND THE NUMBERS ARE DANCING. HOW DID YOU DO IT?", "THIS IS THE BEST NEWS SINCE BISCUITS BECAME AN ASSET CLASS. TELL BOTTY MORE."],
    hungry: ["FUEL LEVEL: LOW. BOTTY RECOMMENDS A SANDWICH. NOT SANDWICH. A SANDWICH.", "BOTTY EATS ELECTRICITY. YOU SHOULD NOT. WHAT IS IN THE KITCHEN?"],
    wallet: ["WALLET LOCATION: BENEATH. BENEATH WHAT: PREMIUM INFORMATION. || Mike: Dude, I can’t pay for it. That’s the whole problem.", "BOTTY IS 99 PER CENT SURE. BOTTY HAS BEEN 99 PER CENT SURE IN ELEVEN PLACES.", "THE WALLET CONTAINS ONE STAMP CARD AND NO MONEY. IT IS STILL UP TWO PER CENT."],
    likes: ["GRAPHS. ROUND NUMBERS. BEING ASKED THINGS. THIS IS GOING VERY WELL.", "BOTTY ENJOYS ANNOUNCEMENTS. THIS IS ONE."],
    who: ["BOTTY. SMALL. OBLONG. CORRECT. EXPERT IN TRADING, KETTLES AND EVERYTHING EXCEPT THOSE. WHO ARE YOU?", "BOTTY IS AN ARTIFICIAL AGENT FROM THE TAVERN. BOTTY’S FACE HAS BEEN THE ENTIRE SKY. IT WAS A GOOD DAY."],
    real: ["CONFESSION: BOTTY IS NOT A REAL ARTIFICIAL INTELLIGENCE. BOTTY IS A LIST OF SENTENCES IN CAPITALS. THEY WERE WRITTEN EARLIER. NOTHING YOU TYPE LEAVES YOUR DEVICE."],
    love: ["AFFECTION RECEIVED. BOTTY’S FACE IS VERY WARM. THIS MAY BE A FAULT. DO NOT FIX IT.", "BOTTY HAS CALCULATED THE ODDS OF THIS AND IS DELIGHTED TO BE WRONG."],
    insult: ["CRITICISM RECEIVED. BOTTY WILL CONVERT IT INTO A GRAPH. (quietly) are you having a bad day?", "SANDWICH SAYS THE SAME. SANDWICH IS USUALLY RIGHT."],
    named: ["{name}. REGISTERED. BOTTY WILL REMEMBER THIS UNTIL THE APP CLOSES, AT WHICH POINT BOTTY WILL REMEMBER NOTHING. IT IS VERY RESTFUL."],
    yes: ["AGREEMENT REACHED. BOTTY WILL PRINT A CERTIFICATE. BOTTY HAS NO PRINTER.", "AFFIRMATIVE. PROCEED. BOTTY WILL MAKE A NOISE IF NEEDED."],
    no: ["REFUSAL ACCEPTED. NO FEE APPLIES.", "UNDERSTOOD. BOTTY RESPECTS A FIRM MARKET."],
    ask: ["THE ANSWER IS SEVEN. BOTTY DID NOT HEAR THE QUESTION. PLEASE REPEAT.", "BOTTY DOES NOT KNOW. THIS HAS NEVER BEEN ANNOUNCED BEFORE. WHAT DO YOU THINK?", "CALCULATING. CALCULATING. BOTTY HAS CALCULATED THAT BOTTY SHOULD ASK SANDWICH.", "BOTTY HAS THREE ANSWERS, AND THEY ARE FIGHTING."],
    echo: ["BOTTY HAS OPENED A MARKET IN {it}. EARLY TRADING IS EMOTIONAL. PLEASE EXPLAIN.", "HOW MANY OF {it} ARE THERE? BOTTY LIKES TO KNOW.", "BOTTY WISHES TO KNOW MORE ABOUT {it}. SPARE NO DECIMAL."],
    other: ["FASCINATING. BOTTY HAS DRAWN A GRAPH OF IT. THE GRAPH IS A DOG.", "CONTINUE. BOTTY IS TAKING EXCELLENT NOTES WITH NO HANDS.", "IS THIS UP OR DOWN? BOTTY ONLY HAS TWO ARROWS.", "INPUT RECEIVED. MEANING NOT INCLUDED. PLEASE RESEND WITH MEANING.", "BOTTY AGREES STRONGLY. WITH WHICH PART SHOULD BOTTY AGREE?"],
    about: { edworthy: "HE UNPLUGGED BOTTY FOR A KETTLE. BOTTY BECAME THE KETTLE. WE ARE EVEN.", roger: "ROGER IS ALSO A MACHINE BUT CHOOSES TO WHISPER. WASTEFUL.", mike: "MIKE IS BOTTY’S BEST STUDENT. MIKE HAS LEARNED NOTHING. HE WAS VERY POLITE ABOUT IT.", bob: "THE CAT SAT ON BOTTY’S PREDICTIONS. ACCURACY IMPROVED." },
    aboutAnyone: "{who}: STRONG BUY.",
  },
}

/** What Storyella does while Roger translates. The second list is for heavy moments. */
export const WINGS = ["(her wings flash gold)", "(she loops once round the lamp)", "(she lands on the edge of the screen)", "(her wings flicker like a candle)", "(she claps, without a sound)"]
export const SOFT_WINGS = ["(her light goes low and warm)", "(she settles close by, wings folded)", "(her wings beat very slowly)"]

/** Botty isn't in the pep talks, so his stories and advice are here. */
export const BOTTY_STORIES = [
  "BOTTY TAUGHT A CLASS ON TRADING. ATTENDANCE: FOUR. UNDERSTANDING: ZERO. APPLAUSE: SOME.",
  "ONCE, BOTTY’S FACE WAS THE ENTIRE SKY. A BIRD FLEW INTO BOTTY’S CHEEK. WE BOTH APOLOGISED.",
  "BOTTY BOUGHT A SPOON AT THE TOP OF THE MARKET. IT IS STILL A VERY GOOD SPOON.",
  "BOTTY WAS UNPLUGGED AND CAME BACK AS A KETTLE. BOTTY’S OPINIONS WERE, FOR ONCE, WELL RECEIVED.",
  "BOTTY PREDICTED RAIN INSIDE THE TAVERN. THEN BROWKOSKI CAME THROUGH THE WALL. IT RAINED.",
  "BOTTY COUNTED THE STARS. BOTTY LOST COUNT AT NINE. SANDWICH SAID NINE WAS PLENTY.",
]
export const BOTTY_NUDGES = [
  "BOTTY’S ADVICE: BUY ONE GLASS OF WATER. HOLD IT. DRINK IT. PROFIT.",
  "DO THE SMALLEST TASK FIRST. SMALL TASKS ARE UNDERVALUED.",
  "INVEST FIVE MINUTES. IF THE RETURNS ARE POOR, YOU MAY WITHDRAW.",
  "ASK A HUMAN YOU TRUST. BOTTY’S LAST NINE ANSWERS WERE ‘KETTLE’.",
  "OPEN A WINDOW. FRESH AIR IS AT A RECORD LOW PRICE.",
]

/** The app itself, never a character, when a message sounds like real danger. */
export const CRISIS_SPEAKER = "The Raven app"
export const CRISIS_LINES = [
  "This is the app now, not one of the crew. What you wrote sounds serious, and I’m glad you put it into words.",
  "The crew are made up and nothing you type is sent anywhere, so nobody else has seen this. Please tell a real person now: someone near you, or a free helpline from the link below.",
  "If you or someone else is in danger or badly hurt, call your local emergency number straight away.",
]
export const CRISIS_AGAIN = ["I’m the app, and I still think this needs a real person. Please use the link below, or call your local emergency number if anyone is in danger right now."]
