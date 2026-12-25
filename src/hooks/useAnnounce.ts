import { useCallback } from 'react';
import { toast } from 'sonner';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAuth } from '@/hooks/useAuth';
import type { News } from '@/lib/announcements/announcePost';

/** Post news about what the member just made. It never fails the launch itself, which is done by then. */
export function useAnnounce(): (news: News) => Promise<void> {
  const { user } = useAuth();
  const { broadcastPost, announceContent } = useP2PContext();
  return useCallback(async (news) => {
    if (!user) return;
    try {
      const { publishNews } = await import('@/lib/announcements/announcePost');
      await publishNews(user, news, { broadcastPost, announceContent });
    } catch (err) {
      console.error('[announce] could not post', err);
      toast.error("It's done, but the post about it couldn't be published.");
    }
  }, [user, broadcastPost, announceContent]);
}
