import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  /** `lost`: the graphics went away, and the world returns by itself. */
  reason: 'no-webgl' | 'crashed' | 'lost';
  detail?: string | null;
  onRetry?: () => void;
}

/**
 * Stands where the 3D world would be when it cannot be drawn. It sits behind
 * the Brain's controls, so chat, voice and invites stay usable on top of it.
 */
export function BrainNoWorldNotice({ reason, detail, onRetry }: Props) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-[#05060f] px-6 text-foreground">
      <div role="status" className="flex max-w-sm flex-col items-center gap-3 text-center">
        <AlertTriangle className="h-7 w-7 text-accent" aria-hidden="true" />
        <h2 className="text-lg font-semibold">
          {reason === 'no-webgl' ? 'The 3D world can’t be shown in this browser' : reason === 'lost' ? 'The 3D world is coming back' : 'The 3D world stopped'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {reason === 'no-webgl'
            ? 'This browser can’t use graphics acceleration (WebGL). You are still in the Brain: chat, voice and the invite connection keep working. Turning on hardware acceleration, or opening the link in Chrome, Firefox or Safari, will show the world.'
            : reason === 'lost'
            ? 'This device’s graphics stopped for a moment. The world returns by itself, usually within two minutes. You are still in the Brain: chat, voice and the invite connection keep working.'
            : 'You are still in the Brain: chat, voice and the invite connection keep working.'}
        </p>
        {onRetry && (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
            Try the 3D world again
          </Button>
        )}
        {detail && (
          <details className="w-full text-left text-xs text-muted-foreground">
            <summary className="cursor-pointer text-center">Details</summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2">{detail}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
