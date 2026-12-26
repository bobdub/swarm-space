import { useEffect, useState, type ReactNode } from 'react';
import { SiteLink } from '@/components/sites/SiteSearch';
import { listKnownSites, subscribeSites, type SiteListing } from '@/lib/sites/siteStore';

const NEWEST = 10;
/** Sites arrive in bursts when a peer connects. */
const SETTLE_MS = 400;

/** The newest pages known here, by anybody, kept up to date as peers bring more. */
export function NewestPages({ more }: { more?: ReactNode }) {
  const [sites, setSites] = useState<SiteListing[] | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => listKnownSites().then(
      (known) => { if (live) setSites(known.slice(0, NEWEST)); },
      (error) => console.warn('[sites] the newest pages could not be read', error),
    );
    void load();
    const stop = subscribeSites(() => { clearTimeout(timer); timer = setTimeout(() => void load(), SETTLE_MS); });
    return () => { live = false; clearTimeout(timer); stop(); };
  }, []);

  if (!sites) return null;
  return (
    <section aria-label="Newest pages" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Newest pages</h2>
        {more}
      </div>
      {!sites.length ? <p className="text-sm text-foreground/60">No pages here yet. They show up as other members connect.</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {sites.map((site) => <li key={site.address}><SiteLink site={site} /></li>)}
        </ul>
      )}
    </section>
  );
}
