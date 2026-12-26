/**
 * The Raven · the crew's trails (Voyage 2).
 *
 * The design book: “Every part of life has its own trail. A person can be
 * managing a demanding creative project and still need help getting into the
 * shower. No overall score for how functional a person is.” Each trail offers
 * a job that can be made smaller, swapped or stretched, so the same one suits
 * a very low day and a good one. Trails are open from the first day.
 *
 * Data only. To add a trail, add its job to QUEST_CATALOGUE (room "trail") and
 * a line here.
 */
import { catalogueQuest, type CatalogueQuest } from "./questCatalogue"
import { questOpen, type GoalId, type Voyage } from "./voyage"

export interface Trail {
  title: string
  icon: string
  quest: GoalId
}

export const TRAILS: readonly Trail[] = [
  { title: "Washing", icon: "🫧", quest: "q-trail-wash" },
  { title: "Teeth", icon: "🪥", quest: "q-trail-teeth" },
  { title: "Clean clothes", icon: "🧺", quest: "q-trail-clothes" },
  { title: "Home", icon: "🧹", quest: "q-trail-home" },
  { title: "Meals", icon: "🍲", quest: "q-trail-meal" },
  { title: "Plates and portions", icon: "🍽️", quest: "q-trail-plate" },
  { title: "Moving", icon: "🎵", quest: "q-trail-move" },
  { title: "Fitness", icon: "👟", quest: "q-trail-fitness" },
  { title: "Rest", icon: "🌙", quest: "q-trail-rest" },
  { title: "Work", icon: "📎", quest: "q-trail-work" },
  { title: "Money", icon: "🦇", quest: "q-trail-money" },
  { title: "Friendship", icon: "💬", quest: "q-trail-friend" },
  { title: "Making things", icon: "🧵", quest: "q-trail-make" },
  { title: "Learning", icon: "💡", quest: "q-trail-learn" },
  { title: "Remembering", icon: "🫖", quest: "q-trail-remember" },
]

export interface TrailState {
  trail: Trail
  quest: CatalogueQuest
  accepted: boolean
  found: boolean
}

/** The trails this player can take now. Remembering appears once Death has been invited to tea. */
export const trailStates = (v: Voyage): TrailState[] =>
  TRAILS.map((trail) => ({ trail, quest: catalogueQuest(trail.quest)! }))
    .filter(({ quest }) => questOpen(v, quest))
    .map(({ trail, quest }) => ({
      trail,
      quest,
      accepted: v.goals.some((g) => g.id === quest.id),
      found: v.completed.some((c) => c.goal === quest.id),
    }))
