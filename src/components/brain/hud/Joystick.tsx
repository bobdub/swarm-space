/**
 * Joystick — the one on-screen joystick, for a mouse and a finger alike, at
 * the lower right with the action buttons (`ActionDock`) under it. It follows
 * only the pointer that took hold of it, so another finger can press, hold or
 * look about at the same time.
 */
import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { CrewJoystickSkin } from '@/components/brain/sea/ShipWheel';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { moveInput } from '@/lib/brain/moveInput';

/** How far the knob travels, as a share of the radius. */
const TRAVEL = 0.7;

export function Joystick() {
  const knob = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const letGo = useCallback(() => {
    pointer.current = null;
    moveInput.fwd = 0;
    moveInput.right = 0;
    if (knob.current) knob.current.style.transform = '';
  }, []);
  // Put away or left mid-drag, its release never comes.
  useEffect(() => {
    window.addEventListener('blur', letGo);
    return () => { window.removeEventListener('blur', letGo); letGo(); };
  }, [letGo]);

  const steer = (e: ReactPointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const max = (r.width / 2) * TRAVEL || 1;
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const far = Math.hypot(dx, dy) / max;
    if (far > 1) { dx /= far; dy /= far; }
    moveInput.right = dx / max;
    moveInput.fwd = -dy / max;
    if (knob.current) knob.current.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const end = (e: ReactPointerEvent<HTMLElement>) => { if (e.pointerId === pointer.current) letGo(); };

  return (
    <div
      {...NO_LOOK}
      data-testid="joystick"
      title="Drag to move"
      onPointerDown={(e) => {
        if (e.button > 0 || pointer.current !== null) return;
        pointer.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
        steer(e);
      }}
      onPointerMove={(e) => { if (e.pointerId === pointer.current) steer(e); }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onContextMenu={(e) => e.preventDefault()}
      // z-[90] sits above the live-chat tray (z-50).
      className="absolute right-4 z-[90] flex h-24 w-24 cursor-pointer touch-none select-none items-center justify-center rounded-full border-2 border-accent/40 bg-background/80"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 8rem)', WebkitTouchCallout: 'none' }}
    >
      <div ref={knob} className="pointer-events-none h-10 w-10 rounded-full bg-[hsla(180,90%,60%,0.5)] transition-transform duration-75" />
      <CrewJoystickSkin />
    </div>
  );
}
