import { formatDistance } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { earnedText, type SavedGame } from '@/lib/roleplay/savedGame';
import { networkNow } from '@/lib/time/networkClock';

/** The Dragon-Master picks a saved game to play on. */
export function SavedGamesDialog({ open, onOpenChange, saves, onResume }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saves: readonly SavedGame[];
  onResume: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Saved games</DialogTitle>
          <DialogDescription>Continue where the pieces stood, with everything earned so far.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {saves.map((save) => (
            <li key={save.id} className="flex items-center gap-3 rounded-lg border border-border p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{save.dm}'s game</p>
                <p className="text-xs text-foreground/60">Saved {formatDistance(save.at, networkNow(), { addSuffix: true })}</p>
                {Object.entries(save.shares).map(([id, { name, found, won, given, sent }]) => (
                  <p key={id} className="mt-1 break-words text-xs text-foreground/80">{name}: {earnedText({ found, won, given, sent }) || 'nothing yet'}</p>
                ))}
              </div>
              <Button size="sm" onClick={() => { onResume(save.id); onOpenChange(false); }}>Continue</Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
