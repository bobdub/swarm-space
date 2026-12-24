/**
 * WallDecorateComposer — fullscreen DOM overlay anchored over the 3D
 * canvas while a wall is being decorated. Hosts the standard
 * `PostComposer` so authors get text + media + walled-post features
 * for free. On post creation, pins the new post to the wall via
 * `decorateWall(...)` and routes the post to the project / Explore feed
 * exactly as PostComposer already does. Pictures made in the Lab are
 * offered above the composer and hang without a post.
 */
import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PostComposer } from '@/components/PostComposer';
import { LabPictureThumb } from '@/components/world/LabPictureView';
import { subscribeMintedPrefabs, type MintedRecord } from '@/lib/remix/mintedPrefabsStore';
import { pictureOfPrefab, type LabPicture } from '@/lib/world/labPicture';
import { decorateBuildingWall, decorateWall, hangPicture } from '@/lib/world/wallDecorations';
import { wallArtKey } from '@/lib/world/structureShape';
import { toast } from 'sonner';
import type { Post } from '@/types';

interface WallDecorateComposerProps {
  placementId: string;
  /** The outside wall panel of a building; absent for a plain wall. */
  slot?: string;
  projectId?: string | null;
  wallLabel?: string;
  onClose: () => void;
  onDecorated?: () => void;
}

export function WallDecorateComposer({
  placementId,
  slot,
  projectId,
  wallLabel,
  onClose,
  onDecorated,
}: WallDecorateComposerProps) {
  // Esc to close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const [mints, setMints] = useState<MintedRecord[]>([]);
  useEffect(() => subscribeMintedPrefabs(setMints), []);
  // The same creations the Builder's Lab tab lists for this Brain.
  const pictures = useMemo(() => mints
    .filter((r) => (projectId ? r.projectId === projectId : !r.projectId))
    .flatMap((r) => {
      const picture = pictureOfPrefab(r.prefab);
      return picture ? [{ id: r.id, name: r.prefab.label, picture }] : [];
    }), [mints, projectId]);

  const handleHang = async (picture: LabPicture) => {
    const hung = await hangPicture(placementId, slot ?? null, picture);
    if (hung) onDecorated?.();
    else toast.error('Could not hang the picture on this wall.');
    onClose();
  };

  const handlePostCreated = async (post: Post) => {
    try {
      // The post is already signed, stored and broadcast with
      // `wallPlacementId` set by PostComposer — it is an ordinary feed post
      // that also happens to be pinned here. Only the pin is written now.
      const pinned = slot
        ? await decorateBuildingWall(placementId, slot, post.id)
        : await decorateWall(placementId, post.id);
      if (!pinned) throw new Error('Wall is no longer owned by this account.');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('p2p-posts-updated'));
      }
      onDecorated?.();
    } catch (err) {
      console.warn('[wall.decorate] failed', err);
      toast.error('Could not pin post to wall.');
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[hsla(245,70%,4%,0.78)] backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-[hsla(174,59%,56%,0.4)] bg-[hsl(245_70%_8%/0.96)] p-4 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Decorate {wallLabel ?? 'wall'}
            </h2>
            <p className="text-xs text-muted-foreground">
              Your post appears on the wall and in the {projectId ? 'project feed' : 'Explore feed'}.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        {pictures.length > 0 && (
          <div className="mb-3" data-testid="decorate-lab-pictures">
            <p className="mb-1.5 text-xs text-muted-foreground">Hang a picture from your Lab (no post)</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {pictures.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => { void handleHang(p.picture); }}
                  title={`Hang ${p.name}`}
                  className="flex w-24 shrink-0 flex-col items-center gap-1 rounded-lg border border-border/60 bg-muted/30 p-2 hover:border-primary/60 hover:bg-primary/10"
                >
                  <LabPictureThumb picture={p.picture} className="h-12 w-auto max-w-full rounded-sm" />
                  <span className="w-full truncate text-center text-[11px]">{p.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <PostComposer
          autoFocus
          defaultProjectId={projectId ?? null}
          wallPlacementId={slot ? wallArtKey(placementId, slot) : placementId}
          onCancel={onClose}
          onPostCreated={(post) => { void handlePostCreated(post); }}
        />
      </div>
    </div>
  );
}