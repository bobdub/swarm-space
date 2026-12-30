import { ArcadeDialog } from "@/components/arcade/ArcadeDialog";
import { BountyBoard } from "./BountyBoard";

/** The bounties over the room, opened from the board on the pub's wall. */
export default function BountyOverlay({ onClose }: { onClose: () => void }) {
  return <ArcadeDialog title="Bounty Board" closeLabel="Close" onClose={onClose}><BountyBoard /></ArcadeDialog>;
}
