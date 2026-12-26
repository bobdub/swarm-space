import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { clockTime } from '@/components/hotbox/hotBoxText';
import { Button } from '@/components/ui/button';
import { listVersions, restoreVersion, type PageVersion } from '@/lib/hotbox/hotboxStore';
import { onSiteWork } from '@/lib/sites/draftChanges';

/** What a page was before and after each bot edit, with a way back to any of it. */
export function PageVersions({ draftId }: { draftId: string }) {
  const [versions, setVersions] = useState<PageVersion[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => listVersions(draftId).then(
      (found) => { if (live) setVersions(found); },
      (error) => console.warn('[hotbox] versions could not be read', error),
    );
    void load();
    const stop = onSiteWork(() => void load());
    return () => { live = false; stop(); };
  }, [draftId]);

  if (!versions.length) return null;
  const putBack = async (seq: number) => {
    const done = await restoreVersion(draftId, seq).catch((error) => { console.warn('[hotbox] restore failed', error); return false; });
    if (done) toast.success('That version is your draft again');
    else toast.error("That version couldn't be put back");
  };
  return (
    <section aria-label="Earlier versions" className="space-y-2">
      <h2 className="text-sm font-medium">Earlier versions</h2>
      <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {versions.map((version) => (
          <li key={version.seq} className="flex items-center gap-3 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="break-words">{version.note || (version.by === 'you' ? 'Your page before the bot changed it' : 'No note')}</p>
              <p className="truncate text-foreground/60">{version.by === 'you' ? 'You' : version.botName} · {clockTime(version.at)}</p>
            </div>
            <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => void putBack(version.seq)}>Put back</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
