import { useId, useState } from 'react';
import { Bot } from 'lucide-react';
import { AskAgent } from '@/components/agents/AskAgent';
import { ActiveHotBoxShares } from '@/components/hotbox/ActiveHotBoxShares';
import { copyInvite } from '@/components/hotbox/hotBoxText';
import { PageVersions } from '@/components/hotbox/PageVersions';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAgents } from '@/hooks/useAgents';
import { HOTBOX_DEFAULT_MS, HOTBOX_DURATIONS } from '@/lib/hotbox/hotboxInvite';
import { createShare } from '@/lib/hotbox/hotboxStore';

interface HotBoxButtonProps {
  draftId: string;
  /** Runs before an invite is made: a share needs its page to be a saved draft. */
  onCreate: () => void;
}

/** Opens the page's HotBox Shares: invite a bot, see who has access, and go back to an earlier version. */
export function HotBoxButton({ draftId, onCreate }: HotBoxButtonProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="gap-1"><Bot className="h-4 w-4" /> HotBox Share</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>HotBox Share</DialogTitle>
          <DialogDescription>
            Let a coding bot edit this page, and only this page, for a while. You approve it first, and its changes go to your draft.
          </DialogDescription>
        </DialogHeader>
        <HotBoxPanel draftId={draftId} onCreate={onCreate} />
      </DialogContent>
    </Dialog>
  );
}

function HotBoxPanel({ draftId, onCreate }: HotBoxButtonProps) {
  const id = useId();
  const { isEnabled, isConnecting, enable } = useP2PContext();
  const { agents } = useAgents();
  const [duration, setDuration] = useState(String(HOTBOX_DEFAULT_MS));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const goOnline = () => void enable().catch((error) => console.warn('[hotbox] the node could not start', error));
  const create = async () => {
    setBusy(true);
    setProblem('');
    try {
      onCreate();
      const share = await createShare(draftId, Number(duration));
      if (!isEnabled && !isConnecting) goOnline();
      await copyInvite(share);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The invite could not be made.');
    } finally { setBusy(false); }
  };

  const paired = agents.filter((agent) => agent.pair);
  return (
    <div className="min-w-0 space-y-6">
      {paired.length > 0 && <AskAgent agents={paired} draftId={draftId} onCreate={onCreate} />}
      <div className="space-y-2">
        {paired.length > 0 && <h2 className="text-sm font-medium">Or invite a guest bot</h2>}
        <Label htmlFor={`${id}-time`}>How long it lasts</Label>
        <div className="flex gap-2">
          <Select value={duration} onValueChange={setDuration}>
            <SelectTrigger id={`${id}-time`} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {HOTBOX_DURATIONS.map(({ ms, label }) => <SelectItem key={ms} value={String(ms)}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" className="shrink-0" disabled={busy} onClick={() => void create()}>Create and copy invite</Button>
        </div>
        <p className="text-xs text-foreground/60">
          One bot for each invite. Keep SWARM open while it works. The bot needs a real browser, and the invite tells it what to do.
        </p>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        {!isEnabled && !isConnecting && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
            You're offline, so no bot can reach this page. <Button type="button" size="sm" variant="outline" onClick={goOnline}>Go online</Button>
          </p>
        )}
      </div>
      <ActiveHotBoxShares heading="Who can edit this page" draftId={draftId} />
      <PageVersions draftId={draftId} />
    </div>
  );
}
