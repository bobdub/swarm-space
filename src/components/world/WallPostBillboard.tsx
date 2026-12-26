/**
 * WallPostBillboard — renders the FULL post (header + body text +
 * live media) as a composite poster glued to the wall's front face
 * (+z in the block's local frame). Uses a backing mesh for opacity
 * plus a drei <Html transform> layer for real DOM so video/audio
 * actually play. Layout adapts to the wall's aspect ratio:
 *   - text only        → header + body fills
 *   - media only       → header + media fills
 *   - media + caption  → header + media (~65%) + caption (clamped)
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { YouTubeFacade } from '@/components/blogging/YouTubeFacade';
import { useFrame } from '@react-three/fiber';
import { useSkipsHeavyMedia } from '@/lib/brain/builderRenderModeStore';
import { isMediaOccluded } from '@/lib/world/mediaOcclusion';
import { get, getAll } from '@/lib/store';
import { importFileKey, decryptAndReassembleFile, type Manifest } from '@/lib/fileEncryption';
import { progressiveDecryptToBlob } from '@/lib/torrent/streamingDecryptor';
import { ensureManifestChunks } from '@/lib/p2p/chunkFetch';
import { tryGetP2PManager } from '@/lib/p2p/manager';
import { getCurrentUser } from '@/lib/auth';
import { useCanViewWalledPost } from '@/hooks/useCanViewWalledPost';
import type { Post } from '@/types';

interface WallPostBillboardProps {
  postId: string;
  placementId?: string | null;
  width: number;
  height: number;
  depth: number;
}

function relTime(ts?: string): string {
  if (!ts) return '';
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

type MediaState =
  | { kind: 'none' }
  | { kind: 'pending' }
  | { kind: 'syncing'; message: string }
  | { kind: 'locked'; reason: 'walled' | 'nsfw' }
  | { kind: 'error'; name?: string }
  | { kind: 'image' | 'video' | 'audio' | 'file'; url: string; mime: string; name?: string };

// Extract a YouTube video id from common URL shapes (watch, youtu.be, shorts, embed).
function extractYouTubeId(text: string): string | null {
  if (!text) return null;
  const re = /(?:youtube\.com\/(?:watch\?(?:[^"\s]*&)?v=|shorts\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;
  const m = text.match(re);
  return m ? m[1] : null;
}

function extractVimeoId(text: string): string | null {
  if (!text) return null;
  const m = text.match(/vimeo\.com\/(?:video\/)?(\d{6,})/i);
  return m ? m[1] : null;
}

/** Base and Light leave the wall bare: nothing is drawn, and its media is never pulled from peers. */
export function WallPostBillboard(props: WallPostBillboardProps) {
  return useSkipsHeavyMedia() ? null : <Billboard {...props} />;
}

