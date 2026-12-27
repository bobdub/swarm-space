import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { inSwarmBrowser } from '@/lib/routing/appLink';

const ACTIONS = ['pointerdown', 'keydown'] as const;

/**
 * Notices a member using SWARM inside Swarm Browser, which is also what SwarmOS runs, for the
 * Irony badge. Opening it is not enough, because the app can start with the computer: it takes a
 * real press or key (`isTrusted`), which a script in the page can't make.
 */
export function IronyBadgeWatch() {
  const { user, isLoading } = useAuth();
  const memberId = !isLoading && user && canUseMemberFeatures(user) ? user.id : null;

  useEffect(() => {
    if (!memberId || !inSwarmBrowser()) return;
    const stop = () => ACTIONS.forEach((name) => window.removeEventListener(name, onAction, true));
    const onAction = (event: Event) => {
      if (!event.isTrusted) return;
      stop();
      void import('@/lib/achievements')
        .then(({ evaluateAchievementEvent }) => evaluateAchievementEvent({ type: 'app:used', userId: memberId }))
        .catch((error) => console.warn('[irony] Failed to record the badge', error));
    };
    ACTIONS.forEach((name) => window.addEventListener(name, onAction, true));
    return stop;
  }, [memberId]);

  return null;
}
