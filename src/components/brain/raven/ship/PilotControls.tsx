/**
 * PilotControls — flying The Raven. The keys and the joystick that walk you
 * about steer her while you are at her controls: ahead and astern, and to
 * either side to turn. Space or the up button climbs, C or the down button
 * comes down, and close to open ground she lands. Holding E, or the button,
 * lets go; she hovers where she is.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { moveInput } from '@/lib/brain/moveInput';
import { PILOT_NOTES, type PilotNote, type RavenFlight } from '@/lib/raven/ship/flight';

const KEYS: Record<string, 'ahead' | 'astern' | 'port' | 'starboard' | 'up' | 'down'> = {
  KeyW: 'ahead', ArrowUp: 'ahead', KeyS: 'astern', ArrowDown: 'astern',
  KeyA: 'port', ArrowLeft: 'port', KeyD: 'starboard', ArrowRight: 'starboard',
  Space: 'up', KeyC: 'down',
};
const LEAVE_MS = 700;

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

type Held = Partial<Record<(typeof KEYS)[string], boolean>>;

export function PilotControls({ raven, mobile }: { raven: RavenFlight; mobile: boolean }) {
  const held = useRef<Held>({});
  const button = useRef(0);
  const [read, setRead] = useState({ speed: 0, climb: 0, height: 0, landed: true, note: null as PilotNote });
  const leave = usePressAndHold(() => raven.leaveControls(), { durationMs: LEAVE_MS });
  const [keyHold, setKeyHold] = useState(0);

  useEffect(() => {
    let eSince: number | null = null;
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = KEYS[e.code];
      if (k) {
        held.current[k] = true;
        // Space would press whichever button was last clicked, or scroll the page.
        if (k === 'up') {
          if (e.target instanceof HTMLButtonElement) e.target.blur();
          e.preventDefault();
        }
      } else if (e.key.toLowerCase() === 'e' && !e.repeat) eSince = performance.now();
    };
    const up = (e: KeyboardEvent) => {
      const k = KEYS[e.code];
      if (k) held.current[k] = false;
      else if (e.key.toLowerCase() === 'e') eSince = null;
    };
    const clear = () => { held.current = {}; button.current = 0; eSince = null; };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', clear);
    let raf = 0;
    let frame = 0;
    const loop = (now: number) => {
      const h = held.current;
      raven.setInput({
        ahead: clamp1((h.ahead ? 1 : 0) - (h.astern ? 1 : 0) + moveInput.fwd),
        turn: clamp1((h.starboard ? 1 : 0) - (h.port ? 1 : 0) + moveInput.right),
        lift: clamp1((h.up ? 1 : 0) - (h.down ? 1 : 0) + button.current),
      });
      const hold = eSince === null ? 0 : Math.min(1, (now - eSince) / LEAVE_MS);
      setKeyHold(hold);
      if (hold === 1) {
        eSince = null;
        raven.leaveControls();
      }
      if (frame++ % 8 === 0) setRead({ ...raven.readout(), note: raven.note() });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', clear);
      raven.setInput({ ahead: 0, turn: 0, lift: 0 });
    };
  }, [raven]);

  const lift = (way: 1 | -1, label: string, icon: React.ReactNode) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        button.current = way;
      }}
      onPointerUp={() => { button.current = 0; }}
      onPointerCancel={() => { button.current = 0; }}
      onLostPointerCapture={() => { button.current = 0; }}
      onContextMenu={(e) => e.preventDefault()}
      className="flex h-14 w-14 touch-none select-none items-center justify-center rounded-full border-2 border-[#c9983f]/70 bg-[#1a130d]/85 text-[#ffd9a0] active:bg-[#4a3a26]"
    >
      {icon}
    </button>
  );

  const hint = read.landed ? (mobile ? 'Hold the up button to lift off' : 'Hold Space to lift off') : read.note && PILOT_NOTES[read.note];
  return (
    <>
      <div
        data-raven-pilot=""
        className="pointer-events-none absolute left-1/2 z-[70] flex w-max max-w-[min(20rem,calc(100vw-8rem))] -translate-x-1/2 flex-col items-center gap-1 text-center text-[#f6ecd9]"
        style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '14.5rem' : '5.5rem'})` }}
      >
        {hint && <p role="status" className="rounded-lg bg-[#1a130d]/85 px-3 py-1.5 text-sm">{hint}</p>}
        <p className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-sm tabular-nums">
          {read.landed ? 'On the ground' : `${Math.round(read.speed * 3.6)} km/h · ${Math.round(read.height)} m up`}
        </p>
        {!mobile && <p className="rounded bg-[#1a130d]/60 px-2 py-0.5 text-xs text-[#d2bf9f]">W S speed · A D turn · Space up · C down</p>}
      </div>
      <div
        data-no-look="true"
        // Phone: under the left thumb, beside the compass. Desktop: beside the joystick.
        className={`absolute z-[90] flex gap-2 ${mobile ? 'left-4' : 'left-32'}`}
        style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '8rem' : '2rem'})` }}
      >
        {lift(1, 'Climb (Space)', <ChevronUp className="h-7 w-7" />)}
        {lift(-1, 'Come down (C)', <ChevronDown className="h-7 w-7" />)}
      </div>
      <button
        type="button"
        data-no-look="true"
        {...leave.bind}
        onClick={(e) => { if (e.detail === 0) raven.leaveControls(); }}
        className="absolute right-4 z-[90] flex min-h-11 touch-none select-none items-center gap-2 rounded-lg border border-[#6b5230] bg-[#2d241a]/95 px-3 py-2 text-sm font-semibold text-[#ffd9a0]"
        style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '20rem' : '13rem'})` }}
      >
        <HoldProgressRing value={Math.max(leave.progress, keyHold)} />
        Let go {!mobile && <kbd className="rounded border border-[#ffd9a0]/60 px-1.5 text-xs">E</kbd>}
      </button>
    </>
  );
}
