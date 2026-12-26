import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SiteMedia } from '@/lib/sites/siteDocument';
import { mediaUrls } from '@/lib/sites/siteMedia';
import { subscribeSites } from '@/lib/sites/siteStore';

const NONE = new Map<string, string>();

/**
 * A site's files as addresses for its page, or null while they are being read.
 * `more` is true once files that were missing have come in; showing them loads
 * the page again, so that waits for `showMore`, unless `asTheyCome` is set.
 */
export function useSiteMedia(media: SiteMedia[] | undefined, asTheyCome = false) {
  // Typing in the editor makes a new list each time; only what is in it counts.
  const key = JSON.stringify(media ?? []);
  const [read, setRead] = useState<{ key: string; urls: Map<string, string> } | null>(null);
  const [latest, setLatest] = useState<Map<string, string> | null>(null);
  const list = useMemo(() => JSON.parse(key) as SiteMedia[], [key]);

  useEffect(() => {
    let live = true;
    setLatest(null);
    mediaUrls(list).then(
      (urls) => { if (live) setRead({ key, urls }); },
      (error) => {
        console.warn('[sites] files could not be read', error);
        if (live) setRead({ key, urls: NONE });
      },
    );
    return () => { live = false; };
  }, [key, list]);

  const urls = !list.length ? NONE : read?.key === key ? read.urls : null;
  const missing = urls ? list.length - urls.size : 0;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    const look = () => {
      mediaUrls(list).then((found) => {
        if (!live) return;
        if (!asTheyCome) setLatest(found);
        else if (list.length - found.size < missing) setRead({ key, urls: found });
      }, () => { /* read again on the next change */ });
    };
    const stop = subscribeSites(look);
    // One may have come in just before this began to listen.
    look();
    return () => { live = false; stop(); };
  }, [asTheyCome, key, list, missing]);

  const more = !!urls && !!latest && latest.size > urls.size;
  const showMore = useCallback(() => { if (latest) setRead({ key, urls: latest }); }, [key, latest]);
  return { urls, missing, more, showMore };
}
