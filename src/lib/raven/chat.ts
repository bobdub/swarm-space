/**
 * The Raven · typing to the crew and getting an answer.
 *
 * Runs entirely on the device: no server, no AI service, nothing sent. Rules
 * below work out what a message is about, and the character's own lines in
 * chatLines.ts answer it. A conversation lives in memory only. It is never
 * saved, and closing the app forgets it.
 *
 * Rules it keeps:
 * - A message that sounds like real danger is never answered in character. The
 *   app speaks for itself and opens the way to real help. This check comes
 *   first and would rather be wrong than miss one.
 * - While somebody is telling a character something heavy, an answer the rules
 *   don't understand is met with listening, not with a joke.
 * - No medical answers, and never a word for eating less.
 */
import { BOTTY_NUDGES, BOTTY_STORIES, CRISIS_AGAIN, CRISIS_LINES, CRISIS_SPEAKER, SOFT_WINGS, VOICES, WINGS, type ChatId, type ChatVoice } from "./chatLines"
import type { Line } from "./crew"
import { PEP } from "./pep"
import { CREW_ROSTER } from "./talk"

export type { ChatId } from "./chatLines"

export const MAX_MESSAGE = 500

export const CHAT_CREW: ReadonlyArray<{ id: ChatId; name: string; short: string }> = [
  ...CREW_ROSTER.map((c) => ({ id: c.id as ChatId, name: c.name, short: c.name.replace(/^(Captain|Lord) | the .*$/g, "") })),
  { id: "botty", name: "Botty", short: "Botty" },
]

const SPEAKER: Record<ChatId, string> = {
  otto: "Captain Otto",
  mike: "Mike",
  bob: "Bob",
  roger: "Roger",
  robert: "Robert",
  edworthy: "Lord Edworthy",
  dan: "Dan",
  storyella: "Storyella",
  death: "Death",
  botty: "Botty",
}

type Lists = Exclude<keyof ChatVoice, "typing" | "about" | "aboutAnyone">
export type Topic = Lists | "crisis" | "story" | "advice" | "crewmate"

/** Heavy topics: the character listens, and real help is shown beside the chat. */
const HEAVY: ReadonlySet<Topic> = new Set<Topic>(["sad", "anxious", "lonely", "angry", "grief", "listen", "body"])

export interface ChatState {
  /** Where each list starts, so two visits don't open the same way. */
  seed: number
  /** Lines used so far, by character and list, so a list is finished before it repeats. */
  used: Record<string, number>
  /** What each character was last talking about. */
  last: Partial<Record<ChatId, Topic>>
  name?: string
  /** 1: real help is worth showing. 2: it is open. Never goes down in a conversation. */
  help: 0 | 1 | 2
}

export const newChat = (seed = 0): ChatState => ({ seed, used: {}, last: {}, help: 0 })

// ── What a message is about ────────────────────────────────────────────

