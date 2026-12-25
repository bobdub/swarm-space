import { useState } from 'react';
import { Flame, Play, Send, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MAX_STORY_LENGTH, type Phase } from '@/lib/roleplay/roleplayTable';

/** Under the board: the Dragon-Master's controls, or the empty seat for anyone to take. */
export function DragonMasterBar({ isDm, seatFree, phase, onClaim, onStart, onEnd, onNarrate }: {
  isDm: boolean;
  seatFree: boolean;
  phase: Phase;
  onClaim: () => void;
  onStart: () => void;
  onEnd: () => void;
  onNarrate: (text: string) => void;
}) {
  const [story, setStory] = useState('');
  if (!isDm) {
    return seatFree ? (
      <div className="flex flex-wrap items-center justify-center gap-3 px-2 py-1.5 text-sm">
        <span className="text-foreground/80">Nobody is Dragon-Master.</span>
        <Button size="sm" className="gap-2" onClick={onClaim}><Flame className="h-4 w-4" /> Become Dragon-Master</Button>
      </div>
    ) : null;
  }
  const tell = () => { if (story.trim()) { onNarrate(story); setStory(''); } };
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); tell(); }}>
      {phase === 'live'
        ? <Button type="button" variant="outline" className="shrink-0 gap-2" onClick={onEnd}><Square className="h-4 w-4" /> End game</Button>
        : <Button type="button" className="shrink-0 gap-2" onClick={onStart}><Play className="h-4 w-4" /> Start game</Button>}
      <Textarea
        aria-label="Tell the story"
        placeholder="Tell the story…"
        rows={1}
        maxLength={MAX_STORY_LENGTH}
        value={story}
        onChange={(e) => setStory(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); tell(); }
        }}
        className="max-h-28 min-h-10 resize-none"
      />
      <Button type="submit" size="icon" className="shrink-0" aria-label="Post story" disabled={!story.trim()}><Send className="h-4 w-4" /></Button>
    </form>
  );
}
