import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Trash2 } from 'lucide-react';
import { getUserProjects } from '@/lib/projects';
import { getCurrentUser } from '@/lib/auth';
import type { Project } from '@/types';

/** A portal already standing in the world, as the modal needs to show it. */
export interface PlacedPortalSummary {
  id: string;
  projectId: string;
  projectName: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onConfirm: (projectId: string, projectName: string) => void;
  /** Every portal this player has placed. Listed on its own so a portal
   *  can always be removed, even when its project no longer shows in the
   *  project list (left, deleted, or not loaded yet). */
  placedPortals?: PlacedPortalSummary[];
  /** Remove a placed portal by its portal id. */
  onDeletePortal?: (portalId: string) => void;
}

export function DropPortalModal({ open, onClose, onConfirm, placedPortals = [], onDeletePortal }: Props) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<PlacedPortalSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const user = await getCurrentUser();
        if (!user) { setProjects([]); return; }
        const list = await getUserProjects();
        if (!cancelled) setProjects(list);
      } catch (err) {
        console.warn('[DropPortalModal] failed to load projects:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  const placedByProject = new Set(placedPortals.map((p) => p.projectId));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Portals</DialogTitle>
          <DialogDescription>
            Plant a portal in the brain that warps visitors to one of your project hubs, or remove one you placed.
          </DialogDescription>
        </DialogHeader>

        {placedPortals.length > 0 && onDeletePortal && (
          <section aria-labelledby="placed-portals-heading" className="space-y-2">
            <h3 id="placed-portals-heading" className="text-xs font-semibold uppercase tracking-wide text-foreground/60">
              Your placed portals
            </h3>
            <ul className="space-y-1.5">
              {placedPortals.map((portal) => (
                <li
                  key={portal.id}
                  className="flex items-center gap-2 rounded-md border border-border/60 px-3 py-1.5"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                  <span className="flex-1 truncate text-sm">{portal.projectName}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove portal to ${portal.projectName}`}
                    onClick={() => setConfirmDelete(portal)}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" />
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="drop-portal-heading" className="space-y-2">
          <h3 id="drop-portal-heading" className="text-xs font-semibold uppercase tracking-wide text-foreground/60">
            Drop a portal
          </h3>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {loading ? (
              <p className="text-sm text-foreground/60">Loading projects…</p>
            ) : projects.length === 0 ? (
              <p className="text-sm text-foreground/60">
                You need to be a member of at least one project to drop a portal.
              </p>
            ) : (
              projects.map((p) => {
                const placed = placedByProject.has(p.id);
                return (
                  <Button
                    key={p.id}
                    type="button"
                    variant="outline"
                    className="w-full justify-between"
                    onClick={() => { onConfirm(p.id, p.name); onClose(); }}
                  >
                    <span className="truncate">{p.name}</span>
                    {placed && (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
                        placed · tap to move
                      </span>
                    )}
                  </Button>
                );
              })
            )}
          </div>
        </section>

        <AlertDialog open={!!confirmDelete} onOpenChange={(o) => { if (!o) setConfirmDelete(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove your portal?</AlertDialogTitle>
              <AlertDialogDescription>
                This will remove your portal to <strong>{confirmDelete?.projectName}</strong> from the world.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (confirmDelete && onDeletePortal) onDeletePortal(confirmDelete.id);
                  setConfirmDelete(null);
                }}
              >
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
