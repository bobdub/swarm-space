import type { Line } from "../../../lib/raven/crew"
import { CrewPortrait } from "./CrewPortrait"

/** One line from a crew member, with their portrait. */
export function Speaker({ line, motion, clip }: { line: Line; motion: boolean; clip?: number }) {
  const action = line.text.startsWith("(")
  return (
    <li className="raven-line">
      <CrewPortrait who={line.speaker} size={2.5} clip={clip} motion={motion} />
      <p>
        <strong>{line.speaker}</strong> <span className={action ? "raven-line__action" : undefined}>{line.text}</span>
      </p>
    </li>
  )
}
