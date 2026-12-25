import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { ENTITY_USER_ID } from "@/lib/entityIdentity";
import { authorOf, authorStanding, type AuthoredKind } from "@/lib/p2p/authorProof";

const WHO: Record<AuthoredKind, string> = { post: "author", comment: "author", project: "owner" };

/** Marks an item that doesn't carry its author's own signature. Shows nothing for one that does. */
export function AuthorProofMark({ kind, item, className = "" }: { kind: AuthoredKind; item: object; className?: string }) {
  const [unproven, setUnproven] = useState(false);
  const author = authorOf(kind, item as Record<string, unknown>);

  useEffect(() => {
    let current = true;
    if (!author || author === ENTITY_USER_ID) { setUnproven(false); return; }
    void authorStanding(kind, item as Record<string, unknown>).then((standing) => {
      if (current) setUnproven(standing !== "proven");
    });
    return () => { current = false; };
  }, [kind, item, author]);

  if (!unproven) return null;
  return (
    <Badge
      variant="outline"
      title={`This ${kind} has no signature from its ${WHO[kind]}, so Swarm Space can't confirm who made it. Most were made before signatures.`}
      className={`border-border/50 px-2 py-0 text-[0.55rem] font-semibold uppercase tracking-[0.2em] text-foreground/60 ${className}`}
    >
      Unverified
    </Badge>
  );
}
