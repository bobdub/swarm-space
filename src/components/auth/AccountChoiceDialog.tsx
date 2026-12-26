import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/useSession";
import { NETWORK } from "@/lib/blockchain/network";
import { SWARM_NETWORK } from "@/lib/blockchain/networkIdentity";
import type { AccountChoice } from "@/lib/session/accountRecords";
import { enterAccount } from "@/lib/session/enterAccount";
import { refreshIdentity } from "@/lib/session/refreshAfterMerge";
import { continueAsGuest, dismissChoices } from "@/lib/session/sessionStore";

/**
 * Asks which saved account to continue with when the app can't know, instead
 * of carrying on signed out. The sign-in page lists the accounts itself.
 */
export function AccountChoiceDialog() {
  const { user, choices } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!choices || pathname === "/auth") return null;
  const fromOriginal = choices.some((choice) => choice.original);

  const enter = async (choice: AccountChoice) => {
    const wasGuest = !!user;
    setBusy(true);
    try {
      const entered = await enterAccount(choice);
      if (!entered) throw new Error("account not found");
      toast.success(`Welcome back, ${entered.displayName ?? entered.username}!`);
      // The page has been speaking for the guest: only a fresh load gives it one identity.
      if (wasGuest) await refreshIdentity();
    } catch (error) {
      console.error("[session] Could not continue with that account", error);
      toast.error("That account could not be opened. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{choices.length === 1 || fromOriginal ? "Continue with your account?" : "Which account is yours?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {fromOriginal
              ? `This address now runs ${NETWORK.name}, a separate chain with its own coins. Your ${SWARM_NETWORK.name} account is still saved in this browser. Continuing copies it here and leaves the original as it is. Your wallet will ask for your password once.`
              : "Guest access is off while an account is saved in this browser. Continue with an account to go on."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-[40vh] space-y-2 overflow-y-auto">
          {choices.map((choice) => (
            <li key={choice.user.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{choice.user.displayName ?? choice.user.username}</div>
                <div className="truncate text-xs text-muted-foreground">@{choice.user.username}</div>
              </div>
              <Button size="sm" disabled={busy} aria-label={`Continue as ${choice.user.username}`} onClick={() => void enter(choice)}>
                Continue
              </Button>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => navigate("/auth")}>Other ways to sign in</Button>
          {fromOriginal
            ? <Button variant="outline" disabled={busy} onClick={continueAsGuest}>Continue as guest</Button>
            : <Button variant="outline" disabled={busy} onClick={dismissChoices}>Not now</Button>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
