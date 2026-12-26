import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SITE_MAX_PAGES, type SiteContent, type SitePage } from '@/lib/sites/siteDocument';
import { cn } from '@/lib/utils';

interface SitePagesProps {
  content: SiteContent;
  /** The place of the open page among the ones after the first, or null for the first. */
  open: number | null;
  onOpen: (page: number | null) => void;
  onChange: (pages: SitePage[]) => void;
}

/** The pages of the site being edited: open one, add one, remove the open one. */
export function SitePages({ content, open, onOpen, onChange }: SitePagesProps) {
  const pages = content.pages ?? [];
  const add = () => {
    let n = pages.length + 2;
    while (pages.some(({ path }) => path === `page-${n}`)) n += 1;
    onChange([...pages, { path: `page-${n}`, title: `Page ${n}`, html: `<h1>Page ${n}</h1>\n<p><a href="/">Back to the first page</a></p>` }]);
    onOpen(pages.length);
  };
  const tab = (label: string, page: number | null) => (
    <li key={page ?? 'first'} className="min-w-0 max-w-full">
      <button
        type="button"
        aria-pressed={open === page}
        onClick={() => onOpen(page)}
        className={cn(
          'max-w-[14rem] truncate rounded-md border px-2.5 py-1 text-sm',
          open === page ? 'border-primary/50 bg-primary/15 text-foreground' : 'border-border text-foreground/70 hover:text-foreground',
        )}
      >
        {label}
      </button>
    </li>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">Pages</span>
      <ul aria-label="Pages of this site" className="flex min-w-0 flex-wrap gap-2">
        {tab('First page', null)}
        {pages.map(({ path }, i) => tab(`/${path}`, i))}
      </ul>
      {pages.length < SITE_MAX_PAGES && (
        <Button type="button" size="sm" variant="ghost" className="gap-1" onClick={add}><Plus className="h-4 w-4" /> Add page</Button>
      )}
      {open !== null && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="gap-1"
          onClick={() => { onChange(pages.filter((_, i) => i !== open)); onOpen(null); }}
        >
          <Trash2 className="h-4 w-4" /> Remove this page
        </Button>
      )}
    </div>
  );
}
