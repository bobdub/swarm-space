import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Plus, Search } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const QUERY_MAX = 200;

interface SearchTopProps {
  title: ReactNode;
  hint: string;
  /** What the box searches, for screen readers. */
  label: string;
  /** The search now shown, or '' for none. */
  query: string;
  /** Called with trimmed words, or '' when the box is cleared. */
  onSearch: (words: string) => void;
}

/** The top that a new tab and the Sites page share: a title, a way to make a page, and the search. */
export function SearchTop({ title, hint, label, query, onSearch }: SearchTopProps) {
  const { key } = useLocation();
  const [typed, setTyped] = useState(query);
  const box = useRef<HTMLInputElement>(null);

  // Every arrival, + pressed on the page it opens too. The box is ready to type in, but not on a phone, where the keyboard would cover the page.
  useEffect(() => {
    setTyped(query);
    if (!query && window.matchMedia?.('(pointer: fine)').matches) box.current?.focus();
  }, [key, query]);

  const onSubmit = (event: FormEvent) => { event.preventDefault(); onSearch(typed.trim()); };
  const onType = (words: string) => {
    setTyped(words);
    if (!words) onSearch('');
  };

  return (
    <>
      <header className="space-y-3 text-center">
        <div className="flex flex-wrap items-center justify-center gap-3 sm:grid sm:grid-cols-[1fr_auto_1fr]">
          <h1 className="font-display text-2xl font-bold tracking-tight sm:col-start-2 sm:text-3xl">{title}</h1>
          <Button asChild size="sm" variant="outline" className="gap-1 sm:justify-self-end"><Link to="/sites/edit?new"><Plus className="h-4 w-4" /> Create Page</Link></Button>
        </div>
        <p className="text-sm text-foreground/70">{hint}</p>
      </header>
      <form role="search" className="flex gap-2" onSubmit={onSubmit}>
        <Input
          ref={box}
          type="search"
          value={typed}
          maxLength={QUERY_MAX}
          onChange={(event) => onType(event.target.value)}
          placeholder="Search"
          aria-label={label}
          enterKeyHint="search"
        />
        <Button type="submit" className="shrink-0 gap-1"><Search className="h-4 w-4" /> Search</Button>
      </form>
    </>
  );
}
