/**
 * useAuthGate — Interaction lockdown for unauthenticated users.
 *
 * Returns a guard function that either runs the callback (if logged in)
 * or shows a prompt directing the user to create an account.
 */

import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";

export function useAuthGate() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();

  const requireAuth = useCallback(
    (action: string, callback?: () => void) => {
      if (user) {
        callback?.();
        return true;
      }

      if (isLoading) {
        toast("Your account is still opening. Try again in a moment.");
        return false;
      }

      toast("Create an account to " + action, {
        action: {
          label: "Sign Up",
          onClick: () => navigate("/auth"),
        },
      });
      return false;
    },
    [user, isLoading, navigate]
  );

  const isLocked = !user;

  return { requireAuth, isLocked, user };
}
