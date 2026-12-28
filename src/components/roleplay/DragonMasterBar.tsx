import { useState } from 'react';
import { Flame, FolderOpen, Loader2, LogOut, Play, Save, Send, Square, TriangleAlert } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MAX_STORY_LENGTH } from '@/lib/roleplay/log';
import type { Phase } from '@/lib/roleplay/roleplayTable';
import { dangerText, type SavedGame } from '@/lib/roleplay/savedGame';
import type { Direction } from '@/lib/roleplay/squares';
import { SavedGamesDialog } from './SavedGamesDialog';

interface Props {
  isDm: boolean;
  seatFree: boolean;
  /** They entered as Dragon Master, and the room is about to say whether the seat is free. */
  seating: boolean;
  phase: Phase;
  /** A member's finished game becomes a post; a guest cannot post. */
  canPost: boolean;
  /** Dangers waiting for their scene, by the player who stands in them. */
  dangers: Array<{ id: string; who: string; level: number }>;
  saves: readonly SavedGame[];
  /** Players who rolled a 10 and wait to hear whether they move. */
  asks: Array<{ id: string; who: string; toward: Direction }>;
  onRule: (playerId: string, moves: boolean) => void;
  onClaim: () => void;
  onLeave: () => void;
  onStart: () => void;
  onEnd: () => void;
  onSave: () => void;
  onResume: (id: string) => void;
  onNarrate: (text: string) => void;
  onScene: (playerId: string, text: string) => void;
  onPassDanger: (playerId: string) => void;
}

/** Under the board: the Dragon-Master's controls, or the empty seat for anyone to take. */
export function DragonMasterBar({
  isDm, seatFree, seating, phase, canPost, dangers, saves, asks, onRule, onClaim, onLeave, onStart, onEnd, onSave, onResume, onNarrate, onScene, onPassDanger,
}: Props) {
  const [story, setStory] = useState('');
  const [choosing, setChoosing] = useState(false);
  const ended = phase === 'ended' && (
    <Button type="button" variant="outline" className="shrink-0 gap-2 px-3" aria-label="Leave" onClick={onLeave}><LogOut className="h-4 w-4" /> <span className={isDm ? 'hidden sm:inline' : undefined}>Leave</span></Button>
  );
  if (!isDm) {
    if (!seatFree && !ended) return null;
    return (
      <div className="flex flex-wrap items-center justify-center gap-3 px-2 py-1.5 text-sm">
        {ended && <span>The game is over.</span>}
        {seatFree && (seating ? (
          <span role="status" className="flex items-center gap-2 text-foreground/80"><Loader2 className="h-4 w-4 animate-spin" /> Taking the Dragon-Master's seat…</span>
        ) : (
          <>
            <span className="text-foreground/80">Nobody is Dragon-Master.</span>
            <Button size="sm" className="gap-2" onClick={onClaim}><Flame className="h-4 w-4" /> Become Dragon-Master</Button>
          </>
        ))}
        {ended}
      </div>
    );
  }
  const ask = asks[0];
  // One prompt at a time: a waiting 10 is answered first, and no scene can be sent for a danger not shown yet.
  const held = !!ask && dangers.length > 0;
  const danger = held ? undefined : dangers[0];
  const tell = () => {
    if (held || !story.trim()) return;
    if (danger) onScene(danger.id, story);
    else onNarrate(story);
    setStory('');
  };
  const open = saves.filter((s) => !s.over);
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); tell(); }}>
      {ask && (
        <div role="status" className="flex items-center gap-2 rounded-lg bg-accent/15 px-3 py-1 text-sm">
          <span className="min-w-0 flex-1"><span className="inline-block max-w-32 truncate align-bottom sm:max-w-none">{ask.who}</span> reached 10. Move {ask.toward}?{asks.length > 1 ? ` (${asks.length - 1} more waiting)` : ''}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onRule(ask.id, false)}>Stay</Button>
          <Button type="button" size="sm" onClick={() => onRule(ask.id, true)}>Move</Button>
        </div>
      )}
      {danger && (
        <div role="status" className="flex items-center gap-2 rounded-lg bg-destructive/15 px-3 py-1 text-sm">
          <TriangleAlert className="h-4 w-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">{dangerText(danger.level)} for <span className="inline-block max-w-32 truncate align-bottom sm:max-w-none">{danger.who}</span>. Tell the scene.</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onPassDanger(danger.id)}>Skip</Button>
        </div>
      )}
      <div className="flex items-end gap-2">
        {phase === 'live' ? (
          <>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" variant="outline" className="shrink-0 gap-2 px-3" aria-label="End game">
                  <Square className="h-4 w-4" /> <span className="hidden sm:inline">End game</span>
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>End the game?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {canPost
                      ? 'The story and what everyone earned will be posted publicly on your channel.'
                      : 'Guests cannot post, so you will only be able to copy the story.'}
                    {' '}An ended game cannot be continued. To play on another day, save it instead.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep playing</AlertDialogCancel>
                  <AlertDialogAction onClick={onEnd}>{canPost ? 'End and post' : 'End game'}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Button type="button" variant="outline" className="shrink-0 gap-2 px-3" aria-label="Save game" onClick={onSave}>
              <Save className="h-4 w-4" /> <span className="hidden sm:inline">Save game</span>
            </Button>
          </>
        ) : (
          <>
            <Button type="button" className="shrink-0 gap-2" onClick={onStart}><Play className="h-4 w-4" /> Start game</Button>
            {open.length > 0 && (
              <Button type="button" variant="outline" className="shrink-0 gap-2 px-3" aria-label="Saved games" onClick={() => setChoosing(true)}>
                <FolderOpen className="h-4 w-4" /> <span className="hidden sm:inline">Saved games</span>
              </Button>
            )}
            {ended}
          </>
        )}
        <Textarea
          aria-label={danger ? 'Tell the danger scene' : 'Tell the story'}
          placeholder={held ? 'Answer the roll first' : danger ? 'What waits there?' : 'Tell the story…'}
          rows={1}
          maxLength={MAX_STORY_LENGTH}
          value={story}
          onChange={(e) => setStory(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); tell(); }
          }}
          className="max-h-28 min-h-10 min-w-0 resize-none placeholder:whitespace-nowrap"
        />
        <Button type="submit" size="icon" className="shrink-0" aria-label={danger ? 'Post scene' : 'Post story'} disabled={held || !story.trim()}><Send className="h-4 w-4" /></Button>
      </div>
      <SavedGamesDialog open={choosing} onOpenChange={setChoosing} saves={open} onResume={onResume} />
    </form>
  );
}
