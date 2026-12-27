import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { setCameraHidden } from './closedShares';

/** Hides one peer's camera on this device alone, or shows it again. Sits in the top left corner of their tile. */
export function HideCameraButton({ peerId, name, hidden, className }: {
  peerId: string;
  name: string;
  hidden: boolean;
  className?: string;
}) {
  const label = `${hidden ? 'Show' : 'Hide'} ${name}'s camera`;
  const Icon = hidden ? Eye : EyeOff;
  return (
    <button
      type="button"
      onClick={() => setCameraHidden(peerId, !hidden)}
      aria-label={label}
      title={label}
      className={cn('absolute left-0 top-0 h-9 w-9 p-1 text-white', hidden && 'text-primary', className)}
    >
      {/* The circle is smaller than what a finger can hit, so it covers little of a small picture. */}
      <span className={cn('grid h-6 w-6 place-items-center rounded-full border bg-black/60 hover:bg-black', hidden ? 'border-primary/60' : 'border-white/30')}>
        <Icon className="h-3.5 w-3.5" />
      </span>
    </button>
  );
}
