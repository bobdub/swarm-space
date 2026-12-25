import { Loader2, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** One square button of a call's control bar: mic, camera, screen and the like. */
export function CallControl({ icon: Icon, text, label, on, busy = false, disabled = false, badge = 0, onClick }: {
  icon: LucideIcon;
  text: string;
  label: string;
  on: boolean;
  busy?: boolean;
  disabled?: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant={on ? 'secondary' : 'outline'}
      aria-label={label}
      aria-pressed={on}
      title={label}
      disabled={busy || disabled}
      onClick={onClick}
      className="relative h-14 w-14 flex-col gap-0.5 rounded-xl px-0 text-[11px] sm:w-16"
    >
      {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icon className="h-5 w-5" />}
      {text}
      {badge > 0 && (
        <span aria-hidden className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 text-primary-foreground">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </Button>
  );
}
