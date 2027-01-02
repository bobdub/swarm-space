/**
 * VectorCanvas — minimal HTML5 Canvas drawing surface for the Lab.
 *
 * Captures freehand strokes and paints them. The brush carries one gathered
 * material; where it crosses another, the two mix while you draw
 * (`wetPaint.ts`), lit by the Lab field as it is when the stroke starts.
 * No external drawing libs.
 *
 * No `<form>`. All buttons `type="button"`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { readLab } from '@/lib/remix/labField';
import type { LabMaterialId } from '@/lib/remix/labMaterials';
import { Brush, WetPaper, lineWidth, type PaintStroke } from '@/lib/remix/wetPaint';
import { Eraser, Maximize2, Minimize2 } from 'lucide-react';

interface VectorCanvasProps {
  /** What the brush is dipped in. */
  material: LabMaterialId;
  /** Called when a stroke commits, with approximate length in canvas px.
   *  Return false to refuse it: the stroke is taken off the canvas. */
  onStrokeCommit?: (lengthPx: number) => boolean | void;
  /** The strokes on the canvas, whenever they change. */
  onStrokesChange?: (strokes: PaintStroke[]) => void;
  /** Called when the user clears the canvas with the eraser. */
  onClear?: () => void;
  /** Bump to clear the canvas from outside (after a mint, on Reset). */
  clearSignal?: number;
  /** Whether the canvas is taking over the viewport. */
  expanded?: boolean;
  /** Shows the Expand / Fullscreen toggle when provided. */
  onToggleExpand?: () => void;
}

export function VectorCanvas({
  material,
  onStrokeCommit,
  onStrokesChange,
  onClear,
  clearSignal = 0,
  expanded = false,
  onToggleExpand,
}: VectorCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<boolean>(false);
  const [strokes, setStrokes] = useState<PaintStroke[]>([]);
  const currentRef = useRef<Brush | null>(null);
  const paperRef = useRef(new WetPaper());

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const all = currentRef.current ? [...strokes, currentRef.current.stroke] : [...strokes];
    for (const s of all) {
      // Defense-in-depth: a stale tick can race the stroke reset and leave
      // a null slot in the iteration window. Skip rather than crash.
      if (!s || !Array.isArray(s.points) || s.points.length === 0) continue;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = lineWidth(s.points[s.points.length - 1].pressure);
      // One pass for each colour along the line; they meet at a shared point.
      const cuts = [{ from: 0, color: s.color }, ...s.mixes];
      cuts.forEach((cut, c) => {
        const end = cuts[c + 1]?.from ?? s.points.length - 1;
        if (end <= cut.from && cuts.length > 1) return;
        ctx.strokeStyle = cut.color;
        ctx.beginPath();
        ctx.moveTo(s.points[cut.from].x, s.points[cut.from].y);
        for (let i = cut.from + 1; i <= end; i++) ctx.lineTo(s.points[i].x, s.points[i].y);
        ctx.stroke();
      });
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
    currentRef.current = new Brush(
      paperRef.current,
      material,
      { x: e.clientX - rect.left, y: e.clientY - rect.top, pressure: e.pressure || 0.5 },
      readLab(material),
    );
    redraw();
  };
  const moveStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !currentRef.current) return;
    const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
    currentRef.current.moveTo({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: e.pressure || 0.5,
    });
    redraw();
  };
  const endStroke = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (currentRef.current && currentRef.current.stroke.points.length > 1) {
      const pts = currentRef.current.stroke.points;
      let len = 0;
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
      const { stroke } = currentRef.current;
      let kept = true;
      try { kept = onStrokeCommit?.(len) !== false; } catch { /* noop */ }
      if (kept) {
        paperRef.current.add(stroke);
        setStrokes((prev) => [...prev, stroke]);
      }
    }
    currentRef.current = null;
    redraw();
  };

  const clearAll = () => {
    setStrokes([]);
    paperRef.current.clear();
    currentRef.current = null;
  };

  // Outside clears (Reset, after a mint) — skip the initial mount.
  const lastSignal = useRef(clearSignal);
  useEffect(() => {
    if (clearSignal === lastSignal.current) return;
    lastSignal.current = clearSignal;
    setStrokes([]);
    paperRef.current.clear();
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
          title={onClear ? 'Clear canvas (returns unminted materials)' : 'Clear canvas'}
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
