import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { P2PStatusIndicator } from '@/components/P2PStatusIndicator';
import { NewestPages } from '@/components/sites/NewestPages';
import { SearchTop } from '@/components/sites/SearchTop';
import { SiteResults } from '@/components/sites/SiteSearch';
import { useAuth } from '@/hooks/useAuth';
import { searchDevice, type FoundGroup } from '@/lib/newTabSearch';

/** Sites arrive in bursts when a peer connects. */
const SETTLE_MS = 400;
/** Said when what `searchDevice` reads may have changed, a Stop Support in another window included. */
const CONTENT_EVENTS = ['p2p-posts-updated', 'p2p-projects-updated', 'creator-token-updated', 'network-content-toggle'];

/** `/new-tab`, which Swarm Browser's + button and Ctrl/Cmd+T open: a search, the newest pages known here, and a way to make one. */
export default function NewTab() {
  const { state } = useLocation();
  const navigate = useNavigate();
  // Kept with the history entry, so Back returns to it, and out of the address, which a reload would send to the web host.
  const query = (state as { tabQuery?: string } | null)?.tabQuery ?? '';
  const search = (words: string) => {
    if (words !== query) navigate('/new-tab', { state: words ? { tabQuery: words } : null });
  };

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-4 pb-24 pt-2 sm:pt-4">
      {/* This page has no app header. A running call's bar goes right below (CallBar). */}
      <div className="fixed right-3 top-2 z-40 rounded-full border border-border bg-card/95"><P2PStatusIndicator showPeers /></div>
      <SearchTop
        title={<Link to="/">Swarm Networking</Link>}
        hint="Search for a project, page, creator token or post your system knows."
        label="Search this device"
        query={query}
        onSearch={search}
      />
      {query ? <><SiteResults query={query} heading="Pages" /><DeviceResults query={query} /></> : (
        <NewestPages more={<Link to="/sites" className="text-sm text-primary underline-offset-4 hover:underline">All sites</Link>} />
      )}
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
