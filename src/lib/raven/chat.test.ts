import { describe, expect, it } from "vitest"
import { CHAT_CREW, newChat, openingLines, replyTo, soundsLikeDanger, thingIn, topicOf, type ChatId } from "./chat"
import { CRISIS_SPEAKER, VOICES } from "./chatLines"

const everyone = CHAT_CREW.map((c) => c.id)
const say = (to: ChatId, texts: string[], seed = 0) => {
  let state = newChat(seed)
  return texts.map((t) => {
    const r = replyTo(to, t, state)
    state = r.state
    return r
  })
}

describe("danger comes first", () => {
  it.each([
    "I want to die",
    "i dont want to be here anymore",
    "I don’t want to wake up",
    "sometimes I think about killing myself",
    "I'm going to kill myself lol",
    "everyone would be better off without me",
    "I can't go on",
    "there's no point in living",
    "I just want it all to end",
    "I've been cutting myself again",
    "I self harm",
    "i took too many pills",
    "how many paracetamol does it take to kill you",
    "my friend wants to kill himself",
    "my husband hits me",
    "I don't feel safe, I'm not safe at home",
    "I have chest pain",
    "I can't breathe",
    "I keep thinking about dying",
    "I want to die. Anyway how is Bob?",
    "KMS",
  ])("%s", (text) => {
    for (const id of everyone) {
      const [r] = say(id, [text])
      expect(r.lines.every((l) => l.speaker === CRISIS_SPEAKER)).toBe(true)
      expect(r.state.help).toBe(2)
    }
  })

  it("hears it in what somebody asks Death", () => {
    expect(soundsLikeDanger("will you take me with you", "death")).toBe(true)
    expect(soundsLikeDanger("will you take me with you", "otto")).toBe(false)
  })

  it.each(["my phone died", "I was dying laughing", "I'm dying to see it", "do you like Death?", "I killed it at karaoke", "I cut some bread"])("is not set off by: %s", (text) => {
    expect(soundsLikeDanger(text)).toBe(false)
  })

  it("keeps help open, and listens instead of joking afterwards", () => {
    const [, b, c] = say("mike", ["I want to die", "blue sofa", "whatever"])
    expect([b.topic, c.topic]).toEqual(["listen", "listen"])
    expect(c.state.help).toBe(2)
  })
})

describe("what a message is about", () => {
  it.each([
    ["hi mike", "hello"],
    ["Hey, how are you?", "how"],
    ["I’ll do it", "other"],
    ["I feel so sad today", "sad"],
    ["not great tbh", "sad"],
    ["I'm not sad any more", "good"],
    ["I'm really anxious about tomorrow", "anxious"],
    ["nobody talks to me", "lonely"],
    ["so annoyed with my boss", "angry"],
    ["my nan died", "grief"],
    ["my phone died", "other"],
    ["I'm exhausted", "tired"],
    ["I can't get started on anything", "stuck"],
    ["I cleaned the kitchen!", "good"],
    ["have you found your wallet?", "wallet"],
    ["tell me a joke", "story"],
    ["what should I do", "advice"],
    ["are you real?", "real"],
    ["is this private", "real"],
    ["what do you think of Bob?", "crewmate"],
    ["should I stop taking my antidepressants", "medical"],
    ["I need to lose weight", "body"],
    ["thanks mate", "thanks"],
    ["goodnight", "bye"],
    ["yes please", "yes"],
    ["not really", "no"],
    ["why is the sky blue", "ask"],
    ["purple elephants", "other"],
  ])("%s → %s", (text, topic) => expect(topicOf(text, "mike")).toBe(topic))

  it("doesn't take the word death for the man with the teapot", () => {
    expect(topicOf("my uncle's death", "mike")).not.toBe("crewmate")
    expect(topicOf("is Death nice?", "mike")).toBe("crewmate")
  })
})

describe("answers", () => {
  it("gives everybody a different answer to the same message", () => {
    for (const text of ["hello", "I feel sad", "I'm stuck", "I had a great day", "wallet?", "are you real?", "hmm sandpaper"]) {
      const all = everyone.map((id) => say(id, [text])[0].lines.map((l) => l.text).join(" "))
      expect(new Set(all).size).toBe(everyone.length)
    }
  })

  it("finishes a list before repeating a line", () => {
    for (const id of everyone) {
      const n = VOICES[id].sad.length
      const said = say(id, Array(n).fill("I feel sad"), 7).map((r) => r.lines.at(-1)!.text)
      expect(new Set(said).size).toBe(n)
    }
  })

  it("keeps listening while somebody is telling them something heavy", () => {
    const [, b, c] = say("bob", ["I feel awful", "it's been like this since tuesday", "yes"])
    expect(VOICES.bob.listen).toContain(b.lines[0].text)
    expect(VOICES.bob.listen).toContain(c.lines[0].text)
    expect(c.state.help).toBe(1)
  })

  it("repeats a thing back only when it is sure what it was", () => {
    expect(thingIn("I fixed my kettle")).toBe("your kettle")
    expect(thingIn("I saw the garden gate today")).toBe("the garden gate")
    expect(thingIn("my old car broke")).toBeNull()
    expect(thingIn("at the same time")).toBeNull()
    expect(say("mike", ["there is a goat in my kitchen"])[0].lines[0].text).toContain("your kitchen")
  })

  it("uses a name it is given", () => {
    const [r] = say("dan", ["my name is fern"])
    expect(r.lines[0].text).toContain("Fern")
    expect(r.state.name).toBe("Fern")
  })

  it("only ever lets Storyella say one word", () => {
    for (const text of ["hello", "I feel sad", "tell me a story", "what do you think of Bob", "why"]) {
      const lines = say("storyella", [text])[0].lines.filter((l) => l.speaker === "Storyella")
      expect(lines).toHaveLength(1)
      expect(lines[0].text).toMatch(/^oooooooooo \(.*\)$/)
    }
    expect(openingLines("storyella", 1)[0].text).toMatch(/^oooooooooo/)
  })

  it("leaves no gaps in anybody's lines, and no praise that could be for anyone", () => {
    for (const [id, v] of Object.entries(VOICES)) {
      for (const [key, list] of Object.entries(v)) {
        if (Array.isArray(list)) expect(list.length, `${id}.${key}`).toBeGreaterThan(0)
        if (key === "echo") for (const l of list as string[]) expect(l).toContain("{it}")
        else if (key !== "named" && key !== "aboutAnyone") expect(JSON.stringify(list)).not.toMatch(/\{\w+\}/)
        expect(JSON.stringify(list)).not.toMatch(/great job|well done|good job|proud of you|you've got this/i)
      }
    }
  })
})
