import { useRef, useState } from 'react';
import { Copy, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { MEDIA_MAX_BYTES, MEDIA_TYPES, SITE_MAX_FILES, type SiteMedia } from '@/lib/sites/siteDocument';
import { prepareMedia } from '@/lib/sites/siteUpload';

const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** What to paste to use a file. */
function codeFor({ name, type }: SiteMedia): string {
  const src = `media/${name}`;
  if (type.startsWith('image/')) return `<img src="${src}" alt="">`;
  if (type.startsWith('audio/')) return `<audio src="${src}" controls></audio>`;
  if (type.startsWith('video/')) return `<video src="${src}" controls></video>`;
  return `@font-face { font-family: "${name.replace(/\..*$/, '')}"; src: url("${src}"); }`;
}

async function copyCode(file: SiteMedia): Promise<void> {
  try {
    await navigator.clipboard.writeText(codeFor(file));
    toast.success(`Copied. Paste it into the ${file.type.startsWith('font/') ? 'CSS' : 'HTML'} where you want it.`);
  } catch {
    toast.error("The code couldn't be copied");
  }
}

interface SiteFilesProps {
  media: SiteMedia[];
  urls: ReadonlyMap<string, string> | null;
  onAdd: (files: SiteMedia[]) => void;
  onRemove: (name: string) => void;
}

/** The pictures, sounds and other files of the site being edited. */
export function SiteFiles({ media, urls, onAdd, onRemove }: SiteFilesProps) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const total = media.reduce((sum, { size }) => sum + size, 0);

  const take = async (files: File[]) => {
    setBusy(true);
    const added: SiteMedia[] = [];
    const wrong: string[] = [];
    let room = MEDIA_MAX_BYTES - total;
    for (const file of files) {
      try {
        if (media.length + added.length >= SITE_MAX_FILES) throw new Error(`A site can have ${SITE_MAX_FILES} files.`);
        const ready = await prepareMedia(file, [...media, ...added].map(({ name }) => name));
        if (ready.size > room) throw new Error(`There is no room for ${file.name}: a site can have ${MEDIA_MAX_BYTES / 1024 / 1024} MB of files.`);
        room -= ready.size;
        added.push(ready);
      } catch (error) {
        console.warn('[Sites] a file could not be added', error);
        wrong.push(error instanceof Error ? error.message : `${file.name} couldn't be added.`);
      }
    }
    setProblems(wrong);
    setBusy(false);
    if (added.length) onAdd(added);
  };

  return (
    <section aria-label="Files" className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium">Files</h2>
          <p className="text-xs text-foreground/60">
            Pictures, sounds, short videos and fonts. {media.length ? `${kb(total)} of ${MEDIA_MAX_BYTES / 1024 / 1024} MB.` : 'Large pictures are made smaller.'}
          </p>
        </div>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Choose files"
          accept={Object.keys(MEDIA_TYPES).join(',')}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            void take(files);
          }}
        />
        <Button type="button" size="sm" variant="outline" className="gap-1" disabled={busy} onClick={() => picker.current?.click()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />} Add files
        </Button>
      </div>
      {problems.map((text) => <p key={text} role="alert" className="text-sm text-destructive">{text}</p>)}
      {media.length > 0 && (
        <ul className="divide-y divide-border">
          {media.map((file) => (
            <li key={file.name} className="flex items-center gap-3 py-2">
              {file.type.startsWith('image/') && urls?.has(file.name) && (
                <img src={urls.get(file.name)} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">media/{file.name}</p>
                <p className="text-xs text-foreground/60">{urls && !urls.has(file.name) ? 'Not on this device' : kb(file.size)}</p>
              </div>
              <Button type="button" size="sm" variant="ghost" className="gap-1" onClick={() => void copyCode(file)}><Copy className="h-4 w-4" /> Copy code</Button>
              <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file.name)}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
