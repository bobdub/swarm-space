import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { findSites, type SiteListing } from '@/lib/sites/siteStore';

/** A page could ask just as the member is about to tap, so the button waits a moment. */
const STEADY_MS = 600;

interface SiteLinkPromptProps {
  /** From `linkedSite` (`siteLinks.ts`). Mount the prompt again (`key`) for another one. */
  address: string;
  /** It is a page of the site that asks. A yes then counts for all its pages, until the site is closed. */
  here?: boolean;
  onOpen: () => void;
  onStay: () => void;
}

/** Asks before a page leads somewhere else. It is outside the page, so no script in there can answer it. */
export function SiteLinkPrompt({ address, here = false, onOpen, onStay }: SiteLinkPromptProps) {
  const [known, setKnown] = useState<SiteListing[] | null>(null);
  const [steady, setSteady] = useState(false);

  useEffect(() => {
    let live = true;
    findSites(address).then((sites) => { if (live) setKnown(sites); }, () => { /* the address alone will do */ });
    const timer = setTimeout(() => setSteady(true), STEADY_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [address]);

  const page = address.split('/')[1];
  const only = known?.length === 1 ? known[0] : null;
  return (
    <section aria-label="Open a link" role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-secondary/60 px-3 py-2">
      <div className="min-w-0 flex-1 basis-52">
        <p className="truncate text-sm font-medium">{here ? 'Let links on this site open its other pages?' : only ? `Open ${only.title} by ${only.authorName || only.authorId}?` : 'Open this page?'}</p>
        <p className="break-all text-xs text-foreground/70">swarm://{only ? [only.address, page].filter(Boolean).join('/') : address}</p>
        {known?.length === 0 && <p className="text-xs text-foreground/70">It isn't on this device yet. Opening it asks connected peers for this address.</p>}
      </div>
      <div className="ml-auto flex shrink-0 gap-2">
        <Button size="sm" variant="ghost" onClick={onStay}>Stay here</Button>
        <Button size="sm" disabled={!steady} onClick={onOpen}>Open</Button>
      </div>
    </section>
  );
}
