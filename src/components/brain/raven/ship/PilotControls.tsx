/**
 * PilotControls — flying The Raven. The keys and the joystick that walk you
 * about steer her while you are at her controls: ahead and astern, and to
 * either side to turn. Space or the up button climbs, C or the down button
 * comes down, and close to open ground she lands. Out in space the same two
 * tip her nose up and down, and she keeps the speed you leave her at. Holding
 * E, or the button, lets go; she stops and hovers where she is. Autopilot has
 * her fly to a place you choose, whether you stay or not, until you steer.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Navigation } from 'lucide-react';
import { GameAction } from '@/components/brain/hud/ActionDock';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { moveInput } from '@/lib/brain/moveInput';
import { PlacePicks, courseLine, groundCall, nextWorld, places, skyLine } from './CrewHud';
import { sayFar } from '@/lib/raven/ship/crew';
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
/** Out between the worlds she does thousands of kilometres a second. */
const saySpeed = (v: number) => (v < 10_000 ? `${Math.round(v * 3.6).toLocaleString('en')} km/h` : `${Math.round(v / 1000).toLocaleString('en')} km/s`);
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

type Held = Partial<Record<(typeof KEYS)[string], boolean>>;

export function PilotControls({ raven, mobile }: { raven: RavenFlight; mobile: boolean }) {
  const held = useRef<Held>({});
  const button = useRef(0);
  const [read, setRead] = useState({ speed: 0, climb: 0, height: 0, landed: true, space: false, sky: null as string | null, note: null as PilotNote, course: null as string | null, call: null as string | null, auto: null as string | null });
  /** The places to choose from, while the pilot chooses. */
  const [picks, setPicks] = useState<ReturnType<typeof places> | null>(null);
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
        setRead({ ...now, sky: skyLine(raven), note: raven.note(), course: courseLine(raven), call, auto: raven.autopilot()?.name ?? null });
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
    <GameAction
      row="steady"
      label={label}
      title={label}
      hold={{
        onPointerDown: (e) => {
          e.preventDefault();
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
          button.current = way;
        },
        onPointerUp: () => { button.current = 0; },
        onPointerCancel: () => { button.current = 0; },
        onLostPointerCapture: () => { button.current = 0; },
      }}
      icon={icon}
    />
  );

  // Why she won't do as asked, never how to fly her: the keys are in the builder's Options tab.
  const note = read.note && (!read.landed || read.note === 'anchor') && PILOT_NOTES[read.note];
  const choosing = !!picks && !read.auto;
  return (
    <>
      <div
        data-raven-pilot=""
        className="pointer-events-none absolute left-1/2 z-[70] flex w-max max-w-[min(20rem,calc(100vw-8rem))] -translate-x-1/2 flex-col items-center gap-1 text-center text-[#f6ecd9]"
        style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${mobile ? '16.5rem' : '5.5rem'})` }}
      >
        {choosing && (
          <div role="group" aria-label="Autopilot: where to?" data-raven-picks="" className="flex flex-col items-center gap-1.5">
            {/* A phone has no room for it under the day and crew cards. */}
            {!mobile && <p className="rounded-lg bg-[#1a130d]/85 px-3 py-1.5 text-sm">Where to? She flies there and lands by herself.</p>}
            <PlacePicks raven={raven} marks={picks!} onPick={(m) => { raven.startAutopilot(m.label, m.n); setPicks(null); }} />
          </div>
        )}
        {read.auto && <p role="status" data-raven-auto="" className="rounded-lg bg-[#1a130d]/85 px-3 py-1.5 text-sm"><strong className="text-[#ffc56a]">Autopilot</strong> · {read.auto}</p>}
        {note && <p role="status" className="rounded-lg bg-[#1a130d]/85 px-3 py-1.5 text-sm">{note}</p>}
        {!choosing && <p className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-sm tabular-nums">
          {read.landed ? 'On the ground' : `${saySpeed(read.speed)} · ${read.space && read.height >= 1000 ? sayFar(read.height) : `${Math.round(read.height)} m`} up`}
        </p>}
        {!choosing && read.sky && (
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
        {!choosing && read.course && <p data-raven-course="" className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-sm tabular-nums text-[#ffc56a]">{read.course}</p>}
        {read.call && <p className="rounded-lg bg-[#1a130d]/75 px-3 py-1 text-xs">Lookout: {read.call}</p>}
      </div>
      {lift(1, read.space ? 'Nose up (Space)' : 'Climb (Space)', <ChevronUp className="h-4 w-4" />)}
      {lift(-1, read.space ? 'Nose down (C)' : 'Come down (C)', <ChevronDown className="h-4 w-4" />)}
      <GameAction
        testId="raven-autopilot"
        label={read.auto ? 'Turn the autopilot off' : 'Autopilot'}
        text="Autopilot"
        title={read.auto ? 'Turn the autopilot off' : 'Choose a place, and she flies there by herself'}
        icon={<Navigation className="h-4 w-4 shrink-0" />}
        on={!!read.auto || !!picks}
        onRelease={() => {
          if (raven.autopilot()) { raven.stopAutopilot(); setPicks(null); }
          else setPicks((p) => (p ? null : places(raven)));
        }}
      />
      <GameAction
        testId="raven-let-go"
        label="Let go of the controls"
        text="Let go"
        title="Hold to let go (E)"
        hold={leave.bind}
        progress={Math.max(leave.progress, keyHold)}
        onKeyboard={() => raven.leaveControls()}
      />
    </>
  );
}
