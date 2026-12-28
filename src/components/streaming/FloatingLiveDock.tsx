import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { LivePostBoxBody } from './LivePostBoxBody';
import { useStreaming } from '@/hooks/useStreaming';
import { useFloatingRect, type FloatingRect, type ResizeCorner } from '@/hooks/useFloatingRect';
import {
  getFloatingLiveDock,
  setFloatingLiveDock,
  subscribeFloatingLiveDock,
} from '@/lib/streaming/floatingLiveDockStore';
import { getExistingWebRTCManager } from '@/lib/webrtc/manager';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { cn } from '@/lib/utils';

// A new key: places remembered from the smaller window would open it small again.
const STORAGE_KEY = 'swarm:floating-live-dock-rect:v2';

const CORNERS: Record<ResizeCorner, { place: string; name: string }> = {
  nw: { place: 'left-0 top-0 cursor-nwse-resize rounded-tl-2xl border-l-2 border-t-2', name: 'top left' },
  ne: { place: 'right-0 top-0 cursor-nesw-resize rounded-tr-2xl border-r-2 border-t-2', name: 'top right' },
  sw: { place: 'bottom-0 left-0 cursor-nesw-resize rounded-bl-2xl border-b-2 border-l-2', name: 'bottom left' },
  se: { place: 'bottom-0 right-0 cursor-nwse-resize rounded-br-2xl border-b-2 border-r-2', name: 'bottom right' },
};

function initialRect(vw: number, vh: number): FloatingRect {
  const w = Math.min(760, vw - 16);
  const h = Math.min(860, vh - 16);
  return { x: vw - w - 16, y: Math.min(72, vh - h - 8), w, h };
}

/**
 * App-level floating window that hosts a "popped out" LivePostBox so
 * the live chat survives page navigation. Draggable from its header,
 * resizable from every corner. Position/size persist via
 * localStorage.
 */
export function FloatingLiveDock(): JSX.Element | null {
  const entry = useSyncExternalStore(subscribeFloatingLiveDock, getFloatingLiveDock, () => null);
  const { roomsById } = useStreaming();
  const liveRoom = entry ? roomsById[entry.roomId] ?? entry.room : null;
  const roomEnded = Boolean(
    liveRoom &&
      (liveRoom.state === 'ended' ||
        liveRoom.broadcast?.state === 'ended' ||
        liveRoom.endedAt),
  );

  // When the underlying room ends (host hangs up, last user leaves,
  // peer cleanup, etc.) auto-close the floating window and tell the
  // user so the live doesn't just silently vanish.
  const closedForRoomIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!entry) return;
    if (!roomEnded) return;
    if (closedForRoomIdRef.current === entry.roomId) return;
    closedForRoomIdRef.current = entry.roomId;
    toast.info('Live room ended');
    // Whoever was on stage must not be left with a running camera.
    const manager = getExistingWebRTCManager();
    if (manager && [undefined, entry.roomId].includes(manager.getCurrentRoom()?.id)) manager.stopLocalStream();
    setFloatingLiveDock(null);
  }, [entry, roomEnded]);

  // Put away while its Brain fills the page; the Brain's Live chat button calls it back.
  const [tucked, setTucked] = useState(false);
  const roomId = entry?.roomId;
  useEffect(() => setTucked(false), [roomId]);

  const { style, beginMove, beginResizeFrom } = useFloatingRect({
    storageKey: STORAGE_KEY,
    minW: 340,
    minH: 560,
    initial: initialRect,
  });

  if (!entry || typeof document === 'undefined') return null;
  const headerTitle = (entry.title || liveRoom?.title || 'Live room').trim();

  return createPortal(
    <div
      role="dialog"
      aria-label="Live chat window"
      {...NO_LOOK}
      className="fixed z-[70] flex flex-col overflow-hidden rounded-2xl border border-[hsla(180,80%,60%,0.3)] bg-[hsl(245,70%,8%)] shadow-2xl"
      style={tucked ? { ...style, display: 'none' } : style}
    >
      <div
        onPointerDown={beginMove}
        className="flex h-9 shrink-0 cursor-move touch-none select-none items-center justify-between gap-3 bg-black/45 px-3 text-foreground"
      >
        <span className="min-w-0 truncate text-sm font-semibold">{headerTitle}</span>
        <span className="shrink-0 text-[10px] uppercase tracking-[0.18em] text-foreground/50">Drag · resize</span>
      </div>
      <div className="min-h-0 flex-1 p-1.5">
        <LivePostBoxBody
          room={liveRoom ?? entry.room}
          title={entry.title}
          visibility={entry.visibility}
          floating
          tucked={tucked}
          onTuck={setTucked}
          onDockBack={() => setFloatingLiveDock(null)}
        />
      </div>
      {(Object.keys(CORNERS) as ResizeCorner[]).map((corner) => (
        <div
          key={corner}
          onPointerDown={beginResizeFrom(corner)}
          className={cn('absolute z-20 h-5 w-5 touch-none border-[hsla(180,80%,60%,0.7)]', CORNERS[corner].place)}
          aria-label={`Resize window from the ${CORNERS[corner].name}`}
        />
      ))}
    </div>,
    document.body,
  );
}

export default FloatingLiveDock;