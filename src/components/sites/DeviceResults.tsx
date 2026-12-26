import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { searchDevice, type FoundGroup } from '@/lib/newTabSearch';

/** Posts arrive in bursts when a peer connects. */
const SETTLE_MS = 400;
/** Said when what `searchDevice` reads may have changed, a Stop Support in another window included. */
const CONTENT_EVENTS = ['p2p-posts-updated', 'p2p-projects-updated', 'creator-token-updated', 'network-content-toggle'];

/** Projects, creator tokens and posts, whose pages need an account or a guest visit. */
export function DeviceResults({ query }: { query: string }) {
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
