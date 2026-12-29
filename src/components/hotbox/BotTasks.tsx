import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { BotTask } from '@/lib/hotbox/hotboxWire';

interface BotTasksProps {
  tasks: BotTask[];
  online: boolean;
  /** Tell the owner a task is done. Resolves with what went wrong, if anything. */
  onDone: (task: string) => Promise<{ ok: true } | { ok: false; message: string }>;
}

/** What the page's owner wants done, as the bot sees it. */
export function BotTasks({ tasks, online, onDone }: BotTasksProps) {
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  if (!tasks.length) return <p className="text-sm text-foreground/60">The owner has written no tasks yet. New ones appear here.</p>;

  const done = async (task: string) => {
    setBusy(task);
    setProblem('');
    const told = await onDone(task);
    setBusy('');
    if (!told.ok) setProblem(told.message);
  };
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">What the owner wants done</h3>
      <ol className="space-y-1 text-sm">
        {tasks.map((task) => (
          <li key={task.id} data-task={task.id} className="flex items-start gap-2 rounded-md bg-foreground/5 p-2">
            <p className={task.done ? 'min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground/60 line-through' : 'min-w-0 flex-1 whitespace-pre-wrap break-words'}>{task.text}</p>
            {task.done
              ? <span className="shrink-0 text-xs text-foreground/60">Done</span>
              : <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={!online || !!busy} onClick={() => void done(task.id)}>Mark done</Button>}
          </li>
        ))}
      </ol>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    </div>
  );
}
