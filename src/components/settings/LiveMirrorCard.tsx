import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { liveMirror } from '@/lib/account/liveMirror';

/** Whether this device shows what the member's other devices show, and leads them. */
export function LiveMirrorCard() {
  const [on, setOn] = useState(() => liveMirror.isOn());
  return (
    <Card className="flex items-center justify-between gap-4 rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
      <div>
        <Label htmlFor="live-mirror" className="text-xl font-bold">Mirror my other devices</Label>
        <p className="text-sm text-foreground/60">
          While they are connected, your devices open the same page and move together in the Brain. The one you touched last leads.
        </p>
      </div>
      <Switch id="live-mirror" checked={on} onCheckedChange={(next) => { liveMirror.setOn(next); setOn(next); }} />
    </Card>
  );
}