function Billboard({ postId, placementId, width, height, depth }: WallPostBillboardProps) {
  const [post, setPost] = useState<Post | null>(null);
  const paidFor = useCanViewWalledPost(post, getCurrentUser()?.id);
  const [media, setMedia] = useState<MediaState>({ kind: 'none' });
  const [extraCount, setExtraCount] = useState(0);
  const [retryTick, setRetryTick] = useState(0);
  const objectUrlRef = useRef<string | null>(null);
  const posterRef = useRef<THREE.Group>(null);
  const lastOcclusionCheck = useRef(0);
  const [occluded, setOccluded] = useState(false);
  useFrame(({ scene, camera, clock }) => {
    if (!posterRef.current) return;
    // The render clock restarts at 0 after a pause; don't wait for it to catch up.
    const since = clock.elapsedTime - lastOcclusionCheck.current;
    if (since >= 0 && since < 0.15) return;
    lastOcclusionCheck.current = clock.elapsedTime;
    const point = posterRef.current.localToWorld(new THREE.Vector3(0, 0, 0.01));
    setOccluded(isMediaOccluded(scene, camera, point));
  });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const p = await get<Post>('posts', postId);
        if (p) {
          if (!cancelled) setPost(p);
          return;
        }
        if (placementId) {
          const posts = await getAll<Post>('posts');
          const fallback = posts
            .filter((entry) => entry.wallPlacementId === placementId)
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
          if (!cancelled) setPost(fallback);
          return;
        }
        if (!cancelled) setPost(null);
      } catch { /* noop */ }
    };
    void load();
    const onUpdate = () => { void load(); };
    window.addEventListener('p2p-posts-updated', onUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener('p2p-posts-updated', onUpdate);
    };
  }, [postId, placementId]);

  // Resolve the post's primary attachment into a playable object URL.
  useEffect(() => {
    let cancelled = false;
    const revoke = () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
    if (!post) { setMedia({ kind: 'none' }); setExtraCount(0); revoke(); return; }
    const ids = post.manifestIds ?? [];
    setExtraCount(Math.max(0, ids.length - 1));
    if (ids.length === 0) { setMedia({ kind: 'none' }); revoke(); return; }
    // Lock-out states keep header+body but block media.
    const unlocked = paidFor || (post.unlockedBy ?? []).length > 0 || post.walledCommunityUnlocked;
    if (post.walled && !unlocked) { setMedia({ kind: 'locked', reason: 'walled' }); revoke(); return; }
    if (post.nsfw) { setMedia({ kind: 'locked', reason: 'nsfw' }); revoke(); return; }

    setMedia({ kind: 'pending' });
    const fileId = ids[0];

    // Peers rarely hold the manifest/chunks for someone else's wall video.
    // Mirror the feed's FilePreview path: fetch from the mesh, then decrypt,
    // then sweep once more if a piece landed late.
    const resolveManifest = async (): Promise<Manifest | null> => {
      const local = (await get('manifests', fileId)) as Manifest | undefined;
      if (local?.chunks?.length && local.fileKey) return local;
      const manager = tryGetP2PManager();
      if (!manager) return local ?? null;
      if (!cancelled) setMedia({ kind: 'syncing', message: 'fetching from peers…' });
      try {
        const remote = (await manager.ensureManifest(fileId, { includeChunks: true })) as Manifest | null;
        if (remote?.chunks?.length && remote.fileKey) return remote;
      } catch (err) {
        console.debug('[WallPostBillboard] ensureManifest failed', err);
      }
      return ((await get('manifests', fileId)) as Manifest | undefined) ?? null;
    };

    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let busy = false;

    const load = async () => {
      if (cancelled || busy) return;
      busy = true;
      attempt += 1;
      try {
        const manifest = await resolveManifest();
        if (cancelled) return;
        if (!manifest || !manifest.chunks?.length || !manifest.fileKey) {
          scheduleRetry('waiting for the file to reach the mesh…');
          return;
        }

        const pre = await ensureManifestChunks(manifest);
        if (cancelled) return;
        if (!pre.ok && pre.missing.length === manifest.chunks.length) {
          scheduleRetry(
            pre.offline
              ? 'offline — connect to the SWARM'
              : `waiting on ${pre.missing.length} piece(s) from peers…`,
          );
          return;
        }

        const fileKey = await importFileKey(manifest);
        const runDecrypt = () => (manifest.chunks.length > 100
          ? progressiveDecryptToBlob(manifest)
          : decryptAndReassembleFile(manifest, fileKey));

        let blob: Blob;
        try {
          blob = await runDecrypt();
        } catch (firstErr) {
          console.debug('[WallPostBillboard] decrypt retry after chunk sweep', firstErr);
          if (cancelled) return;
          setMedia({ kind: 'syncing', message: 'fetching missing pieces…' });
          const retryFetch = await ensureManifestChunks(manifest);
          if (cancelled) return;
          if (!retryFetch.ok) {
            scheduleRetry(`waiting on ${retryFetch.missing.length} piece(s) from peers…`);
            return;
          }
          blob = await runDecrypt();
        }
        if (cancelled) return;
        revoke();
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        const mime = blob.type || manifest.mime || 'application/octet-stream';
        const kind: MediaState['kind'] = mime.startsWith('image/')
          ? 'image'
          : mime.startsWith('video/')
          ? 'video'
          : mime.startsWith('audio/')
          ? 'audio'
          : 'file';
        setMedia({ kind, url, mime, name: manifest.originalName });
      } catch (err) {
        console.debug('[WallPostBillboard] media resolve failed', err);
        if (!cancelled) scheduleRetry('media unavailable — tap to retry');
      } finally {
        busy = false;
      }
    };

    // Bounded backoff: 3 tries, then park on a tappable message.
    function scheduleRetry(message: string) {
      if (cancelled) return;
      if (attempt >= 3) {
        setMedia({ kind: 'error', name: `${message} (tap to retry)` });
        return;
      }
      setMedia({ kind: 'syncing', message });
      timer = setTimeout(() => { void load(); }, 2500 * attempt);
    }

    void load();
    const onUpdate = () => { attempt = 0; void load(); };
    window.addEventListener('p2p-posts-updated', onUpdate);
    window.addEventListener('content-transfer-progress', onUpdate);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('p2p-posts-updated', onUpdate);
      window.removeEventListener('content-transfer-progress', onUpdate);
    };
  }, [post, retryTick, paidFor]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  // World-space plane dims for the poster.
  const planeW = width * 0.96;
  const planeH = height * 0.96;

  // Map world-units → CSS pixels for the <Html transform> layer at a fixed
  // density so type stays sharp regardless of wall size. Drei's transformed
  // Html uses a 40px-per-world-unit baseline, so include that baseline when
  // scaling the DOM poster back onto the physical wall plane.
  const PX_PER_M = 256;
  const HTML_TRANSFORM_BASELINE = 40;
  const cssW = Math.max(160, Math.round(planeW * PX_PER_M));
  const cssH = Math.max(120, Math.round(planeH * PX_PER_M));
  const htmlScale = (planeW * HTML_TRANSFORM_BASELINE) / cssW;

  const hasBody = !!(post?.content && post.content.trim().length > 0);
  const ytId = useMemo(() => extractYouTubeId(post?.content ?? ''), [post?.content]);
  const vimeoId = useMemo(() => extractVimeoId(post?.content ?? ''), [post?.content]);
  const hasEmbed = (!!ytId || !!vimeoId) && media.kind === 'none';
  const hasMedia = media.kind !== 'none' || hasEmbed;
  const mediaShare = hasBody && hasMedia ? 0.65 : hasMedia ? 0.86 : 0;
  const bodyShare = hasBody ? (hasMedia ? 0.27 : 0.86) : 0;

  const renderMedia = useMemo(() => {
    if (media.kind === 'none' && ytId) {
      return (
        <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 6, overflow: 'hidden' }}>
          <YouTubeFacade videoId={ytId} title="YouTube video" />
        </div>
      );
    }
    if (media.kind === 'none' && vimeoId) {
      return (
        <iframe
          src={`https://player.vimeo.com/video/${vimeoId}`}
          title="Vimeo video"
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          style={{ width: '100%', height: '100%', border: 0, borderRadius: 6, background: '#000' }}
        />
      );
    }
    switch (media.kind) {
      case 'image':
        return (
          <img
            src={media.url}
            alt=""
            draggable={false}
            style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 6, display: 'block' }}
          />
        );
      case 'video':
        return (
          <video
            src={media.url}
            controls
            playsInline
            muted
            loop
            autoPlay
            style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 6, background: '#000' }}
          />
        );
      case 'audio':
        return (
          <div style={{
            width: '100%', height: '100%', display: 'flex', alignItems: 'center',
            justifyContent: 'center', padding: 12, background: '#0b0820', borderRadius: 6,
          }}>
            <audio src={media.url} controls style={{ width: '100%' }} />
          </div>
        );
      case 'file':
        return (
          <a href={media.url} download={media.name ?? 'attachment'} style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%',
            background: '#0b0820', borderRadius: 6, color: '#e9d5ff', textDecoration: 'none',
            fontSize: 14, padding: 12, textAlign: 'center',
          }}>📎 {media.name ?? 'Attachment'}</a>
        );
      case 'locked':
        return (
          <div style={{
            width: '100%', height: '100%', display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: '#1a0b2e', borderRadius: 6,
            color: '#fbcfe8', fontSize: 14, padding: 12, textAlign: 'center',
          }}>
            {media.reason === 'walled' ? '🔒 Walled post — unlock in feed' : '⚠ NSFW — view in feed'}
          </div>
        );
      case 'pending':
        return (
          <div style={{
            width: '100%', height: '100%', display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: '#0b0820', borderRadius: 6,
            color: '#a78bfa', fontSize: 13,
          }}>media syncing…</div>
        );
      case 'syncing':
        return (
          <div style={{
            width: '100%', height: '100%', display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: '#0b0820', borderRadius: 6,
            color: '#a78bfa', fontSize: 13, padding: 12, textAlign: 'center',
          }}>{media.message}</div>
        );
      case 'error':
        return (
          <div
            onClick={() => setRetryTick((n) => n + 1)}
            style={{
            width: '100%', height: '100%', display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: '#0b0820', borderRadius: 6,
            color: '#fca5a5', fontSize: 13, padding: 12, textAlign: 'center', cursor: 'pointer',
          }}>{media.name ?? 'media unavailable'}</div>
        );
      default:
        return null;
    }
  }, [media, ytId, vimeoId]);

  if (!post) return null;

  const author = post.authorName || post.author?.slice(0, 18) || 'anon';

  return (
    <group ref={posterRef} position={[0, height / 2, depth / 2 + 0.02]}>
      {/* Backing mesh — opaque so the poster reads on glass/window walls. */}
      <mesh>
        <planeGeometry args={[planeW, planeH]} />
        <meshStandardMaterial color="#0f0a1f" roughness={0.7} />
      </mesh>
      {/* Frame trim */}
      <mesh position={[0, 0, 0.002]}>
        <planeGeometry args={[planeW * 0.995, planeH * 0.995]} />
        <meshBasicMaterial color="#a78bfa" transparent opacity={0.18} />
      </mesh>
      <Html
        transform
        position={[0, 0, 0.01]}
        scale={htmlScale}
        zIndexRange={[10, 0]}
        style={{ pointerEvents: occluded ? 'none' : 'auto', display: occluded ? 'none' : undefined }}
      >
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            width: cssW,
            height: cssH,
            boxSizing: 'border-box',
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            background: 'hsl(245 70% 8% / 0.96)',
            color: 'hsl(0 0% 95%)',
            border: '1px solid hsl(265 80% 70% / 0.35)',
            borderRadius: 10,
            fontFamily: 'system-ui, sans-serif',
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div style={{
            display: 'flex', justifyContent: 'space-between', gap: 8,
            fontSize: 13, lineHeight: 1.2,
          }}>
            <span style={{
              fontWeight: 600, color: '#e9d5ff', overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>{author}</span>
            <span style={{ color: '#a78bfa', opacity: 0.85 }}>{relTime(post.createdAt)}</span>
          </div>

          {/* Media */}
          {hasMedia && (
            <div style={{
              flex: `${Math.round(mediaShare * 100)} 1 0`,
              minHeight: 0,
              position: 'relative',
            }}>
              {renderMedia}
              {extraCount > 0 && (
                <div style={{
                  position: 'absolute', top: 6, right: 6,
                  background: 'rgba(0,0,0,0.6)', color: '#fff',
                  fontSize: 11, padding: '2px 6px', borderRadius: 999,
                }}>+{extraCount}</div>
              )}
            </div>
          )}

          {/* Body */}
          {hasBody && (
            <div style={{
              flex: `${Math.round(bodyShare * 100)} 1 0`,
              minHeight: 0,
              overflow: 'hidden',
              color: '#f5f3ff',
              fontSize: 14,
              lineHeight: 1.4,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical' as const,
              WebkitLineClamp: hasMedia ? 4 : 12,
            }}>
              {post.content}
            </div>
          )}

          {!hasBody && !hasMedia && (
            <div style={{ color: '#a78bfa', fontSize: 13, opacity: 0.7 }}>(empty post)</div>
          )}
        </div>
      </Html>
    </group>
  );
}