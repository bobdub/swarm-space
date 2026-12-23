/**
 * The Raven · how many times the player has talked to each crew member.
 *
 * Kept so a conversation never repeats, even after a reload. Not private game
 * data (no goals, care or health), so like the presentation switches it lives
 * in this browser's local storage. When storage is refused it counts for this
 * visit only.
 */
import type { CrewId } from "./talk"

const KEY = "raven.talks"
let memory: Partial<Record<CrewId, number>> | null = null

function read(): Partial<Record<CrewId, number>> {
  if (memory) return memory
  try {
    const raw = localStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : {}
    memory = parsed && typeof parsed === "object" ? (parsed as Partial<Record<CrewId, number>>) : {}
  } catch {
    memory = {}
  }
  return memory
}

/** Returns this talk's number (from 0) and counts it. */
export function nextTalk(id: CrewId): number {
  const counts = read()
  const raw = counts[id]
  const n = typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0
  counts[id] = n + 1
  try {
    localStorage.setItem(KEY, JSON.stringify(counts))
  } catch {
    // Storage refused: still counts for this visit.
  }
  return n
}

/** Test helper: forget the in-memory copy so the next read comes from storage. */
export function resetTalkCounts(): void {
  memory = null
}
