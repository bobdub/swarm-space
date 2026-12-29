import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ListedAgent } from '@/lib/agents/agentStore';
import { HOTBOX_DEFAULT_MS, HOTBOX_DURATIONS } from '@/lib/hotbox/hotboxInvite';
import { lendToAgent } from '@/lib/hotbox/hotboxStore';
import { TASK_MAX } from '@/lib/hotbox/hotboxWire';

interface AskAgentProps {
  /** The member's paired bots. */
  agents: ListedAgent[];
  draftId: string;
  /** Runs first: only a saved draft can be lent. */
  onCreate: () => void;
}

/** Ask a paired bot to edit this page, over the link it already has. */
export function AskAgent({ agents, draftId, onCreate }: AskAgentProps) {
  const id = useId();
  const [ask, setAsk] = useState('');
  const [duration, setDuration] = useState(String(HOTBOX_DEFAULT_MS));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const send = async ({ id: bot, name, pair }: ListedAgent) => {
    if (!pair) return;
    setBusy(true);
    setProblem('');
    try {
      onCreate();
      await lendToAgent(draftId, Number(duration), { bot, name, key: pair.key, ask });
      setAsk('');
      toast.success(`Request sent to ${name}`);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The request could not be sent.');
    } finally { setBusy(false); }
  };

  return (
    <section className="space-y-3" aria-label="Ask your bot">
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
        <div className="space-y-1">
          <Label htmlFor={`${id}-ask`}>Tasks or ideas (optional)</Label>
          <Textarea id={`${id}-ask`} value={ask} maxLength={TASK_MAX} rows={3} placeholder="Make the heading larger" onChange={(event) => setAsk(event.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-time`}>For how long</Label>
          <Select value={duration} onValueChange={setDuration}>
            <SelectTrigger id={`${id}-time`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {HOTBOX_DURATIONS.map(({ ms, label }) => <SelectItem key={ms} value={String(ms)}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      {agents.map((agent) => (
        <Button key={agent.id} type="button" className="h-auto w-full whitespace-normal" disabled={busy} onClick={() => void send(agent)}>
          Send a request to {agent.name} to edit this page with them
        </Button>
      ))}
      <p className="text-xs text-foreground/60">You can add more tasks and ideas afterwards, under “Who can edit this page”.</p>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    </section>
  );
}
