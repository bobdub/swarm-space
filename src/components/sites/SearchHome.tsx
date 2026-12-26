import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DeviceResults } from '@/components/sites/DeviceResults';
import { NewestPages } from '@/components/sites/NewestPages';
import { SearchTop } from '@/components/sites/SearchTop';
import { SiteResults } from '@/components/sites/SiteSearch';

interface SearchHomeProps {
  /** The page this is on. */
  path: '/new-tab' | '/sites';
  /** Beside the heading of the newest pages. */
  more?: ReactNode;
  /** Below the newest pages, while nothing is searched. */
  children?: ReactNode;
}

/** The page that a new tab and Apps > Sites both show, so they always look and search the same. `?q=` is a search from the browser's address bar. */
export function SearchHome({ path, more, children }: SearchHomeProps) {
  const { state, search: address } = useLocation();
  const navigate = useNavigate();
  // Kept with the history entry, so Back returns to it, and out of the address, which a reload would send to the web host.
  const query = (state as { tabQuery?: string } | null)?.tabQuery ?? new URLSearchParams(address).get('q')?.trim() ?? '';
  const search = (words: string) => {
    if (words !== query) navigate(path, { state: words ? { tabQuery: words } : null });
  };

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-4 pb-24 pt-2 sm:pt-4">
      <SearchTop query={query} onSearch={search} />
      {query ? <><SiteResults query={query} heading="Pages" /><DeviceResults query={query} /></> : <><NewestPages more={more} />{children}</>}
    </main>
  );
}
