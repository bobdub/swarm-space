import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Pause, Play, RotateCw } from 'lucide-react';
import { TestGame } from '@/components/hosted/TestGame';
import { SiteFrame } from '@/components/sites/SiteFrame';
import { Button } from '@/components/ui/button';
import { composeSiteDocument, type SiteContent } from '@/lib/sites/siteDocument';

const UPDATE_DELAY_MS = 500;
/** A page still answering after this long has not hung the tab. */
const SETTLED_MS = 1500;
/** The draft whose preview is starting; still here on the next visit only if that preview hung or was cut short. */
const STARTING_KEY = 'swarm-site-preview-starting';

const readStarting = () => { try { return localStorage.getItem(STARTING_KEY); } catch { return null; } };
const markStarting = (id: string | null) => {
  try {
    if (id) localStorage.setItem(STARTING_KEY, id);
    else localStorage.removeItem(STARTING_KEY);
  } catch { /* storage blocked: the preview only loses its safety catch */ }
};

const NO_FILES: ReadonlyMap<string, string> = new Map();

interface SitePreviewProps {
  draftId: string;
  /** The open page, from `sitePage`. */
  content: SiteContent;
  /** The site's files, or null while they are being read. */
  media?: ReadonlyMap<string, string> | null;
  /** A hosted page's rules, which then run here as they will on the live page. */
  rules?: string;
}

/** The page as visitors will get it, in the same sandboxed frame. Mount it once per draft. */
export function SitePreview({ draftId, content, media = NO_FILES, rules }: SitePreviewProps) {
  // A script that never ends would hang the editor again each time it opened.
  const [hung] = useState(() => readStarting() === draftId);
  const [live, setLive] = useState(!hung);
  const [shown, setShown] = useState<{ page: string; rules?: string; run: number } | null>(null);
  const [error, setError] = useState('');

  const show = useCallback((next: SiteContent, nextRules?: string) => {
    const page = composeSiteDocument(next, media ?? undefined);
    setError('');
    setShown((last) => ({ page, rules: nextRules, run: (last?.run ?? 0) + 1 }));
  }, [media]);

  const { title, html, css, js } = content;
  useEffect(() => {
    if (!live || !media) return;
    const timer = setTimeout(() => show({ title, html, css, js }, rules), UPDATE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [live, media, show, title, html, css, js, rules]);

  // Marked here, after the last run's own clean-up and before the new frame can run anything.
  useLayoutEffect(() => {
    if (!shown) return;
    markStarting(draftId);
    const clear = () => markStarting(null);
    const timer = setTimeout(clear, SETTLED_MS);
    window.addEventListener('pagehide', clear);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', clear);
      clear();
    };
  }, [draftId, shown]);

  return (
    <section aria-label="Preview" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex h-9 items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Preview</h2>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" className="gap-1" onClick={() => setLive(!live)}>
            {live ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {live ? 'Pause' : 'Go live'}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="gap-1" onClick={() => show(content, rules)}>
            <RotateCw className="h-4 w-4" /> Run again
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-white">
        {shown?.rules !== undefined ? (
          <TestGame key={shown.run} document={shown.page} rules={shown.rules} onError={setError} />
        ) : shown ? (
          <SiteFrame key={shown.run} document={shown.page} title="Site preview" className="h-full w-full border-0" onError={setError} />
        ) : !live && (
          <p className="p-4 text-sm text-neutral-700">
            {hung
              ? 'The preview is paused because this page stopped responding last time. Check its JavaScript for a loop that never ends, then choose Go live.'
              : 'The preview is paused.'}
          </p>
        )}
      </div>
      {error && <p role="alert" className="break-words font-mono text-xs text-destructive">{shown?.rules !== undefined && error.startsWith('Rules: ') ? '' : 'JavaScript error: '}{error}</p>}
    </section>
  );
}
