import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { WALKTHROUGH_STEPS, type WalkthroughStep } from "@/lib/onboarding/constants";
import { onMemberChange } from "@/lib/account/accountValue";
import { sanitizeStep, tourProgress, type StoredProgress } from "@/lib/onboarding/tour";
import { useOnboarding } from "./OnboardingContext";

interface WalkthroughState {
  currentStep: WalkthroughStep;
  completedSteps: WalkthroughStep[];
  isActive: boolean;
  isDismissed: boolean;
}

interface WalkthroughContextValue {
  state: WalkthroughState;
  start: () => void;
  completeStep: (step?: WalkthroughStep) => void;
  goToStep: (step: WalkthroughStep) => void;
  dismiss: () => void;
  resume: () => void;
  reset: () => void;
}

const defaultState: WalkthroughState = {
  currentStep: WALKTHROUGH_STEPS[0],
  completedSteps: [],
  isActive: false,
  isDismissed: false,
};

const CORE_WALKTHROUGH_STEPS = WALKTHROUGH_STEPS.filter(
  (step) => step !== "done",
);

// Same HMR seam as StreamingContext/OnboardingContext: keep one context
// identity so a hot-updated consumer cannot lose the mounted provider.
const WalkthroughContext: React.Context<WalkthroughContextValue | undefined> =
  import.meta.hot?.data.walkthroughContext ??
  createContext<WalkthroughContextValue | undefined>(
  undefined,
);
if (import.meta.hot) import.meta.hot.data.walkthroughContext = WalkthroughContext;

const readStoredProgress = (): StoredProgress | null => tourProgress.get();
const writeStoredProgress = (progress: StoredProgress | null) => tourProgress.set(progress);

function nextStepAfter(step: WalkthroughStep): WalkthroughStep {
  const currentIndex = WALKTHROUGH_STEPS.indexOf(step);
  if (currentIndex === -1) {
    return WALKTHROUGH_STEPS[0];
  }

  return WALKTHROUGH_STEPS[Math.min(currentIndex + 1, WALKTHROUGH_STEPS.length - 1)];
}

// eslint-disable-next-line react-refresh/only-export-components
export const __nextStepAfterForTests = nextStepAfter;
// eslint-disable-next-line react-refresh/only-export-components
export const __readStoredProgressForTests = readStoredProgress;
// eslint-disable-next-line react-refresh/only-export-components
export const __writeStoredProgressForTests = writeStoredProgress;

export function WalkthroughProvider({ children }: { children: ReactNode }) {
  const { state: onboardingState, markWalkthroughDone } = useOnboarding();
  const [state, setState] = useState<WalkthroughState>(() => defaultState);

  useEffect(() => {
    const show = () => {
      const stored = readStoredProgress();
      const done = onboardingState.walkthroughDone;
      setState((previous) => {
        if (stored) {
          return {
            ...previous,
            currentStep: stored.current,
            completedSteps: stored.completed,
            isActive: !done && !stored.dismissed,
            isDismissed: Boolean(stored.dismissed),
          };
        }
        return done ? { currentStep: "done", completedSteps: WALKTHROUGH_STEPS.slice(), isActive: false, isDismissed: false } : previous;
      });
    };
    show();
    const offMember = onMemberChange(() => { setState(defaultState); show(); });
    // Closed on the member's other device. What is done here is already on screen.
    const offTour = tourProgress.subscribe(() => {
      if (!readStoredProgress()?.dismissed) return;
      queueMicrotask(() => setState((previous) => (previous.isDismissed ? previous : { ...previous, isActive: false, isDismissed: true })));
    });
    return () => { offMember(); offTour(); };
  }, [onboardingState.walkthroughDone]);

  const writeProgress = useCallback(
    (updater: (progress: StoredProgress | null) => StoredProgress | null) => {
      const stored = readStoredProgress();
      const next = updater(stored);
      writeStoredProgress(next);
    },
    [],
  );

  const start = useCallback(() => {
    setState((previous) => {
      const completedSet = new Set(previous.completedSteps);
      const firstIncomplete = CORE_WALKTHROUGH_STEPS.find(
        (step) => !completedSet.has(step),
      );

      const current = firstIncomplete ?? "done";

      writeProgress(() => ({
        current,
        completed: Array.from(completedSet),
        dismissed: false,
      }));

      return {
        currentStep: current,
        completedSteps: Array.from(completedSet),
        isActive: current !== "done",
        isDismissed: false,
      };
    });
  }, [writeProgress]);

  const completeStep = useCallback(
    (step?: WalkthroughStep) => {
      setState((previous) => {
        const target = step ?? previous.currentStep;
        const completedSet = new Set(previous.completedSteps);
        completedSet.add(target);

        const coreCompleted = CORE_WALKTHROUGH_STEPS.every((checkpoint) =>
          completedSet.has(checkpoint),
        );

        if (coreCompleted) {
          completedSet.add("done");
        }

        const nextStep = coreCompleted
          ? "done"
          : nextStepAfter(target ?? previous.currentStep);

        const updatedState: WalkthroughState = {
          currentStep: nextStep,
          completedSteps: Array.from(completedSet),
          isActive: !coreCompleted,
          isDismissed: false,
        };

        writeProgress(() => ({
          current: updatedState.currentStep,
          completed: updatedState.completedSteps,
          dismissed: false,
        }));

        if (coreCompleted && !onboardingState.walkthroughDone) {
          markWalkthroughDone(true);
        }

        return updatedState;
      });
    },
    [markWalkthroughDone, onboardingState.walkthroughDone, writeProgress],
  );

  const goToStep = useCallback((step: WalkthroughStep) => {
    setState((previous) => {
      const next = sanitizeStep(step);
      writeProgress((stored) => ({
        current: next,
        completed: stored?.completed ?? previous.completedSteps,
        dismissed: stored?.dismissed ?? previous.isDismissed,
      }));

      return {
        ...previous,
        currentStep: next,
        isActive: next !== "done" && !previous.isDismissed,
      };
    });
  }, [writeProgress]);

  const dismiss = useCallback(() => {
    setState((previous) => {
      writeProgress((stored) => ({
        current: stored?.current ?? previous.currentStep,
        completed: stored?.completed ?? previous.completedSteps,
        dismissed: true,
      }));

      return {
        ...previous,
        isActive: false,
        isDismissed: true,
      };
    });
  }, [writeProgress]);

  const resume = useCallback(() => {
    setState((previous) => {
      const completedSet = new Set(previous.completedSteps);
      const firstIncomplete = CORE_WALKTHROUGH_STEPS.find(
        (step) => !completedSet.has(step),
      );
      const current = firstIncomplete ?? previous.currentStep;

      writeProgress((stored) => ({
        current,
        completed: stored?.completed ?? previous.completedSteps,
        dismissed: false,
      }));

      return {
        ...previous,
        currentStep: current,
        isActive: current !== "done",
        isDismissed: false,
      };
    });
  }, [writeProgress]);

  const reset = useCallback(() => {
    writeStoredProgress(null);
    markWalkthroughDone(false);
    setState(defaultState);
  }, [markWalkthroughDone]);

  const value = useMemo<WalkthroughContextValue>(
    () => ({ state, start, completeStep, goToStep, dismiss, resume, reset }),
    [state, start, completeStep, goToStep, dismiss, resume, reset],
  );

  return (
    <WalkthroughContext.Provider value={value}>
      {children}
    </WalkthroughContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWalkthrough() {
  const context = useContext(WalkthroughContext);
  if (!context) {
    throw new Error("useWalkthrough must be used within a WalkthroughProvider");
  }

  return context;
}
