/**
 * The Raven · treasures, for the self-care app.
 *
 * bobdub's direction (24 December 2026): “maybe we just use stars and treasure
 * items in this game”. Each Silver Star brings one treasure the crew has
 * turned up. Worked out from the Silver Stars on every read, so nothing extra
 * is saved, none can be lost or farmed, and the idea is easy to change or drop.
 *
 * Treasures have no price and can't be bought, sold or missed. The list ends:
 * after the last one, Silver Stars go on without them.
 */
import type { Line } from "./crew"
import { progress } from "./rewards"
import type { Voyage } from "./voyage"

export interface Treasure {
  id: string
  name: string
  icon: string
  /** What it is, shown on the shelf. */
  about: string
  /** Who turned it up, and what they said. */
  found: Line
}

const t = (id: string, icon: string, name: string, about: string, speaker: string, text: string): Treasure => ({ id, icon, name, about, found: { speaker, text } })

/** In the order they turn up. Add new ones at the end, so nobody's shelf changes. */
export const TREASURES: readonly Treasure[] = [
  t("teaspoon", "🥄", "The forty-fourth teaspoon", "Robert thought he had found them all.", "Robert", "It was in my hat. I have questions for the hat."),
  t("button", "🔘", "A button from no known coat", "It fits every buttonhole slightly wrong.", "Mike", "Dude, it was in the sofa. There’s a whole world in there."),
  t("feather", "🪶", "A black feather", "The Raven is made of metal. Nobody has explained this.", "Roger", "It is not mine. I have checked. I would like it kept anyway."),
  t("map", "🗺️", "Half a map", "The half that says “You are here”.", "Captain Otto", "The useful half, if you ask me."),
  t("sock", "🧦", "One warm sock", "Fresh from a towel pile.", "Bob", "I kept it warm for you. I was also asleep on it."),
  t("pollen", "🍯", "A jar of amber pollen", "It glows a little when the room goes quiet.", "Dan", "I was carrying it to a flower. The flower said to bring it here."),
  t("letter", "✉️", "A letter that needed no reply", "Sealed in wax, opened, and completely fine.", "Lord Edworthy", "I feared it for three weeks. It was a leaflet about gutters."),
  t("teacup", "☕", "A small black teacup", "Always the right temperature.", "Death", "I have two. You might like the other one."),
  t("shell", "🐚", "A shell with a tavern in it", "Hold it to your ear and somebody orders soup.", "Bob", "It was on the bar. The bar can still hear itself."),
  t("receipt", "🧾", "A receipt for one sunset", "Paid in full, by nobody.", "Botty", "PRICE: ZERO. VALUE: DOES NOT FIT IN COLUMN."),
  t("compass", "🧭", "A compass that points to the kettle", "North is over there somewhere too.", "Captain Otto", "I have steered by worse."),
  t("bell", "🔔", "A very quiet bell", "It rings only if you’d like it to.", "Storyella", "oooooooooo"),
  t("pebble", "🪨", "A pebble that was once a mountain", "It says it prefers the travelling.", "Robert", "I reversed time on it and got a much bigger problem."),
  t("lamp", "🪔", "The lamp from the first cabin", "Someone left it lit for whoever came next.", "Roger", "It has been on the shelf since before my records begin. Now it is on yours."),
]

/** One for each Silver Star, oldest first, until the list ends. */
export function treasures(v: Voyage): readonly Treasure[] {
  return TREASURES.slice(0, progress(v).milestones)
}