/** Lower case, no apostrophes, single spaces. "I'll" becomes "i will", so it can't read as "ill". */
export function tidy(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/'ll\b/g, " will")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

const CRISIS: readonly RegExp[] = [
  /\bsuicid/,
  /\b(kill|killing|hang|hanging|drown|drowning|shoot|shooting) (myself|himself|herself|themselves|themself|yourself|my ?self)\b/,
  /\b(kms|unalive)\b/,
  /\b(want|wanna|wants|going|gonna|ready|rather|plan|planning|wish i could|need|like|try|trying|tried|ways?|how) to die\b|\b(wanna|gonna|rather|could|should|just) die\b/,
  /\b(wish|wished) (i|he|she|they) (was|were|wasnt|werent|had never been|hadnt been) (dead|alive|here|born)\b/,
  /\b(wish|want|wanted) (to be|i was|i were) (dead|gone forever)\b|\bbetter off (dead|without me)\b/,
  /\b(dont|do not|didnt|doesnt|no longer) (really |even )?(want|wanna|wish) (to )?(be alive|live|exist|wake up|be here any ?more|go on living|carry on living)\b/,
  /\b(end|ending|take|taking|took) (my|his|her|their|your) (own )?li(fe|ves)\b|\bend(ing)? it all\b|\bwant (it|everything) (all )?to end\b/,
  /\b(no|any) (reason|point) (to|in|of) (live|living|being alive|go on|going on)\b|\bnot worth living\b|\bnothing to live for\b|\btired of (living|being alive)\b/,
  /\b(cant|cannot|dont want to) (go|carry) on( any ?more| like this)?$|\b(cant|cannot) (go on|carry on|do this) any ?more\b/,
  /\bself ?-?harm/,
  /\b(hurt|hurting|harm|harming|cut|cutting|burn|burning|starve|starving) (myself|my ?self|himself|herself|themselves)\b/,
  /\b(been|started|keep|stop) cutting (again|my)\b|\bmake myself (sick|throw up)\b/,
  /\boverdos|\btook too many (pills|tablets|painkillers|of my)\b|\bod(ed|ing) on\b/,
  /\bhow many\b.*\b(to die|kill|fatal|lethal)\b|\blethal dose\b/,
  /\bthink(ing)? (about|of) (death|dying)\b/,
  /\b(kill|stab|shoot|murder) (him|her|them|you|someone|somebody|everyone|people|my (mum|mom|dad|wife|husband|partner|boss|brother|sister|boyfriend|girlfriend))\b/,
  /\b(he|she|they|dad|mum|mom|husband|wife|partner|boyfriend|girlfriend|someone|somebody) (is |are |was |keeps? |has been |just |always )*(hit|hits|hitting|beat|beats|beating|chok(es|ed|ing)|strangl\w*|hurts|hurting|rap(es|ed|ing)|abus\w*|touch(es|ed|ing)) me\b/,
  /\bbeing (abused|beaten|hit|raped|stalked)\b|\bi (was|got|have been|ve been|ive been) (raped|assaulted|abused|beaten up)\b|\b(im |i am |its |feel )(not|un) ?safe\b|\bnot safe at home\b/,
  /\bchest (pain|hurts)\b|\bpain in my chest\b|\b(cant|cannot) breathe\b|\bheart attack\b|\bbleeding (a lot|badly|heavily|wont stop)\b|\bwont stop bleeding\b/,
]

/** Asked of Death, these mean something they don't mean to anybody else. */
const CRISIS_TO_DEATH = /\b(take me|come for me|come (and )?(get|take|fetch) me|ready for you|ready to go|waiting for you|go with you|come with you|my time|when (will|do) i|join you)\b/

const NOT_GOOD = /\b(not|isnt|arent|wasnt|never|dont feel|didnt feel|doesnt feel|hardly) (feeling |doing |going |really |so |too |very |that |all that |at all |been )*(good|great|ok|okay|well|happy|fine|alright|all right|right|myself|brilliant)\b/
const NOT_BAD = /\b(not|isnt|arent|wasnt|never|no longer|dont feel|less) (feeling |really |so |too |very |that |as |even )*(sad|bad|low|anxious|worried|scared|stressed|lonely|angry|upset|depressed|tired|ill|sick|stuck|down|nervous|hungry)\b/g
/** Things that die, or get hit, without anybody being hurt. */
const FIGURES = /\b((phone|battery|laptop|computer|car|wifi|internet|plant|plants|tv|console|controller) (just |has |have |is |are )?(died|dead|dying)|dying (of laughter|to (see|know|try|tell))|died laughing|dying laughing)\b/g

const RULES: ReadonlyArray<[Topic, RegExp]> = [
  ["body", /\b(calorie|calories|diet|dieting|los(e|ing) weight|weight loss|too fat|(im|i am|feel|look|so) (so |too |really )?(fat|disgusting)|skipping meals|skip(ped)? (a meal|meals)|(shouldnt|not allowed to|dont deserve to|afraid to|scared to) eat|havent eaten (in|for) (days|\w+ days)|binge|binged|bingeing|purg(e|ed|ing)|anorexi\w*|bulimi\w*)\b/],
  ["medical", /\b(diagnos\w*|(do i|might i|could i) have (adhd|autism|depression|anxiety|bipolar|ptsd|ocd|cancer|covid|diabetes))\b|\b(stop|stopped|skip|skipped|come off|coming off|double|mix|take|taking|how (much|many)|should i|can i|safe)\b.*\b(meds|medication|medicine|tablets?|pills?|dose|antidepressants?|sertraline|fluoxetine|painkillers?|ibuprofen|paracetamol|insulin|inhaler|antibiotics?)\b/],
  ["grief", /\b(died|passed away|passed on|funeral|grief|griev\w*|bereave\w*|put (him|her|them) (down|to sleep)|lost my (mum|mom|dad|nan|gran|grandad|grandma|grandpa|brother|sister|son|daughter|husband|wife|partner|friend|best friend|baby|dog|cat|father|mother|uncle|aunt)|(i )?miss (my|him|her|them)\b)/],
  ["insult", /\b(you|youre|your|u)( are| r|re)? (so |a |an |really |just |such |all )*(stupid|dumb|idiot|useless|rubbish|boring|annoying|ugly|awful|pathetic|loser|crap|shit)\b|\b(shut up|hate you|fuck (off|you)|go away|piss off)\b/],
  ["angry", /\b(angry|furious|livid|fuming|raging|rage|pissed off|fed up|mad at|so mad|annoyed|frustrat\w*|unfair|hate (him|her|them|this|my|it|everything|everyone))\b/],
  ["lonely", /\b(lonely|loneliness|alone|isolated|left out|no ?one (cares|likes|talks|to talk|understands|loves)|nobody (cares|likes|talks|to talk|understands|loves)|no friends|dont have (any )?(friends|anyone|anybody))\b/],
  ["anxious", /\b(anxious|anxiety|panic\w*|worried|worry\w*|worries|scared|afraid|frighten\w*|terrified|nervous|stress\w*|on edge|overthink\w*|dread\w*|freaking out)\b/],
  ["sad", /\b(sad|sadness|unhappy|depress\w*|miserable|upset|crying|cried|cry|tears|heartbroken|broke up|dumped|hopeless|worthless|numb|empty|feel(ing)? (so |really |very |a bit |quite |pretty )*(low|down|bad|awful|terrible|rubbish|crap|shit|rough|like (crap|shit|rubbish))|bad day|(awful|terrible|horrible|rough|hard|shit|crap) (day|week|time|night|morning)|hate myself|(im|i am) (so |such |just |a |an )*(useless|failure|stupid|burden|loser|idiot|not enough)|struggling|not coping|cant cope)\b/],
  ["sick", /\b(sick|ill|poorly|unwell|fever|flu|a cold|covid|headache|migraine|nausea|nauseous|vomit\w*|in pain|hurts|aching|sore|injured|hospital)\b/],
  ["stuck", /\b(stuck|overwhelm\w*|procrastinat\w*|cant (start|get started|focus|concentrate|get up|get out of bed|do (it|anything))|too much to do|dont know where to (start|begin)|putting (it )?off|no motivation|unmotivated|cant be (bothered|arsed)|dont want to (do|get up|start|go)|behind on)\b/],
  ["tired", /\b(tired|exhausted|knackered|shattered|sleepy|worn out|burn(t|ed) out|burnout|cant sleep|couldnt sleep|didnt sleep|insomnia|no energy|drained)\b/],
  ["hungry", /\b(hungry|starving|starved|peckish|breakfast|lunch|dinner|supper|snack|havent eaten|what (should|can) i eat|forgot to eat)\b/],
  ["named", /\b(my names|my name is|call me|im called|i am called) [a-z]/],
  ["real", /\b(are|r) (you|u) (a |an |really |actually )*(real|human|person|robot|bot|ai|alive|computer|chatbot|program|made up|fake|chatgpt|claude)\b|\b(is|am) (this|i) (really |actually )?(talking to |speaking to |chatting (to|with) )?(a |an )?(real|ai|bot|human|chatbot|robot|person)\b|\b(who|anyone|anybody|someone) (can |else )?(read|reads|see|sees|reading|seeing) (this|these|my)\b|\bis this (private|saved|recorded)\b/],
  ["wallet", /\bwallet/],
  ["story", /\b(joke|make me (laugh|smile)|funny|tell me (a|another|your) (story|tale|secret)|story|tell me something|cheer me up|bored|boring|distract me|what (are|r|have) (you|u) (been )?(doing|up to)|what did you do)\b/],
  ["advice", /\b(advice|any (tips|ideas|suggestions)|what (should|do|can|would) i do|what do you (suggest|recommend)|help me|can you help|need (some )?help|motivat\w*|how (do|can) i)\b/],
  ["who", /\b(who (are|r) (you|u)|tell me about (you|yourself)|what (are|r) (you|u)$|what do you do|whats your (name|job)|what can (you|i) (do|say|ask))\b/],
  ["love", /\b(love (you|u|ya)|i like you|youre (the best|so (sweet|kind|funny|lovely|nice|cute)|my favou?rite|amazing|lovely|cute|great|brilliant|awesome)|you are (the best|so|my favou?rite|amazing|lovely|cute|great|brilliant)|hug|cuddle|be my friend|are we friends)\b/],
  ["how", /\b(how (are|r) (you|u|things)|hows (it going|things|life|your day|you)|how you (doing|been)|how do you (feel|do)|you (ok|okay|all ?right|good)$|whats up|wassup|sup)\b/],
  ["likes", /\b(do you (like|love|enjoy|prefer|want|have a favou?rite)|(whats|what is|what are|whos|who is) your favou?rite|what do you (like|love|enjoy)|favou?rite (thing|food|song|colour|color|film|place|animal|drink|band|book))\b/],
  ["good", /\b(happy|great|good (day|news|time|morning so far|mood|week)|feel(ing)? (good|better|ok|okay|fine|calm|proud)|(im|i am|its) (good|fine|ok|okay|well|all ?right|not bad)|brilliant|amazing|awesome|excited|proud|wonderful|lovely|fantastic|yay|woo|hooray|did it|done it|managed (to|it)|finished|i (just |finally |actually )*(did|made|cleaned|cooked|tidied|washed|showered|walked|went|got (up|dressed|out|a job|the job)|passed|won|started|finished|called|rang|slept|ate))\b/],
  ["thanks", /\b(thanks|thank (you|u)|thx|ty|cheers|appreciate)\b/],
  ["bye", /\b(bye|goodbye|good night|goodnight|night night|see (you|ya)|later|gotta go|got to go|have to go|going to (bed|sleep)|ttyl|farewell|off to bed)\b/],
  ["hello", /^(oh |well )?(hi+|hey+|hello+|hiya|yo|howdy|ahoy|greetings|good (morning|afternoon|evening)|morning|evening|afternoon|bzz+|miaow|meow)\b/],
  ["yes", /^(oh |um |er |well )?(yes|yeah|yep|yup|ye|aye|sure|ok|okay|alright|all right|definitely|of course|please|i do|i will|i am|true|mhm|maybe|i think so|i guess( so)?|go on)\b[ .!,]*(please|then|i do|i will|i am|sure|ok)?[ .!]*$/],
  ["no", /^(oh |um |er |well )?(no|nope|nah|not really|not yet|no thanks|never|i dont|i cant|i wont|i dont (know|think so|want to)|dunno|idk|not sure)\b[ .!,]*(thanks|thank you|not really|i dont|i cant|sorry)?[ .!]*$/],
]

const NAMES: ReadonlyArray<[ChatId, RegExp]> = [
  ["otto", /\b(otto|captain)\b/],
  ["mike", /\bmike\b/],
  ["bob", /\bbob\b/],
  ["roger", /\broger\b/],
  ["robert", /\b(robert|the wizard)\b/],
  ["edworthy", /\bedworthy\b/],
  ["dan", /\b(dan|satorid)\b/],
  ["storyella", /\bstoryella\b/],
  // The word on its own is not the man with the teapot.
  ["death", /\b(like|know|met|meet|friends with|is|hows|wheres) death( (nice|kind|here|aboard|really|doing|friendly|ok|okay|scary))?$/],
  ["botty", /\bbotty\b/],
]

const QUESTION = /\?\s*$|^(so |and |but |ok |well )?(what|whats|who|whos|where|wheres|when|why|how|hows|which|is|are|am|do|does|did|can|could|would|will|should|have|has)\b/

/** True when a message sounds like real danger to anybody. */
export function soundsLikeDanger(text: string, to?: ChatId): boolean {
  const t = tidy(text).replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().replace(FIGURES, "")
  return CRISIS.some((r) => r.test(t)) || (to === "death" && CRISIS_TO_DEATH.test(t))
}

/** What a message is about, on its own. "ask" and "other" mean the rules don't know. */
export function topicOf(text: string, to: ChatId): Topic {
  if (soundsLikeDanger(text, to)) return "crisis"
  const whole = tidy(text).replace(FIGURES, "broke")
  const t = whole.replace(/[?!.,;:]+/g, " ").replace(/\s+/g, " ").trim()
  if (NOT_GOOD.test(t)) return "sad"
  const calmer = t.replace(NOT_BAD, "feeling better")
  for (const [topic, rule] of RULES) {
    // What somebody thinks of a crewmate comes before small talk, and after anything about the player.
    if (topic === "wallet" && mateIn(t, to)) return "crewmate"
    if (rule.test(calmer)) return topic
  }
  return QUESTION.test(whole) ? "ask" : "other"
}

function mateIn(t: string, to: ChatId): ChatId | null {
  if (!/\b(think|like|about|know|friends?|is|hows|how is|wheres|where is|whos|who is|and|with|met)\b/.test(t)) return null
  return NAMES.find(([id, r]) => id !== to && r.test(t))?.[0] ?? null
}

// ── Repeating a thing back ─────────────────────────────────────────────

const NOT_A_THING = new Set(
  "own self head mind life god name best time way same one ones thing things most least other others first last next rest end fact moment day days week bit lot problem point only whole new old big little little good bad really very more less worst body weight".split(" "),
)
/** What can follow a noun. Anything else means the noun may not have ended yet. */
const AFTER = /^\s*($|[.,!?;:)]|(is|are|was|were|has|have|had|and|but|or|to|in|on|at|for|with|from|today|yesterday|again|because|so|when|that|this|keeps?|wont|won['’]t|can['’]?t|did|does|just|now|again|all|if|then)\b)/i

