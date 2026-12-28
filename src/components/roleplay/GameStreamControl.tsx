import { useState } from 'react';
import { ChevronDown, Eye, Loader2, MessageSquare, Radio, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { GameStream } from '@/hooks/useGameStream';
import { setFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { MAX_STREAM_DESCRIPTION } from '@/lib/streaming/liveRoom';

/** In the game's top bar: the Dragon Master goes live, the streamer stops, and everybody else sees that it is live. */
export function GameStreamControl({ stream, canStart }: { stream: GameStream; canStart: boolean }) {
  const { mine, atTable, busy, start, stop } = stream;
  const [asking, setAsking] = useState(false);
  const [title, setTitle] = useState('Roleplay game');
  const [description, setDescription] = useState('');

  if (mine && !busy) {
    const viewers = mine.viewerCount ?? 0;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="destructive" className="shrink-0 gap-1.5 px-2.5" aria-label={`Live, ${viewers} ${viewers === 1 ? 'viewer' : 'viewers'}. Stream options`}>
            <Radio className="h-4 w-4" /> Live <Eye className="ml-1 h-4 w-4" /> {viewers} <ChevronDown className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem className="gap-2" onSelect={() => setFloatingLiveDock({ roomId: mine.id, room: mine, title: mine.title })}>
            <MessageSquare className="h-4 w-4" /> Chat with viewers
          </DropdownMenuItem>
          <DropdownMenuItem className="gap-2" onSelect={() => void stop()}>
            <Square className="h-4 w-4" /> Stop streaming
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  if (!mine && atTable) {
    return (
      <span role="status" title="This game is being streamed: viewers see the board and cameras, and hear everyone" className="flex shrink-0 items-center gap-1.5 text-sm text-destructive">
        <Radio className="h-4 w-4" aria-hidden="true" /> Live
      </span>
    );
  }
  if (!canStart && !busy) return null;
  const go = async () => {
    const name = title.trim();
    if (name && await start(name, description.trim())) setAsking(false);
  };
  return (
    <>
      <Button size="sm" variant="outline" className="shrink-0 gap-1.5 px-2.5" onClick={() => setAsking(true)} disabled={busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />} Go live
      </Button>
      <Dialog open={asking && canStart} onOpenChange={(open) => { if (!busy) setAsking(open); }}>
        <DialogContent className="max-w-md">
          <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void go(); }}>
            <DialogHeader>
              <DialogTitle>Stream this game</DialogTitle>
              <DialogDescription>
                It becomes a public live post. Viewers see the board, the story, and everyone's cameras and shared screens, and hear everyone who speaks. Players see that the game is live.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="game-stream-title">Stream name</Label>
              <Input id="game-stream-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="game-stream-description">Description (optional)</Label>
              <Textarea id="game-stream-description" rows={2} maxLength={MAX_STREAM_DESCRIPTION} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !title.trim()} className="gap-2">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />} Go live
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
