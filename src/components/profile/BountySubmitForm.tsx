import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { submitBounty } from "@/lib/tokenHolds/holdActions";
import { MAX_TEXT, type Bounty } from "@/lib/tokenHolds/records";
import { useHoldAction } from "./holdForms";

/** Proof or a note for a bounty's creator to review. Used on the market page and inside the bounty's post. */
export function BountySubmitForm({ bounty, online, again, label = "Submit" }: { bounty: Bounty; online: boolean; again: boolean; label?: string }) {
  const { busy, run } = useHoldAction();
  const [note, setNote] = useState("");
  return (
    <div role="form" aria-label={`Submit to ${bounty.name}`} className="space-y-2">
      {again && <p className="text-foreground/70">Your last submission was declined. You can try again.</p>}
      <Textarea aria-label="Proof or note" placeholder="Your proof or note, for example a link" rows={2} maxLength={MAX_TEXT} value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="text-xs text-foreground/60">Notes travel openly between peers, so leave out anything private.</p>
      <Button type="button" size="sm" disabled={busy || !online || !note.trim()}
        onClick={() => void run(() => submitBounty(bounty, note), "Submitted", "The creator will review it.")}>
        {label}
      </Button>
    </div>
  );
}
