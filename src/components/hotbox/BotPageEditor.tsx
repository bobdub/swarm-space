import { useCallback, useEffect, useId, useState } from 'react';
import { SitePreview } from '@/components/sites/editor/SitePreview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SITE_TITLE_MAX, type SiteContent } from '@/lib/sites/siteDocument';

const FIELDS = [['html', 'HTML'], ['css', 'CSS'], ['js', 'JavaScript']] as const;

/** The page as a bot reaches it: on a HotBox invite, or lent over its caretaker's link. */
export interface BotPage {
  read(): Promise<{ ok: true; page: SiteContent } | { ok: false; message: string }>;
  write(changes: SiteContent, note: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

interface BotPageEditorProps {
  page: BotPage;
  previewId: string;
  online: boolean;
}

/** The fields a bot edits a page with. */
export function BotPageEditor({ page: source, previewId, online }: BotPageEditorProps) {
  const id = useId();
  const [page, setPage] = useState<SiteContent | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [word, setWord] = useState<{ text: string; bad?: boolean } | null>(null);

  const read = useCallback(async () => {
    setBusy(true);
    const got = await source.read();
    setBusy(false);
    if (got.ok) { setPage(got.page); setWord(null); } else setWord({ text: got.message, bad: true });
  }, [source]);
  useEffect(() => { void read(); }, [read]);

  if (!page) {
    return (
      <div className="flex items-center gap-2 text-sm">
        {word ? <><span role="alert">{word.text}</span><Button type="button" size="sm" variant="outline" onClick={() => void read()}>Read again</Button></> : 'Reading the page…'}
      </div>
    );
  }
  const save = async () => {
    setBusy(true);
    const saved = await source.write(page, note);
    setBusy(false);
    if (saved.ok) { setNote(''); setWord({ text: "Saved to the owner's draft." }); } else setWord({ text: saved.message, bad: true });
  };
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-title`}>Title</Label>
        <Input id={`${id}-title`} value={page.title} maxLength={SITE_TITLE_MAX} onChange={(event) => setPage({ ...page, title: event.target.value })} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          {FIELDS.map(([part, label]) => (
            <div key={part} className="space-y-1">
              <Label htmlFor={`${id}-${part}`}>{label}</Label>
              <Textarea
                id={`${id}-${part}`}
                value={page[part]}
                spellCheck={false}
                wrap="off"
                className="h-40 resize-y font-mono text-[13px] leading-relaxed"
                onChange={(event) => setPage({ ...page, [part]: event.target.value })}
              />
            </div>
          ))}
        </div>
        <div className="h-[55dvh] min-w-0 lg:h-auto lg:min-h-[24rem]"><SitePreview draftId={previewId} content={page} /></div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-note`}>What you changed</Label>
        <Input id={`${id}-note`} value={note} maxLength={140} placeholder="Made the heading larger" onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy || !online}>Save to the page</Button>
        <Button type="button" variant="outline" disabled={busy || !online} onClick={() => void read()}>Read again</Button>
        {word && <p role={word.bad ? 'alert' : 'status'} className={word.bad ? 'text-sm text-destructive' : 'text-sm text-foreground/70'}>{word.text}</p>}
      </div>
    </form>
  );
}
