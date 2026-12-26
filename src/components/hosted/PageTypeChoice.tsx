import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { PageType } from '@/lib/hosted/hostedPage';
import { cn } from '@/lib/utils';

const TYPES = [
  {
    type: 'distributed', label: 'Allow full distribution of code',
    text: 'Signed by you, kept by other peers and available while you are offline. For info pages, art and casual apps. Every visitor has the whole code, so it can’t have a Page Vault.',
  },
  {
    type: 'hosted', label: 'I host and send the code',
    text: 'Your device runs the rules and decides who wins. Visitors get only a screen. It pauses while your device is offline. Needed for a Page Vault with rewards.',
  },
] as const;

interface PageTypeChoiceProps {
  type: PageType;
  /** The live version went out in full, so its code can't be called back. */
  wasPublic: boolean;
  onChange: (type: PageType) => void;
}

export function PageTypeChoice({ type, wasPublic, onChange }: PageTypeChoiceProps) {
  const id = useId();
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Page type</legend>
      <RadioGroup value={type} onValueChange={(next) => onChange(next as PageType)} className="grid gap-3 md:grid-cols-2">
        {TYPES.map((option) => (
          <Label
            key={option.type}
            htmlFor={`${id}-${option.type}`}
            className={cn('flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal leading-normal', option.type === type ? 'border-primary/50 bg-primary/10' : 'border-border')}
          >
            <RadioGroupItem id={`${id}-${option.type}`} value={option.type} aria-describedby={`${id}-${option.type}-text`} className="mt-0.5" />
            <span>
              <span className="block text-sm font-medium">{option.label}</span>
              <span id={`${id}-${option.type}-text`} className="mt-1 block text-xs text-foreground/70">{option.text}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      {type === 'hosted' && wasPublic && (
        <p role="status" className="mt-2 text-xs text-foreground/70">The version that is live now went out in full. Others may keep its code, so don't reuse its secrets or win checks.</p>
      )}
    </fieldset>
  );
}
