import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Swarm Browser's answer when it has the Desk (desktop/src/publishingDesk/index.cjs). A website answers with its page. */
async function deskAddress(): Promise<string | null> {
  try {
    const res = await fetch('/?local=publishing-desk', { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    const { open } = await res.json() as { open?: unknown };
    return typeof open === 'string' && new URL(open).origin === window.location.origin ? open : null;
  } catch {
    return null;
  }
}

/** Opens the Publishing Desk in Swarm Browser, or says where it is. */
export function PublishingDeskDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let live = true;
    void deskAddress().then((address) => {
      if (!live) return;
      if (!address) return setMissing(true);
      window.open(address);
      onOpenChange(false);
    });
    return () => { live = false; };
    // Asked once, when it is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Publishing Desk</DialogTitle>
          <DialogDescription>
            Choose when your YouTube videos are shared on Swarm Space, MintMe and your other apps.
          </DialogDescription>
        </DialogHeader>
        {missing ? (
          <>
            <p className="text-sm text-foreground/80">
              The Desk is in the newest Swarm Browser for Windows, Mac and Linux, because your posts and keys are locked
              away on your own computer, where no web page can reach them.
            </p>
            <Button asChild className="justify-self-start">
              <Link to="/download" onClick={() => onOpenChange(false)}>Get Swarm Browser</Link>
            </Button>
          </>
        ) : (
          <Loader2 aria-label="Opening the Desk" className="h-5 w-5 animate-spin" />
        )}
      </DialogContent>
    </Dialog>
  );
}

export default PublishingDeskDialog;
