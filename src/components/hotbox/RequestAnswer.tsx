import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { approveRequest, endShare, type HotBoxShare } from '@/lib/hotbox/hotboxStore';

/** Approve and Decline for a bot that asked. */
export function RequestAnswer({ share, bot }: { share: HotBoxShare; bot: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = async (work: () => Promise<string | void>) => {
    setBusy(true);
    setProblem('');
    try { setProblem((await work()) ?? ''); } catch (error) {
      console.warn('[hotbox] the answer could not be saved', error);
      setProblem('That could not be saved on this device. Try again.');
    } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => void run(async () => {
          const result = await approveRequest(share.id, bot);
          if (!result.ok) return result.message;
        })}
        >
          Approve
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => endShare(share.id))}>Decline</Button>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    </div>
  );
}
