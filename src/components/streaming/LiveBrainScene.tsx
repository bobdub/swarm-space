import { Suspense, type ComponentProps } from 'react';
import { Loader2 } from 'lucide-react';
import { lazyWithRetry } from '@/lib/utils/lazyWithRetry';

const BrainUniverseScene = lazyWithRetry(() => import('@/components/brain/BrainUniverseScene'));

/**
 * The Brain world inside a live post. The live dock is mounted on every page,
 * so the 3D world is fetched only when somebody opens the Brain view.
 */
export function LiveBrainScene(props: ComponentProps<typeof BrainUniverseScene>): JSX.Element {
  return (
    <Suspense
      fallback={
        <div role="status" className="flex h-full min-h-[150px] w-full items-center justify-center gap-2 text-sm text-foreground/70">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the Brain…
        </div>
      }
    >
      <BrainUniverseScene {...props} />
    </Suspense>
  );
}