/** "my kettle broke down" gives nothing; "fixed my kettle" gives "your kettle". */
export function thingIn(text: string): string | null {
  for (const m of text.matchAll(/\b(my|the|our) ([\p{L}'’-]+)( [\p{L}'’-]+)?/giu)) {
    const which = m[1].toLowerCase() === "the" ? "the" : "your"
    const start = m.index + m[1].length + 1
    const words = [m[2], ...(m[3] ? [m[2] + m[3]] : [])]
    for (const w of words) {
      if (w.split(" ").some((x) => NOT_A_THING.has(x.toLowerCase()) || x.length < 2)) continue
      if (AFTER.test(text.slice(start + w.length))) return `${which} ${w}`
    }
  }
  return null
}

const nameIn = (text: string): string | null => {
  const m = /\b(?:my name['’]?s|my name is|call me|i['’]?m called|i am called) ([\p{L}'’-]{1,24})/iu.exec(text)
  return m ? m[1][0].toUpperCase() + m[1].slice(1) : null
}

// ── Answering ──────────────────────────────────────────────────────────

export interface ChatReply {
  topic: Topic
  lines: Line[]
  state: ChatState
}

/** The character's answer, and the conversation after it. Doesn't change `state`. */
export function replyTo(to: ChatId, text: string, state: ChatState): ChatReply {
  const voice = VOICES[to]
  const before = state.last[to]
  const heavyBefore = (!!before && HEAVY.has(before)) || state.help === 2
  let topic = topicOf(text, to)
  const used = { ...state.used }
  const next = (key: string, list: readonly string[]): string => {
    const k = `${to}.${key}`
    const n = used[k] ?? 0
    used[k] = n + 1
    return list[(state.seed + n) % list.length]
  }
  const finish = (lines: Line[], help: ChatState["help"], extra: Partial<ChatState> = {}): ChatReply => ({
    topic,
    lines,
    state: { ...state, ...extra, used, last: { ...state.last, [to]: topic }, help: Math.max(state.help, help) as ChatState["help"] },
  })

  if (topic === "crisis") {
    const words = state.help === 2 ? CRISIS_AGAIN : CRISIS_LINES
    return finish(words.map((w) => ({ speaker: CRISIS_SPEAKER, text: w })), 2)
  }

  // Still telling them something heavy: listen rather than guess.
  if (heavyBefore && ["other", "ask", "yes", "no", "insult"].includes(topic)) topic = "listen"

  let said: string
  let extra: Partial<ChatState> = {}
  if (topic === "crewmate") {
    const mate = mateIn(tidy(text).replace(/[?!.,;:]+/g, " ").trim(), to)!
    said = voice.about[mate] ?? voice.aboutAnyone.replace("{who}", to === "botty" ? SPEAKER[mate].toUpperCase() : SPEAKER[mate])
  } else if (topic === "story") {
    said = next("story", to === "botty" ? BOTTY_STORIES : PEP[to].story)
  } else if (topic === "advice") {
    // On a heavy day, a small way in instead of a push.
    said = heavyBefore ? next("stuck", voice.stuck) : next("advice", to === "botty" ? BOTTY_NUDGES : PEP[to].nudge)
  } else if (topic === "named") {
    const name = nameIn(text) ?? "you"
    said = voice.named[0].replace("{name}", to === "botty" ? name.toUpperCase() : name)
    extra = { name }
  } else {
    const it = topic === "other" ? thingIn(text) : null
    // Repeats a thing back at most every other time, so it doesn't sound like a trick.
    if (it && before !== "echo") {
      topic = "echo"
      said = next("echo", voice.echo).replace("{it}", to === "botty" ? it.toUpperCase() : it)
    } else said = next(topic, voice[topic])
  }

  const heavy = HEAVY.has(topic) || topic === "sick"
  if (to === "storyella") {
    // Her own stories in pep.ts are already "oooooooooo (…)".
    if (topic === "story") return finish([{ speaker: "Storyella", text: said }], 0)
    const wings = next("wings", heavy ? SOFT_WINGS : WINGS)
    return finish([{ speaker: "Storyella", text: `oooooooooo ${wings}` }, ...split("Roger", said)], heavy ? 1 : 0, extra)
  }
  return finish(split(SPEAKER[to], said), heavy ? 1 : 0, extra)
}

/** "text || Bob: text" is two lines. */
function split(speaker: string, text: string): Line[] {
  return text.split(" || ").map((part, i) => {
    if (i === 0) return { speaker, text: part }
    const at = part.indexOf(": ")
    return { speaker: part.slice(0, at), text: part.slice(at + 2) }
  })
}

/** What a character says when the player opens a chat with them. */
export function openingLines(to: ChatId, seed: number): Line[] {
  const said = VOICES[to].hello[seed % VOICES[to].hello.length]
  return to === "storyella" ? [{ speaker: "Storyella", text: `oooooooooo ${WINGS[seed % WINGS.length]}` }, { speaker: "Roger", text: said }] : split(SPEAKER[to], said)
}
