import { useEffect, useMemo, useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/Avatar";
import { getAll } from "@/lib/store";
import { getConnectedUserIds } from "@/lib/connections";
import { inviteProjectGuest } from "@/lib/projects";
import { toast } from "@/hooks/use-toast";
import type { Project, User } from "@/types";

interface InviteGuestPanelProps {
  project: Project;
  ownerId: string;
  onInvited: () => void;
}

/**
 * Owner-only picker to invite someone into a project as a guest. People you
 * are connected with are listed first; anyone else this node knows about can
 * be found by name.
 */
export function InviteGuestPanel({ project, ownerId, onInvited }: InviteGuestPanelProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [connectedIds, setConnectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [invitingId, setInvitingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [all, connected] = await Promise.all([
        getAll<User>("users").catch(() => [] as User[]),
        getConnectedUserIds(ownerId).catch(() => [] as string[]),
      ]);
      if (!active) return;
      setUsers(all);
      setConnectedIds(new Set(connected));
    })();
    return () => {
      active = false;
    };
  }, [ownerId]);

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users
      .filter((u) => u.id && !project.members.includes(u.id) && u.id !== project.owner)
      .filter((u) => {
        if (!q) return connectedIds.has(u.id);
        return `${u.username ?? ""} ${u.displayName ?? ""}`.toLowerCase().includes(q);
      })
      .sort((a, b) => Number(connectedIds.has(b.id)) - Number(connectedIds.has(a.id)))
      .slice(0, 8);
  }, [users, connectedIds, query, project.members, project.owner]);

  const handleInvite = async (guest: User) => {
    setInvitingId(guest.id);
    try {
      await inviteProjectGuest(project.id, guest.id);
      toast({
        title: "Guest invited",
        description: `${guest.displayName || guest.username} can now open "${project.name}".`,
      });
      onInvited();
    } catch (error) {
      toast({
        title: "Could not invite guest",
        description: error instanceof Error ? error.message : "Please try again",
        variant: "destructive",
      });
    } finally {
      setInvitingId(null);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-[hsla(174,59%,56%,0.15)] bg-[hsla(245,70%,10%,0.4)] p-4">
      <div>
        <p className="text-sm font-semibold text-foreground">Invite a guest</p>
        <p className="text-xs text-foreground/60">
          Guests can see and post in this project until you remove them.
        </p>
      </div>
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by name or @username"
        aria-label="Search people to invite"
        className="border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,10%,0.6)]"
      />
      {candidates.length === 0 ? (
        <p className="text-xs text-foreground/50">
          {query.trim()
            ? "Nobody by that name yet. They need to have connected to your node at least once."
            : "Type a name to find someone, or connect with people to see them here."}
        </p>
      ) : (
        <ul className="space-y-2">
          {candidates.map((candidate) => (
            <li key={candidate.id} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar
                  avatarRef={candidate.profile?.avatarRef}
                  username={candidate.username}
                  displayName={candidate.displayName}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm text-foreground">{candidate.displayName || candidate.username}</p>
                  <p className="truncate text-xs text-foreground/50">@{candidate.username}</p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1"
                disabled={invitingId !== null}
                onClick={() => void handleInvite(candidate)}
              >
                {invitingId === candidate.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserPlus className="h-3 w-3" />}
                Invite
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
