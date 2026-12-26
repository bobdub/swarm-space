import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Search } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { P2PStatusIndicator } from '@/components/P2PStatusIndicator';
import { SiteLink, SiteResults } from '@/components/sites/SiteSearch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { searchDevice, type FoundGroup } from '@/lib/newTabSearch';
import { listKnownSites, subscribeSites, type SiteListing } from '@/lib/sites/siteStore';

const NEWEST = 10;
const QUERY_MAX = 200;
/** Sites arrive in bursts when a peer connects. */
const SETTLE_MS = 400;
/** Said when what `searchDevice` reads may have changed, a Stop Support in another window included. */
const CONTENT_EVENTS = ['p2p-posts-updated', 'p2p-projects-updated', 'creator-token-updated', 'network-content-toggle'];

/** `/new-tab`, which Swarm Browser's + button and Ctrl/Cmd+T open: a search, the newest pages known here, and a way to make one. */
export default function NewTab() {
  const { key, state } = useLocation();
  const navigate = useNavigate();
  // Kept with the history entry, so Back returns to it, and out of the address, which a reload would send to the web host.
  const query = (state as { tabQuery?: string } | null)?.tabQuery ?? '';
  const [typed, setTyped] = useState(query);
  const box = useRef<HTMLInputElement>(null);

  // Every arrival, + pressed on this page too. The box is ready to type in, but not on a phone, where the keyboard would cover the page.
  useEffect(() => {
    setTyped(query);
    if (!query && window.matchMedia?.('(pointer: fine)').matches) box.current?.focus();
  }, [key, query]);

  const search = (words: string) => {
    if (words !== query) navigate('/new-tab', { state: words ? { tabQuery: words } : null });
  };
  const onSubmit = (event: FormEvent) => { event.preventDefault(); search(typed.trim()); };
  const onType = (words: string) => {
    setTyped(words);
    if (!words) search('');
  };

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-4 pb-24 pt-2 sm:pt-4">
      {/* This page has no app header. A running call's bar goes right below (CallBar). */}
      <div className="fixed right-3 top-2 z-40 rounded-full border border-border bg-card/95"><P2PStatusIndicator showPeers /></div>
      <header className="space-y-3 text-center">
        <div className="flex flex-wrap items-center justify-center gap-3 sm:grid sm:grid-cols-[1fr_auto_1fr]">
          <h1 className="font-display text-2xl font-bold tracking-tight sm:col-start-2 sm:text-3xl"><Link to="/">Swarm Networking</Link></h1>
          <Button asChild size="sm" variant="outline" className="gap-1 sm:justify-self-end"><Link to="/sites/edit?new"><Plus className="h-4 w-4" /> Create Page</Link></Button>
        </div>
        <p className="text-sm text-foreground/70">Search for a project, page, creator token or post your system knows.</p>
      </header>
      <form role="search" className="flex gap-2" onSubmit={onSubmit}>
        <Input
          ref={box}
          type="search"
          value={typed}
          maxLength={QUERY_MAX}
          onChange={(event) => onType(event.target.value)}
          placeholder="Search"
          aria-label="Search this device"
          enterKeyHint="search"
        />
        <Button type="submit" className="shrink-0 gap-1"><Search className="h-4 w-4" /> Search</Button>
      </form>
      {query ? <><SiteResults query={query} heading="Pages" /><DeviceResults query={query} /></> : <NewestPages />}
    </main>
  );
}

/** Projects, creator tokens and posts, whose pages need an account or a guest visit. */
function DeviceResults({ query }: { query: string }) {
  const { user, isLoading } = useAuth();
  const [groups, setGroups] = useState<FoundGroup[]>([]);

  useEffect(() => {
    setGroups([]);
    if (!user) return;
    let live = true;
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const mine = ++latest;
      const found = await searchDevice(query, user);
      if (live && mine === latest) setGroups(found);
    };
    const again = () => { clearTimeout(timer); timer = setTimeout(() => void run(), SETTLE_MS); };
    void run();
    for (const name of CONTENT_EVENTS) window.addEventListener(name, again);
    return () => {
      live = false;
      clearTimeout(timer);
      for (const name of CONTENT_EVENTS) window.removeEventListener(name, again);
    };
  }, [query, user]);

  if (!user) {
    return isLoading ? null : <p className="text-sm text-foreground/70"><Link to="/auth" className="text-primary underline-offset-4 hover:underline">Sign in</Link> to search projects, creator tokens and posts too.</p>;
  }
  return groups.map(({ heading, items }) => (
    <section key={heading} aria-label={heading} className="space-y-2">
      <h2 className="text-sm font-medium">{heading}</h2>
      <ul className="divide-y divide-border rounded-md border border-border">
        {items.map(({ id, path, title, text }) => (
          <li key={id}>
            <Link to={path} className="block space-y-0.5 p-3 hover:bg-accent/40">
              <span className="block truncate text-sm font-medium text-primary">{title}</span>
              {text && <span className="line-clamp-2 break-words text-sm text-foreground/80">{text}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ));
}

function NewestPages() {
  const [sites, setSites] = useState<SiteListing[] | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => listKnownSites().then(
      (known) => { if (live) setSites(known.slice(0, NEWEST)); },
      (error) => console.warn('[new tab] the newest pages could not be read', error),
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
        <Link to="/sites" className="text-sm text-primary underline-offset-4 hover:underline">All sites</Link>
      </div>
      {!sites.length ? <p className="text-sm text-foreground/60">No pages here yet. They show up as other members connect.</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {sites.map((site) => <li key={site.address}><SiteLink site={site} /></li>)}
        </ul>
      )}
    </section>
  );
}
