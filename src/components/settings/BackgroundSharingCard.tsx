import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { chooseSharing, onSharingChange, sentThisMonth, sharingChoice, type SharingChoice } from '@/lib/p2p/backgroundSharing';

const SPEEDS = [0.5, 1, 2, 5, 10, 0];
const AMOUNTS = [10, 25, 50, 100, 250, 500, 0];

/** The choices, with the one in use also when it is none of ours. */
const withOwn = (choices: number[], own: number) => (choices.includes(own) ? choices : [own, ...choices]);

interface LimitProps { id: string; label: string; unit: string; choices: number[]; value: number; onPick: (value: number) => void }

function Limit({ id, label, unit, choices, value, onPick }: LimitProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={String(value)} onValueChange={(next) => onPick(Number(next))}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>
          {withOwn(choices, value).map((each) => (
            <SelectItem key={each} value={String(each)}>{each ? `${each} ${unit}` : 'No limit'}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Sharing files while no window of Swarm Browser is open. Shown only where the app can do it. */
export function BackgroundSharingCard() {
  const [now, setNow] = useState(sharingChoice);
  useEffect(() => {
    const read = () => setNow(sharingChoice());
    read();
    return onSharingChange(read);
  }, []);
  if (!now) return null;
  const choose = (choice: Partial<SharingChoice>) => {
    chooseSharing(choice).catch(() => toast.error('That was not saved. Please try again.'));
  };
  const sent = sentThisMonth() / 1e9;
  return (
    <Card className="space-y-4 rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Label htmlFor="background-sharing" className="text-xl font-bold">Share files when Swarm Browser is closed</Label>
          <p className="text-sm text-foreground/60">
            People can still get your files and pinned sites from this computer while it is on, awake and online.
            {now.node
              ? ' It starts with SwarmOS.'
              : ' Closing the last window then leaves Swarm Browser running. Open it once after you start the computer.'}
            {' '}This uses your internet.
          </p>
        </div>
        <Switch id="background-sharing" checked={now.on} onCheckedChange={(on) => choose({ on })} />
      </div>
      {now.on && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Limit id="background-speed" label="Upload speed, at most" unit="MB a second" choices={SPEEDS} value={now.speed} onPick={(speed) => choose({ speed })} />
            <Limit id="background-data" label="Uploads in a month, at most" unit="GB" choices={AMOUNTS} value={now.data} onPick={(data) => choose({ data })} />
          </div>
          <p className="text-sm text-foreground/60">
            {sent.toFixed(sent < 10 ? 2 : 0)} GB sent this month with the browser closed. The limits count only then, and only files and sites.
          </p>
        </>
      )}
    </Card>
  );
}
