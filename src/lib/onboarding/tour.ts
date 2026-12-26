/** How far this account is with the tour. Finished or closed on one of a member's devices, it doesn't start on another (`account/recordKinds.ts`). */
import { AccountValue } from "@/lib/account/accountValue";
import { ONBOARDING_STORAGE_KEYS, WALKTHROUGH_STEPS, type WalkthroughStep } from "./constants";

export interface StoredProgress {
  current: WalkthroughStep;
  completed: WalkthroughStep[];
  dismissed?: boolean;
}

export function sanitizeStep(step: unknown): WalkthroughStep {
  return WALKTHROUGH_STEPS.includes(step as WalkthroughStep) ? (step as WalkthroughStep) : WALKTHROUGH_STEPS[0];
}

export const tourDone = new AccountValue<boolean>({ key: ONBOARDING_STORAGE_KEYS.walkthroughDone, parse: (raw) => raw === true });

export const tourProgress = new AccountValue<StoredProgress | null>({
  key: ONBOARDING_STORAGE_KEYS.walkthroughProgress,
  parse: (raw) => {
    const stored = raw as Partial<StoredProgress> | null | undefined;
    if (!stored || typeof stored !== "object") return null;
    return {
      current: sanitizeStep(stored.current),
      completed: [...new Set((Array.isArray(stored.completed) ? stored.completed : []).map(sanitizeStep))],
      dismissed: Boolean(stored.dismissed),
    };
  },
});

export type TourEnd = "done" | "closed";

/** How the tour ended for this account, or null while it hasn't. */
export function tourEndOf(userId: string): TourEnd | null {
  if (tourDone.of(userId)) return "done";
  return tourProgress.of(userId)?.dismissed ? "closed" : null;
}

export function takeTourEnd(userId: string, end: TourEnd): void {
  if (end === "done") { tourDone.put(userId, true); return; }
  const held = tourProgress.of(userId);
  tourProgress.put(userId, { current: held?.current ?? WALKTHROUGH_STEPS[0], completed: held?.completed ?? [], dismissed: true });
}
