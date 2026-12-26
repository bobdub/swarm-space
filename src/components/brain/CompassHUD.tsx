import { useEffect, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { compassPoint, formatBearing, getViewHeading } from '@/lib/brain/navigation';

/**
 * CSS-only compass bezel pinned to the bottom-left of the canvas. Reads
 * the player's facing (radians clockwise from true north, published by
 * the camera rig) every animation frame and turns the dial so "N" points
 * at true north relative to the view. Tap to open the mini-map.
 */
interface Props {
  selfId: string;
  onOpenMap: () => void;
}

export function CompassHUD({ selfId, onOpenMap }: Props) {
  const [heading, setHeading] = useState(0);
  const raf = useRef(0);

  useEffect(() => {
    const tick = () => {
      // Which way you face, measured from true north by the camera rig.
      const h = getViewHeading();
      if (h !== null) setHeading((prev) => (Math.abs(prev - h) > 0.002 ? h : prev));
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [selfId]);

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      // On the press, as in the action dock: a second finger makes no click.
      onPointerDown={(e) => { if (e.button === 0) onOpenMap(); }}
      onClick={(e) => { if (e.detail === 0) onOpenMap(); }}
      aria-label={`Open map. Facing ${compassPoint(heading)} ${formatBearing(heading)}`}
      title={`Facing ${compassPoint(heading)} ${formatBearing(heading)}`}
      // The lower left corner: the joystick and the action buttons have the right.
      className="absolute left-4 z-[70] h-14 w-14 rounded-full border-2 border-accent/40 bg-background/80"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}
    >
      <div
        className="relative flex h-full w-full items-center justify-center"
        style={{ transform: `rotate(${-heading}rad)`, transition: 'transform 80ms linear' }}
      >
        <Compass className="h-4 w-4 text-accent" />
        <span className="absolute top-0.5 text-[8px] font-bold text-destructive">N</span>
      </div>
    </Button>
  );
}