import { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SiteStatus } from '@/components/sites/SiteStatus';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { searchSites, type SiteResult } from '@/lib/sites/siteSearch';
import { subscribeSites, type SiteListing } from '@/lib/sites/siteStore';
import { preloadSites } from '@/lib/sites/siteSynapse';

const QUERY_MAX = 200;
/** Sites arrive in bursts when a peer connects. */
const SETTLE_MS = 400;

interface SiteSearchBoxProps {
  query: string;
  onSearch: (query: string) => void;
  /** False where the search isn't what the page is for. */
  focus?: boolean;
}

/** The search box for members' sites. Mount it again (`key`) when the search it stands for changes. */
export function SiteSearchBox({ query, onSearch, focus = true }: SiteSearchBoxProps) {
  const [typed, setTyped] = useState(query);
  const search = () => onSearch(typed.trim());
  return (
    <div role="search" className="flex gap-2">
      <Input
        type="search"
        // Ready to type, but not on a phone, where the keyboard would cover the page.
        autoFocus={focus && !query && !!window.matchMedia?.('(pointer: fine)').matches}
        value={typed}
        maxLength={QUERY_MAX}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) search(); }}
        placeholder="Search members' sites"
        aria-label="Search members' sites"
        enterKeyHint="search"
      />
      <Button type="button" variant="secondary" className="shrink-0 gap-1" onClick={search}><Search className="h-4 w-4" /> Search</Button>
    </div>
  );
}

/** What the search found, kept up to date as more sites arrive from peers. */
export function SiteResults({ query }: { query: string }) {
  const [found, setFound] = useState<{ query: string; results: SiteResult[] | null } | null>(null);

  useEffect(() => {
    let live = true;
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const mine = ++latest;
      let results: SiteResult[] | null = null;
      try { results = await searchSites(query); } catch (error) { console.warn('[sites] search failed', error); }
      if (live && mine === latest) setFound({ query, results });
    };
    void run();
    const stop = subscribeSites(() => { clearTimeout(timer); timer = setTimeout(() => void run(), SETTLE_MS); });
    return () => { live = false; clearTimeout(timer); stop(); };
  }, [query]);

  // The likeliest pages are fetched ahead while the member reads the list.
  const likely = found?.query === query ? found.results?.map(({ address }) => address).join(' ') : '';
  useEffect(() => {
    if (!likely) return;
    preloadSites(likely.split(' '));
    return () => preloadSites([]);
  }, [likely]);

  if (found?.query !== query) {
    return <p role="status" className="flex items-center gap-2 text-sm text-foreground/70"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Searching…</p>;
  }
  if (!found.results) return <p role="alert" className="text-sm text-destructive">Sites can't be searched on this device right now. Reload the page to try again.</p>;
  if (!found.results.length) {
    return (
      <div role="status" className="space-y-1 text-sm">
        <p className="break-words">No sites match “{query}”.</p>
        <p className="text-foreground/70">Try other words. Sites from members who connect later show up here by themselves.</p>
      </div>
    );
  }
  return (
    <section aria-label="Search results" className="space-y-2">
      <h2 className="text-sm font-medium">{found.results.length === 1 ? 'Best match' : `Best ${found.results.length} matches`}</h2>
      <ul className="divide-y divide-border rounded-md border border-border">
        {found.results.map((site) => (
          <li key={site.address}><SiteLink site={site} /></li>
        ))}
      </ul>
    </section>
  );
}

/** One site in a list: its own words as plain text, and where its page is now. */
export function SiteLink({ site }: { site: SiteListing & { description?: string } }) {
  return (
    <Link to={`/sites/${site.address}`} className="block space-y-0.5 p-3 hover:bg-accent/40">
      <span className="block truncate text-sm font-medium text-primary">{site.title}</span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="min-w-0 truncate text-xs text-foreground/60" title={`swarm://${site.address}`}>swarm://{site.name} by {site.authorName || site.authorId}</span>
        <SiteStatus address={site.address} />
      </span>
      {site.description && <span className="line-clamp-2 break-words text-sm text-foreground/80">{site.description}</span>}
    </Link>
  );
}
