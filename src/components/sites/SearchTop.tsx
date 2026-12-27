import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, Plus, Search } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { resolveSwarmPath } from '@/lib/routing/swarmLinks';
import { isAppLink } from '@/lib/routing/appLink';
import { typedWebAddress, webSearchLink } from '@/lib/webAddress';

const QUERY_MAX = 200;

interface SearchTopProps {
  /** The search now shown, or '' for none. */
  query: string;
  /** Called with trimmed words, or '' when the box is cleared. */
  onSearch: (words: string) => void;
}

/** The top that a new tab and the Sites page share: a title, a way to make a page, the search, and a way out to the ordinary web. */
export function SearchTop({ query, onSearch }: SearchTopProps) {
  const { key } = useLocation();
  const navigate = useNavigate();
  const [typed, setTyped] = useState(query);
  const box = useRef<HTMLInputElement>(null);

  // Every arrival, + pressed on the page it opens too. The box is ready to type in, but not on a phone, where the keyboard would cover the page.
  useEffect(() => {
    setTyped(query);
    if (!query && window.matchMedia?.('(pointer: fine)').matches) box.current?.focus();
  }, [key, query]);

  const web = typedWebAddress(typed);
  // A link to SWARM stays in the app, where a fresh load would end calls and drop peers.
  const inApp = isAppLink(typed) ? resolveSwarmPath(typed) : web && resolveSwarmPath(web.href);
  const words = typed.trim();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (inApp) navigate(inApp);
    else if (web) window.open(web.href, '_blank', 'noopener,noreferrer');
    else onSearch(words);
  };
  const onType = (text: string) => {
    setTyped(text);
    if (!text) onSearch('');
  };

  return (
    <>
      <header className="space-y-3 text-center">
        <div className="flex flex-wrap items-center justify-center gap-3 sm:grid sm:grid-cols-[1fr_auto_1fr]">
          <h1 className="font-display text-2xl font-bold tracking-tight sm:col-start-2 sm:text-3xl"><Link to="/">Swarm Networking</Link></h1>
          <Button asChild size="sm" variant="outline" className="gap-1 sm:justify-self-end"><Link to="/sites/edit?new"><Plus className="h-4 w-4" /> Create Page</Link></Button>
        </div>
        <p className="text-sm text-foreground/70">Search for a project, page, creator token or post your system knows, or type a web address.</p>
      </header>
      <form role="search" className="flex gap-2" onSubmit={onSubmit}>
        <Input
          ref={box}
          type="search"
          value={typed}
          maxLength={QUERY_MAX}
          onChange={(event) => onType(event.target.value)}
          placeholder="Search or type a web address"
          aria-label="Search this device or type a web address"
          enterKeyHint="search"
        />
        <Button type="submit" className="shrink-0 gap-1"><Search className="h-4 w-4" /> Search</Button>
      </form>
      {!inApp && (
        <div className="flex justify-center">
          <Button asChild size="sm" variant="outline" className="max-w-full gap-1">
            <a href={web?.href ?? webSearchLink(words)} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-4 w-4 shrink-0" />
              <span className="truncate">{web ? `Go to ${web.host}` : words ? `Search the web for “${words}”` : 'Search the web with DuckDuckGo'}</span>
            </a>
          </Button>
        </div>
      )}
    </>
  );
}
