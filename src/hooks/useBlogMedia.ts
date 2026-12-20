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
  const [media, setMedia] = useState<BlogHeroMedia[]>([]);
  const [pendingManifestIds, setPendingManifestIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const mediaRef = useRef<BlogHeroMedia[]>([]);

  const commit = useCallback((next: BlogHeroMedia[]) => {
    revokeDroppedMedia(mediaRef.current, next);
    mediaRef.current = next;
    setMedia(next);
  }, []);

  const load = useCallback(async () => {
    if (!enabled || !manifestIds || manifestIds.length === 0) {
      setPendingManifestIds([]);
      commit([]);
      return;
    }

    setLoading(true);
    try {
      const reuse = new Map<string, BlogHeroMedia>();
      for (const item of mediaRef.current) {
        if (item.manifestId) reuse.set(item.manifestId, item);
      }
      const result = await loadBlogMedia(manifestIds, ensureManifest, { reuse });
      setPendingManifestIds(result.pendingManifestIds);
      commit(result.media);
    } catch (error) {
      console.warn("[useBlogMedia] Failed to load blog media:", error);
    } finally {
      setLoading(false);
    }
  }, [enabled, manifestIds, ensureManifest, commit]);

  useEffect(() => {
    void load();
  }, [load]);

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
    return () => {
      revokeDroppedMedia(mediaRef.current, []);
      mediaRef.current = [];
    };
  }, []);

  return { media, loading, pendingManifestIds };
}
