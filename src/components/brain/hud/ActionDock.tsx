/**
 * ActionDock — everything you press while playing, small, in two rows under
 * the joystick at the lower right.
 *
 * `GameAction` is one button. Draw it wherever its rules live; it appears in
 * the dock. Every button answers to the press itself, never to a click: a
 * phone makes no click for a second finger, so a button that waited for one
 * would be dead while the other thumb is on the joystick.
 */
import { useCallback, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import type { PressAndHold } from '@/hooks/usePressAndHold';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { setDockRow, useDockRow, type DockRow } from '@/lib/brain/actionDock';
import { cn } from '@/lib/utils';

/** `chatOver`: a phone's chat covers the upper row, so only the prompts stay, under its edge. */
export function ActionDock({ chatOver = false }: { chatOver?: boolean }) {
  const steady = useCallback((el: HTMLElement | null) => setDockRow('steady', el), []);
  const prompt = useCallback((el: HTMLElement | null) => setDockRow('prompt', el), []);
  // Both rows keep their height, so run and jump never move when a prompt
  // comes or goes. Neither wraps, which would push a button up behind the
  // joystick: with many at once they narrow instead. The upper row passes over
  // the compass in the lower left corner; the lower one stops beside it.
  const row = 'h-10 items-center justify-end gap-1';
  return (
    <div
      data-testid="action-dock"
      {...NO_LOOK}
      className={`pointer-events-none absolute right-4 flex w-max flex-col items-end gap-1 ${chatOver ? 'z-20' : 'z-[70]'}`}
      style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${chatOver ? '1rem' : '2.25rem'})` }}
    >
      <div ref={steady} data-testid="dock-steady" className={`${row} max-w-[calc(100vw-2rem)] ${chatOver ? 'hidden' : 'flex'}`} />
      <div ref={prompt} data-testid="dock-prompt" className={`flex ${row} max-w-[calc(100vw-6.5rem)]`} />
    </div>
  );
}

type Press = (e: ReactPointerEvent<HTMLElement>) => void;

interface GameActionProps {
  row?: DockRow;
  /** What it does, for a screen reader. */
  label: string;
  /** Words on the button. Left out, it is a round button with its icon alone. */
  text?: string;
  icon?: ReactNode;
  title?: string;
  testId?: string;
  /** Low numbers stand further left, away from the thumb. */
  order?: number;
  disabled?: boolean;
  /** Lit up: something is happening now. */
  on?: boolean;
  /** Something is wrong or cannot be done. */
  alert?: boolean;
  /** Acts the moment it is pressed. */
  onPress?: () => void;
  /** Acts when let go over the button, for what opens a window or can't be taken back. */
  onRelease?: () => void;
  /** Held down: the handlers, and the ring's fill (0 to 1) if it has one. */
  hold?: Partial<PressAndHold['bind']> & { onLostPointerCapture?: Press };
  progress?: number;
  /** For a screen reader or the Enter key, which cannot hold. */
  onKeyboard?: () => void;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export function GameAction({
  row = 'prompt', label, text, icon, title, testId, order, disabled, on, alert, onPress, onRelease, hold, progress, onKeyboard,
  className, style, children,
}: GameActionProps) {
  const target = useDockRow(row);
  /** The pointer whose press began on this button. */
  const pressed = useRef<number | null>(null);
  if (!target) return null;
  return createPortal(
    <button
      type="button"
      aria-label={label}
      title={title}
      data-testid={testId}
      disabled={disabled}
      {...hold}
      onPointerDown={(e) => {
        if (e.button > 0) return;
        if (hold?.onPointerDown) { hold.onPointerDown(e); return; }
        e.preventDefault();
        e.stopPropagation();
        pressed.current = e.pointerId;
        onPress?.();
      }}
      onPointerUp={(e) => {
        hold?.onPointerUp?.(e);
        const mine = e.pointerId === pressed.current;
        if (mine) pressed.current = null;
        if (!onRelease || !mine) return;
        // A finger's press stays with the button it began on, so ask where it ended.
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) onRelease();
      }}
      onPointerCancel={(e) => {
        hold?.onPointerCancel?.(e);
        if (e.pointerId === pressed.current) pressed.current = null;
      }}
      // A click with no pointer behind it is a key or a screen reader.
      onClick={(e) => {
        e.stopPropagation();
        if (e.detail === 0) (onKeyboard ?? onPress ?? onRelease)?.();
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        'pointer-events-auto relative flex h-10 min-w-8 max-w-full shrink touch-none select-none items-center justify-center gap-1 overflow-hidden rounded-full border text-[11px] font-semibold tracking-normal text-foreground [&_span]:tracking-normal',
        text ? 'px-2' : 'w-10',
        alert ? 'border-destructive/60' : 'border-accent/50',
        on ? 'bg-secondary/90' : 'bg-background/80',
        disabled && 'opacity-60',
        className,
      )}
      style={{ order, WebkitTouchCallout: 'none', ...style }}
    >
      {progress !== undefined && !disabled && <span className="shrink-0"><HoldProgressRing value={progress} size={16} /></span>}
      {icon}
      {/* The words stay put while the ring fills: a button that shrank under a held finger could slip out from under it. */}
      {text && <span className="min-w-0 truncate">{text}</span>}
      {children}
    </button>,
    target,
  );
}
