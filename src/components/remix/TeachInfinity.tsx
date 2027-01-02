/**
 * TeachInfinity — "Teach now": set a prompt, paint it, and Infinity learns to
 * paint its own remix of it. Nothing is made, so the paint costs nothing, and the drawing stays
 * on this device (`artLessons.ts`).
 */
import { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { VectorCanvas } from './VectorCanvas';
import { LabErrorBoundary } from './LabErrorBoundary';
import { MAX_TOPIC, teachPrompt } from '@/lib/brain/art/artStudio';
import { wordsOf } from '@/lib/brain/art/artLessons';
import { resetLab, stirLab } from '@/lib/remix/labField';
import { LAB_MATERIALS, unitsForStroke, type LabMaterialId } from '@/lib/remix/labMaterials';
import type { PaintStroke } from '@/lib/remix/wetPaint';
import { pictureFromStrokes } from '@/lib/world/labPicture';
import { useToast } from '@/hooks/use-toast';

export function TeachInfinity({ start, onDone }: { start: string; onDone: (prompt: string | null) => void }) {
  const { toast } = useToast();
  const [prompt, setPrompt] = useState(start);
  const [material, setMaterial] = useState<LabMaterialId>('wood');
  const [strokes, setStrokes] = useState<PaintStroke[]>([]);
  // Empty paper starts in a calm field, and so does the Lab afterwards.
  const empty = strokes.length === 0;
  useEffect(() => { if (empty) resetLab(); }, [empty]);
  useEffect(() => resetLab, []);

  const teach = () => {
    const drawing = pictureFromStrokes(strokes);
    if (drawing && teachPrompt(prompt, drawing)) {
      toast({ title: 'Infinity learned it', description: `Ask for "${prompt.trim()}" and it paints a remix. Teach it more than one and it mixes them.` });
      onDone(prompt.trim());
    } else toast({ title: 'Infinity could not learn it', description: 'This device may be out of storage, or Infinity was turned off.', variant: 'destructive' });
  };

  return (
    <div role="form" aria-label="Teach Infinity" className="flex flex-col gap-2 rounded-md border border-border/40 bg-background/40 p-3" data-testid="infinity-teach">
      <Input
        value={prompt}
        maxLength={MAX_TOPIC}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="What will you paint? Such as cat"
        aria-label="What you are teaching"
        className="h-9 text-sm"
      />
      <div className="flex flex-wrap gap-1" role="group" aria-label="Paint">
        {LAB_MATERIALS.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={material === m.id}
            onClick={() => setMaterial(m.id)}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] ${material === m.id ? 'border-primary bg-primary/15 text-primary' : 'border-border/50 bg-muted/30'}`}
          >
            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: m.color }} aria-hidden="true" />
            {m.label}
          </button>
        ))}
      </div>
      <div className="h-[42vh] min-h-[220px]">
        <LabErrorBoundary>
          <VectorCanvas
            material={material}
            onStrokeCommit={(px) => { stirLab(material, unitsForStroke(px)); }}
            onStrokesChange={setStrokes}
          />
        </LabErrorBoundary>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Costs no materials. Your drawing stays on this device.</span>
        <span className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => onDone(null)}>Cancel</Button>
          <Button type="button" size="sm" disabled={empty || !wordsOf(prompt).length} onClick={teach} className="gap-1" data-testid="infinity-teach-done">
            <GraduationCap className="h-4 w-4" />Teach
          </Button>
        </span>
      </div>
    </div>
  );
}
