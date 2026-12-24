/**
 * VectorCanvas — minimal HTML5 Canvas drawing surface for the Lab.
 *
 * SCAFFOLD STAGE — captures freehand strokes into an in-memory point
 * cloud and renders them. Element assignment, UQRC seeding, and live
 * `u(t)` projection arrive in a follow-up. No external drawing libs.
 *
 * No `<form>`. All buttons `type="button"`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { DrawnStroke } from '@/lib/world/labPicture';
import { Eraser, Maximize2, Minimize2 } from 'lucide-react';

type Stroke = DrawnStroke;

interface VectorCanvasProps {
  strokeColor: string;
  /** Called when a stroke commits, with approximate length in canvas px.
   *  Return false to refuse it: the stroke is taken off the canvas. */
  onStrokeCommit?: (lengthPx: number) => boolean | void;
  /** The strokes on the canvas, whenever they change. */
  onStrokesChange?: (strokes: DrawnStroke[]) => void;
  /** Called when the user clears the canvas with the eraser. */
  onClear?: () => void;
  /** Bump to clear the canvas from outside (after a mint, on Reset). */
  clearSignal?: number;
  /** Whether the canvas is taking over the viewport. */
  expanded?: boolean;
  /** Shows the Expand / Fullscreen toggle when provided. */
  onToggleExpand?: () => void;
}

/**
 * Canvas 2D `strokeStyle` does NOT resolve CSS custom properties
 * (`hsl(var(--primary))` evaluates to an invalid color and silently breaks
 * the stroke pass — on some browsers the resulting NaN width crashes the
 * raster. Always feed a concrete hex/rgb to the context.
 */
const FALLBACK_STROKE = '#c084fc'; // soft primary, matches default theme

function safeStroke(color: string): string {
  if (!color) return FALLBACK_STROKE;
  if (color.startsWith('#') || color.startsWith('rgb')) return color;
  // Anything that includes a CSS variable cannot be drawn into a 2D canvas.
  if (color.includes('var(')) return FALLBACK_STROKE;
  return color;
}

export function VectorCanvas({
  strokeColor,
  onStrokeCommit,
  onStrokesChange,
  onClear,
  clearSignal = 0,
  expanded = false,
  onToggleExpand,
}: VectorCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<boolean>(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const currentRef = useRef<Stroke | null>(null);

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const all = currentRef.current ? [...strokes, currentRef.current] : [...strokes];
    for (const s of all) {
      // Defense-in-depth: a stale tick can race the stroke reset and leave
      // a null slot in the iteration window. Skip rather than crash.
      if (!s || !Array.isArray(s.points) || s.points.length === 0) continue;
      ctx.strokeStyle = safeStroke(s.color);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < s.points.length; i++) {
        const p = s.points[i];
        if (!p) continue;
        ctx.lineWidth = Math.max(1.5, p.pressure * 6);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  }, [strokes]);

  useEffect(() => { redraw(); }, [redraw]);
  useEffect(() => { onStrokesChange?.(strokes); }, [strokes, onStrokesChange]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      // rAF wrap silences the benign "ResizeObserver loop completed" warning
      // that fires when redraw() synchronously triggers further layout.
      requestAnimationFrame(() => {
        const rect = c.getBoundingClientRect();
        c.width = Math.max(1, Math.floor(rect.width));
        c.height = Math.max(1, Math.floor(rect.height));
        redraw();
      });
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [redraw]);

  const startStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = true;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
    currentRef.current = {
      color: safeStroke(strokeColor),
      points: [{ x: e.clientX - rect.left, y: e.clientY - rect.top, pressure: e.pressure || 0.5 }],
    };
    redraw();
  };
  const moveStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !currentRef.current) return;
    const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
    currentRef.current.points.push({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: e.pressure || 0.5,
    });
    redraw();
  };
  const endStroke = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (currentRef.current && currentRef.current.points.length > 1) {
      const pts = currentRef.current.points;
      let len = 0;
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
      const stroke = currentRef.current;
      let kept = true;
      try { kept = onStrokeCommit?.(len) !== false; } catch { /* noop */ }
      if (kept) setStrokes((prev) => [...prev, stroke]);
    }
    currentRef.current = null;
    redraw();
  };

  const clearAll = () => {
    setStrokes([]);
    currentRef.current = null;
  };

  // Outside clears (Reset, after a mint) — skip the initial mount.
  const lastSignal = useRef(clearSignal);
  useEffect(() => {
    if (clearSignal === lastSignal.current) return;
    lastSignal.current = clearSignal;
    setStrokes([]);
    currentRef.current = null;
  }, [clearSignal]);

  return (
    <div role="form" aria-label="Lab vector canvas" className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        onPointerDown={startStroke}
        onPointerMove={moveStroke}
        onPointerUp={endStroke}
        onPointerLeave={endStroke}
        className="h-full w-full touch-none rounded-md border border-border/40 bg-background/40"
      />
      <div className="absolute right-2 top-2 flex gap-1">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Clear canvas"
          title="Clear canvas (returns unminted materials)"
          onClick={() => { clearAll(); onClear?.(); }}
          className="h-7 w-7"
        >
          <Eraser className="h-3.5 w-3.5" />
        </Button>
        {onToggleExpand && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={expanded ? 'Exit fullscreen canvas' : 'Expand canvas to fullscreen'}
            aria-pressed={expanded}
            data-testid="lab-canvas-expand"
            title={expanded ? 'Exit fullscreen (Esc)' : 'Expand to fullscreen'}
            onClick={onToggleExpand}
            className="h-7 w-7"
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </Button>
        )}
      </div>
    </div>
  );
}

export default VectorCanvas;