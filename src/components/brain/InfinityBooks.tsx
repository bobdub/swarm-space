import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { getSharedNeuralEngine } from '@/lib/p2p/sharedNeuralEngine';
import { APPROVED_SOURCES } from '@/lib/brain/sources/approvedSources';
import { isBookOn, setBookOn } from '@/lib/brain/sources/teachSources';

/** The approved books, each with its author and link, and a switch to forget it on this device. */
export function InfinityBooks() {
  const [on, setOn] = useState(() => new Set(APPROVED_SOURCES.map(({ id }) => id).filter(isBookOn)));
  if (!APPROVED_SOURCES.length) return null;
  const change = (id: string, value: boolean) => {
    setOn((before) => {
      const next = new Set(before);
      if (value) next.add(id); else next.delete(id);
      return next;
    });
    void setBookOn(getSharedNeuralEngine().getDualLearning().languageLearner.semantic, id, value);
  };
  return <div className="space-y-2">
    <p>From these books, used with their authors' permission, Infinity learns only which words belong together. It keeps none of their sentences. Switch one off and what it taught is forgotten on this device.</p>
    <ul className="space-y-2">
      {APPROVED_SOURCES.map(({ id, title, author, url }) => <li key={id} className="flex items-center gap-3">
        <Switch aria-label={`Learn from ${title}`} checked={on.has(id)} onCheckedChange={(value) => change(id, value)} />
        <span><a href={url} target="_blank" rel="noopener noreferrer" className="text-foreground underline">{title}</a> by {author}</span>
      </li>)}
    </ul>
  </div>;
}
