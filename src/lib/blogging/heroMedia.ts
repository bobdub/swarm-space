import { get, type Manifest as StoredManifest } from "@/lib/store";
import {
  decryptAndReassembleFile,
  importFileKey,
  type Manifest as EncryptedManifest,
} from "@/lib/fileEncryption";
import { reportDeliveryEvent } from "@/lib/pipeline/deliveryTelemetry";

interface EnsureManifestOptions {
  includeChunks?: boolean;
  sourcePeerId?: string;
}

type EnsureManifestFn = (
  manifestId: string,
  options?: EnsureManifestOptions
) => Promise<StoredManifest | null>;

export interface BlogHeroMedia {
  url: string;
  kind: "image" | "video";
  mime: string;
  /** Attachment this media was decrypted from, so reloads can reuse it. */
  manifestId?: string;
}

export interface BlogHeroLoadResult {
  /** Blob URL of the resolved hero, or null when nothing could be decrypted. */
  heroUrl: string | null;
  /** Full hero descriptor (kind + mime) when resolved. */
  hero: BlogHeroMedia | null;
  pendingManifestIds: string[];
}

export interface BlogMediaLoadResult {
  /** Every displayable attachment that could be decrypted, in attachment order. */
  media: BlogHeroMedia[];
  pendingManifestIds: string[];
}

export interface BlogMediaLoadOptions {
  /**
   * Media already decrypted on an earlier pass, keyed by manifest id. These are
   * returned as-is instead of being decrypted again, so retries while other
   * attachments are still syncing keep the same blob URLs.
   */
  reuse?: ReadonlyMap<string, BlogHeroMedia>;
  /** Stop after this many displayable items (the hero needs only one). */
  limit?: number;
  /**
   * Called with the media resolved so far each time another item resolves,
   * so callers can show the banner without waiting for slower attachments.
   */
  onProgress?: (media: BlogHeroMedia[]) => void;
}

/**
 * Resolve every displayable attachment (images and short video clips) of a
 * blog post from local store / mesh, in the order the author attached them.
 * The first item is the banner; the rest belong in the post's gallery.
 */
export async function loadBlogMedia(
  manifestIds: string[] | undefined,
  ensureManifest: EnsureManifestFn,
  options: BlogMediaLoadOptions = {},
): Promise<BlogMediaLoadResult> {
  if (!Array.isArray(manifestIds) || manifestIds.length === 0) {
    return { media: [], pendingManifestIds: [] };
  }

  const { reuse, limit = Infinity, onProgress } = options;
  const media: BlogHeroMedia[] = [];
  const pendingManifestIds = new Set<string>();

  for (const manifestId of manifestIds) {
    if (media.length >= limit) break;

    const reused = reuse?.get(manifestId);
    if (reused) {
      media.push(reused);
      onProgress?.([...media]);
      continue;
    }

    let manifest = await get<StoredManifest>("manifests", manifestId);
    const manifestIncomplete = !manifest?.fileKey || !manifest?.chunks?.length;

    if (manifestIncomplete) {
      const ensured = await ensureManifest(manifestId, { includeChunks: true });
      if (ensured) {
        manifest = ensured;
      }
    }

    if (!manifest?.fileKey || !manifest?.chunks?.length) {
      pendingManifestIds.add(manifestId);
      reportDeliveryEvent({ kind: 'manifest-pending', manifestId });
      continue;
    }

    const mime = manifest.mime ?? "";
    const kind: "image" | "video" | null = mime.startsWith("image/")
      ? "image"
      : mime.startsWith("video/")
        ? "video"
        : null;
    if (!kind) {
      continue;
    }

    try {
      const fileKey = await importFileKey(manifest);
      const decryptableManifest: EncryptedManifest = {
        ...manifest,
        mime: manifest.mime ?? "application/octet-stream",
        size: manifest.size ?? 0,
        originalName: manifest.originalName ?? manifest.fileId,
      };
      const blob = await decryptAndReassembleFile(decryptableManifest, fileKey);
      reportDeliveryEvent({ kind: 'manifest-resolved', manifestId });
      media.push({ url: URL.createObjectURL(blob), kind, mime, manifestId });
      onProgress?.([...media]);
    } catch (error) {
      // Chunks may not have arrived yet — this is expected during P2P sync.
      // Demote to debug to avoid console spam on the explore feed.
      console.debug(`[BlogMedia] Manifest ${manifestId} pending sync:`, error);
      pendingManifestIds.add(manifestId);
      reportDeliveryEvent({ kind: 'manifest-pending', manifestId });
      reportDeliveryEvent({ kind: 'decrypt-retry', manifestId });
    }
  }

  return { media, pendingManifestIds: Array.from(pendingManifestIds) };
}

/**
 * Resolve the best banner hero for a blog post from local store / mesh.
 * Accepts both images and short video clips — the first attachment of a
 * displayable type wins, so authors control the banner by attachment order.
 */
export async function loadBlogHeroImage(
  manifestIds: string[] | undefined,
  ensureManifest: EnsureManifestFn,
): Promise<BlogHeroLoadResult> {
  const { media, pendingManifestIds } = await loadBlogMedia(manifestIds, ensureManifest, { limit: 1 });
  const hero = media[0] ?? null;
  return { heroUrl: hero?.url ?? null, hero, pendingManifestIds };
}

/** Revoke blob URLs in `previous` that are no longer present in `next`. */
export function revokeDroppedMedia(previous: BlogHeroMedia[], next: BlogHeroMedia[]): void {
  const keep = new Set(next.map((item) => item.url));
  for (const item of previous) {
    if (!keep.has(item.url)) URL.revokeObjectURL(item.url);
  }
}
