/**
 * AvWindow — the call's one floating window, in the Brain and on every page
 * while Brain-synced. It shows while anybody's camera or screen is on, hidden
 * cameras included, so there is a tile to show them again from. Drag it
 * by the header, resize it from the corner (it reopens where it was left),
 * expand it to the whole page, or dock it to a pill. Docked, nothing in it is
 * drawn and hidden shares stop being sent. The X closes everybody else's
 * shares, and the window with them if nothing else is on; WatchAgainButton, in
 * the call's bar and the Brain's top row, opens them again.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Maximize2, Minimize2, MonitorUp, Video, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CONTROLS_LEFT_PX, CONTROLS_TOP_PX } from '@/lib/brain/actionDock';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { useFloatingRect, type FloatingRect } from '@/hooks/useFloatingRect';
import { AvStage, shareLabel } from './AvStage';
import type { AvPerson } from './avPeople';
import { closeShare, useShownPeople } from './closedShares';

interface AvWindowProps {
  people: AvPerson[];
  /** Pixels above the bottom edge to keep clear (e.g. the Brain's joystick and action buttons). */
  dockBottomPx?: number;
  /** Where the docked pill sits, in pixels above the bottom edge. */
  pillBottomPx?: number;
}

const HEADER_H = 29;
/** Narrower than this a share counts as shrunken, and the small picture is enough. */
export const FULL_SHARE_MIN_W = 400;

/** First opening: bottom right, larger while there is a screen to read. */
function openingRect(sharing: boolean, bottomPx: number) {
  return (vw: number, vh: number): FloatingRect => {
    const wide = sharing && vw >= 768;
    const w = Math.min(wide ? 480 : 288, vw - 32);
    const h = Math.round((w * 9) / 16) + HEADER_H + (sharing ? 60 : 0);
    return { x: vw - w - 16, y: vh - bottomPx - h, w, h };
  };
}

/** Where it was left, unless that is over the controls kept clear in the lower right: then just above them. */
function clearOfCorner(bottomPx: number) {
  return (r: FloatingRect, vw: number, vh: number): FloatingRect => {
    const floor = vh - bottomPx;
    if (bottomPx < CONTROLS_TOP_PX || r.y + r.h <= floor || r.x + r.w <= vw - CONTROLS_LEFT_PX) return r;
    const h = Math.min(r.h, floor - 8);
    return { ...r, y: floor - h, h };
  };
}

export function AvWindow({ people: everyone, dockBottomPx = 16, pillBottomPx = 16 }: AvWindowProps) {
  const people = useShownPeople(everyone);
  const [docked, setDocked] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // A share that has just begun brings a docked window back.
  const sharers = people.filter((p) => p.screen);
  const sharerIds = sharers.map((p) => p.id).join('|');
  const known = useRef(sharerIds);
  useEffect(() => {
    const before = new Set(known.current.split('|'));
    known.current = sharerIds;
    if (sharerIds.split('|').some((id) => id && !before.has(id))) setDocked(false);
  }, [sharerIds]);

  if (sharers.length === 0 && !people.some((p) => p.camera || p.cameraHidden)) return null;

  const title = sharers.length > 1
    ? `${sharers.length} screens shared`
    : sharers.length === 1 ? shareLabel(sharers[0]) : 'Call video';
  const Icon = sharers.length > 0 ? MonitorUp : Video;

  if (docked) {
    return createPortal(
      <button
        type="button"
        {...NO_LOOK}
        onClick={() => setDocked(false)}
        aria-label={`Show ${title}`}
        className="fixed right-4 z-40 flex items-center gap-2 rounded-full border border-border bg-card/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-lg hover:bg-muted"
        style={{ bottom: `calc(env(safe-area-inset-bottom, 0px) + ${pillBottomPx}px)` }}
      >
        <Icon className="h-4 w-4 text-primary" />
        <span className="max-w-[10rem] truncate">{title}</span>
      </button>,
      document.body,
    );
  }

  const sharing = sharers.length > 0;
  const theirs = sharers.filter((p) => !p.isSelf);
  return createPortal(
    <Frame
      // Each shape keeps its own place and size.
      key={sharing ? 'share' : 'people'}
      sharing={sharing}
      people={people}
      title={title}
      icon={<Icon className="h-3.5 w-3.5 shrink-0 text-primary" />}
      dockBottomPx={dockBottomPx}
      expanded={expanded}
      onExpand={() => setExpanded((v) => !v)}
      onDock={() => { setDocked(true); setExpanded(false); }}
      closeLabel={theirs.length > 1 ? 'Close the shared screens' : `Close ${theirs.length ? shareLabel(theirs[0]) : ''}`}
      onClose={theirs.length > 0 ? () => { theirs.forEach((p) => closeShare(p.screen!)); setExpanded(false); } : undefined}
    />,
    document.body,
  );
}

function Frame({ sharing, people, title, icon, dockBottomPx, expanded, onExpand, onDock, closeLabel, onClose }: {
  sharing: boolean;
  people: AvPerson[];
  title: string;
  icon: React.ReactNode;
  dockBottomPx: number;
  expanded: boolean;
  onExpand: () => void;
  onDock: () => void;
  closeLabel: string;
  /** Set while somebody else's screen is on show. */
  onClose?: () => void;
}) {
  const { rect, style, beginMove, beginResize } = useFloatingRect({
    storageKey: `swarm:av-window:${sharing ? 'share' : 'people'}`,
    minW: 220,
    minH: 150,
    initial: openingRect(sharing, dockBottomPx),
    settle: clearOfCorner(dockBottomPx),
  });
  return (
    <div
      role="region"
      aria-label={title}
      {...NO_LOOK}
      // Opaque on purpose: a blur over the live 3D world is recomputed every frame.
      className={cn('fixed flex flex-col overflow-hidden rounded-lg border border-border bg-card text-foreground shadow-xl', expanded ? 'inset-2 z-50' : 'z-40')}
      style={expanded ? undefined : style}
    >
      <div
        onPointerDown={expanded ? undefined : beginMove}
        className={cn('flex shrink-0 items-center gap-1 border-b border-border px-2 py-1 text-xs', !expanded && 'cursor-move touch-none select-none')}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <button type="button" onClick={onExpand} className="rounded p-1 hover:bg-muted" aria-label={expanded ? 'Shrink call video' : 'Show call video full size'}>
          {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
        <button type="button" onClick={onDock} className="rounded p-1 hover:bg-muted" aria-label="Dock call video to the bottom" title="Dock to bottom">
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded p-1 hover:bg-destructive hover:text-destructive-foreground" aria-label={closeLabel} title={closeLabel}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <AvStage people={people} shareView={expanded || rect.w >= FULL_SHARE_MIN_W ? 'full' : 'preview'} className="flex-1" />
      {!expanded && (
        <div
          onPointerDown={beginResize}
          className="absolute bottom-0 right-0 h-4 w-4 cursor-se-resize touch-none rounded-br-lg bg-gradient-to-br from-transparent to-primary/60"
          aria-label="Resize call video"
        />
      )}
    </div>
  );
}
