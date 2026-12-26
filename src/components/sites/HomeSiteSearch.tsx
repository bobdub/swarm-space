import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { SiteLink, SiteResults, SiteSearchBox } from '@/components/sites/SiteSearch';
import { Button } from '@/components/ui/button';
import { listKnownSites, subscribeSites, type SiteListing } from '@/lib/sites/siteStore';

const NEWEST = 4;
/** Sites arrive in bursts when a peer connects. */
const SETTLE_MS = 400;

/** Search for members' sites where people start, with the newest ones peers brought. */
export default function HomeSiteSearch() {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  // Kept with the history entry, so Back returns to it, and out of the address, which a reload would send to the web host.
  const query = (state as { siteQuery?: string } | null)?.siteQuery ?? '';
  const onSearch = (siteQuery: string) => navigate({ pathname, search, hash }, { state: siteQuery ? { siteQuery } : null });

  return (
    <section aria-label="Members' sites" className="space-y-4 rounded-2xl border border-border bg-background/60 p-4 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Find a page on the swarm</h2>
        <Button asChild size="sm" variant="ghost" className="gap-1"><Link to="/sites/edit?new"><Plus className="h-4 w-4" /> Create page</Link></Button>
      </div>
      <SiteSearchBox key={query} query={query} onSearch={onSearch} focus={false} />
      {query ? <SiteResults query={query} /> : <NewestSites />}
      <p className="text-xs text-foreground/60">Searches only the pages peers have brought to this device. What you type is never sent.</p>
    </section>
  );
}

function NewestSites() {
  const [sites, setSites] = useState<SiteListing[]>([]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => listKnownSites().then(
      (known) => { if (live) setSites(known.slice(0, NEWEST)); },
      (error) => console.warn('[sites] the newest sites could not be read', error),
    );
    void load();
    const stop = subscribeSites(() => { clearTimeout(timer); timer = setTimeout(() => void load(), SETTLE_MS); });
    return () => { live = false; clearTimeout(timer); stop(); };
  }, []);

  if (!sites.length) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Newest sites</h3>
        <Link to="/sites" className="text-sm text-primary underline-offset-4 hover:underline">All sites</Link>
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {sites.map((site) => <li key={site.address}><SiteLink site={site} /></li>)}
      </ul>
    </div>
  );
}
