import { useCallback, useEffect, useRef, useState } from "react";

import { useP2PContext } from "@/contexts/P2PContext";
import {
  loadBlogMedia,
  revokeDroppedMedia,
  type BlogHeroMedia,
} from "@/lib/blogging/heroMedia";

const RETRY_MS = 2500;

/**
 * Decrypts every image / video attached to a blog post, in attachment order.
 * Retries while attachments are still syncing over the mesh, keeps already
 * decrypted items (and their blob URLs) across retries, and revokes the URLs
 * it no longer needs.
 */
export function useBlogMedia(manifestIds: string[] | undefined, enabled = true) {
  const { ensureManifest } = useP2PContext();
  // Read through a ref: the offline fallback context hands out a new function
  // on every render, which must not restart or invalidate a pass.
  const ensureManifestRef = useRef(ensureManifest);
  ensureManifestRef.current = ensureManifest;
  const [media, setMedia] = useState<BlogHeroMedia[]>([]);
  const [pendingManifestIds, setPendingManifestIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const mediaRef = useRef<BlogHeroMedia[]>([]);
  // Loads run one at a time: a request made while one is running is folded
  // into a single follow-up run, so a URL offered for reuse is never revoked
  // by an overlapping load before it is returned.
  const runningRef = useRef(false);
  const rerunRef = useRef(false);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  const commit = useCallback((next: BlogHeroMedia[]) => {
    revokeDroppedMedia(mediaRef.current, next);
    mediaRef.current = next;
    setMedia(next);
  }, []);

  const runOnce = useCallback(async () => {
    const generation = generationRef.current;
    const isCurrent = () => mountedRef.current && generation === generationRef.current;

    if (!enabled || !manifestIds || manifestIds.length === 0) {
      setPendingManifestIds([]);
      commit([]);
      return;
    }

    const previous = mediaRef.current;
    const reuse = new Map<string, BlogHeroMedia>();
    for (const item of previous) {
      if (item.manifestId) reuse.set(item.manifestId, item);
    }

    setLoading(true);
    try {
      const result = await loadBlogMedia(manifestIds, (id, opts) => ensureManifestRef.current(id, opts), {
        reuse,
        // Show what has resolved so far (keeping earlier items still to be
        // reached) without revoking anything until the pass completes.
        onProgress: (partial) => {
          if (!isCurrent()) return;
          const seen = new Set(partial.map((item) => item.url));
          setMedia([...partial, ...previous.filter((item) => !seen.has(item.url))]);
        },
      });

      if (!isCurrent()) {
        // Superseded or unmounted: drop only the URLs this pass created.
        revokeDroppedMedia(result.media, mediaRef.current);
        return;
      }
      setPendingManifestIds(result.pendingManifestIds);
      commit(result.media);
    } catch (error) {
      console.warn("[useBlogMedia] Failed to load blog media:", error);
      if (isCurrent()) setMedia(mediaRef.current);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [enabled, manifestIds, commit]);

  // The loop always runs the newest pass, even if the post changed mid-run.
  const runOnceRef = useRef(runOnce);
  runOnceRef.current = runOnce;

  const load = useCallback(async () => {
    if (runningRef.current) {
      rerunRef.current = true;
      return;
    }
    runningRef.current = true;
    try {
      do {
        rerunRef.current = false;
        await runOnceRef.current();
      } while (rerunRef.current && mountedRef.current);
    } finally {
      runningRef.current = false;
    }
  }, []);

  // A new post / attachment list makes any in-flight pass obsolete.
  useEffect(() => {
    generationRef.current += 1;
  }, [runOnce]);

  // Reload whenever the pass itself changes (new post or attachment list).
  useEffect(() => {
    void load();
  }, [load, runOnce]);

  useEffect(() => {
    if (pendingManifestIds.length === 0) return;
    const retry = window.setTimeout(() => void load(), RETRY_MS);
    return () => window.clearTimeout(retry);
  }, [pendingManifestIds, load]);

  useEffect(() => {
    if (pendingManifestIds.length === 0) return;
    const handlePostsUpdated = () => void load();
    window.addEventListener("p2p-posts-updated", handlePostsUpdated);
    return () => window.removeEventListener("p2p-posts-updated", handlePostsUpdated);
  }, [pendingManifestIds.length, load]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokeDroppedMedia(mediaRef.current, []);
      mediaRef.current = [];
    };
  }, []);

  return { media, loading, pendingManifestIds };
}
