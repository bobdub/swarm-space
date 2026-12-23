/**
 * PilotControls — flying The Raven. The keys and the joystick that walk you
 * about steer her while you are at her controls: ahead and astern, and to
 * either side to turn. Space or the up button climbs, C or the down button
 * comes down, and close to open ground she lands. Out in space the same two
 * tip her nose up and down, and she keeps the speed you leave her at. Holding
 * E, or the button, lets go; she stops and hovers where she is.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { HoldProgressRing } from '@/components/ui/HoldProgressRing';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { moveInput } from '@/lib/brain/moveInput';
import { courseLine, groundCall, nextWorld, skyLine } from './CrewHud';
import { PILOT_NOTES, type PilotNote, type RavenFlight } from '@/lib/raven/ship/flight';

const KEYS: Record<string, 'ahead' | 'astern' | 'port' | 'starboard' | 'up' | 'down'> = {
  KeyW: 'ahead', ArrowUp: 'ahead', KeyS: 'astern', ArrowDown: 'astern',
  KeyA: 'port', ArrowLeft: 'port', KeyD: 'starboard', ArrowRight: 'starboard',
  Space: 'up', KeyC: 'down',
};
const LEAVE_MS = 700;
/** With the page out of sight this long (ms), the pilot has let go. */
const AWAY_MS = 10_000;

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

type Held = Partial<Record<(typeof KEYS)[string], boolean>>;

export function PilotControls({ raven, mobile }: { raven: RavenFlight; mobile: boolean }) {
  const held = useRef<Held>({});
  const button = useRef(0);
  const [read, setRead] = useState({ speed: 0, climb: 0, height: 0, landed: true, space: false, sky: null as string | null, note: null as PilotNote, course: null as string | null, call: null as string | null });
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
    // No frames run while the page is hidden: she stops, and soon the controls are free for someone else.
    let away = 0;
    const onHide = () => {
      window.clearTimeout(away);
      if (!document.hidden) return;
      clear();
      raven.setInput({ ahead: 0, turn: 0, lift: 0 });
      away = window.setTimeout(() => raven.leaveControls(), AWAY_MS);
    };
    document.addEventListener('visibilitychange', onHide);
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
      if (frame++ % 8 === 0) {
        const now = raven.readout();
        const call = !now.landed && !now.space && raven.crew.manned('lookout') ? groundCall(raven.groundBelow()) : null;
        setRead({ ...now, sky: skyLine(raven), note: raven.note(), course: courseLine(raven), call });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', onHide);
      window.clearTimeout(away);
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
      className="flex h-11 w-11 shrink-0 touch-none select-none items-center justify-center rounded-full border border-[#c9983f]/70 bg-[#1a130d]/85 text-[#ffd9a0] active:bg-[#4a3a26]"
    >
      {icon}
    </button>
  );

  // Why she won't do as asked, never how to fly her: the keys are in the builder's Options tab.
  const note = !read.landed && read.note && PILOT_NOTES[read.note];
  return (
    <>
      <div
        data-raven-pilot=""
        className="pointer-events-none absolute left-1/2 z-[70] flex w-max max-w-[min(20rem,calc(100vw-8rem))] -translate-x-1/2 flex-col items-center gap-1 text-center text-[#f6ecd9]"
        style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
      >
        {note && <p role="status" className="rounded-lg bg-[#1a130d]/85 px-3 py-1.5 text-sm">{note}</p>}
        <p className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-sm tabular-nums">
          {read.landed ? 'On the ground' : `${Math.round(read.speed * 3.6)} km/h · ${read.space && read.height >= 1000 ? `${(read.height / 1000).toFixed(1)} km` : `${Math.round(read.height)} m`} up`}
        </p>
        {read.sky && (
          <button
            type="button"
            data-raven-sky=""
            data-no-look="true"
            title="Next world"
            onClick={(e) => { nextWorld(raven); e.currentTarget.blur(); }}
            className="pointer-events-auto flex min-h-11 items-center gap-1 rounded-lg bg-[#1a130d]/75 pl-3 pr-1.5 text-sm tabular-nums text-[#ffc56a] sm:min-h-8"
          >
            {read.sky}<ChevronRight aria-label="Next world" className="h-4 w-4 shrink-0" />
          </button>
        )}
        {read.course && <p data-raven-course="" className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-sm tabular-nums text-[#ffc56a]">{read.course}</p>}
        {read.call && <p className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-xs">Lookout: {read.call}</p>}
      </div>
      {/* The same places as a boat's wheel (sea/ShipWheel.tsx): joystick above, compass and "Let go" below. */}
      <div
        data-no-look="true"
        className="absolute right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+6.25rem)] z-[90] flex h-11 w-28 items-center justify-center gap-1"
      >
        {lift(1, read.space ? 'Nose up (Space)' : 'Climb (Space)', <ChevronUp className="h-5 w-5" />)}
        {lift(-1, read.space ? 'Nose down (C)' : 'Come down (C)', <ChevronDown className="h-5 w-5" />)}
      </div>
      <button
        type="button"
        data-no-look="true"
        {...leave.bind}
        onClick={(e) => { if (e.detail === 0) raven.leaveControls(); }}
        className="absolute right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] z-[90] flex h-9 w-28 touch-none select-none items-center justify-center gap-1.5 rounded-full border border-[#6b5230] bg-[#2d241a]/95 px-2 text-xs font-semibold text-[#ffd9a0]"
      >
        <HoldProgressRing value={Math.max(leave.progress, keyHold)} size={16} />
        Let go {!mobile && <kbd className="rounded border border-[#ffd9a0]/60 px-1.5 text-xs">E</kbd>}
      </button>
    </>
  );
}
