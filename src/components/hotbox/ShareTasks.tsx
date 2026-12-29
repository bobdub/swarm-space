import { useId, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { addTask, MAX_TASKS, removeTask, type HotBoxShare } from '@/lib/hotbox/hotboxStore';
import { TASK_MAX } from '@/lib/hotbox/hotboxWire';

interface ShareTasksProps {
  share: HotBoxShare;
  /** The bot the page is shared with. */
  name: string;
}

/** What the owner wants the bot to do on the page: written here at any time while the share lasts. */
export function ShareTasks({ share, name }: ShareTasksProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const tasks = share.tasks ?? [];

  const run = async (work: () => Promise<void>, after?: () => void) => {
    setBusy(true);
    setProblem('');
    try {
      await work();
      after?.();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That could not be saved. Try again.');
    } finally { setBusy(false); }
  };

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => { event.preventDefault(); void run(() => addTask(share.id, text), () => setText('')); }}
    >
      {tasks.length > 0 && (
        <ul aria-label={`Tasks for ${name}`} className="space-y-1">
          {tasks.map((task) => (
            <li key={task.id} className="flex items-start gap-2 rounded-md bg-foreground/5 p-2">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap break-words">{task.text}</p>
                <p className="text-xs text-foreground/60">
                  {task.doneAt
                    ? <><Check className="mr-1 inline h-3 w-3" aria-hidden />{name} says it's done{task.doneNote && `: ${task.doneNote}`}</>
                    : 'Not done yet'}
                </p>
              </div>
              <Button
                type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0" disabled={busy}
                aria-label={`Remove task: ${task.text.slice(0, 40)}`}
                onClick={() => void run(() => removeTask(share.id, task.id))}
              >
                <X className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Label htmlFor={`${id}-task`}>Tasks and ideas for {name}</Label>
      <Textarea
        id={`${id}-task`}
        value={text}
        maxLength={TASK_MAX}
        rows={3}
        placeholder={'Add a photo gallery under the heading.\nIdea: a darker colour scheme for the evening.'}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !text.trim() || tasks.length >= MAX_TASKS}>Send to {name}</Button>
        <p className="min-w-0 flex-1 text-xs text-foreground/60">
          {tasks.length >= MAX_TASKS
            ? `A share holds ${MAX_TASKS} tasks. Remove one to add another.`
            : `${name} gets it at once, or when it next connects. Its changes still go to your draft.`}
        </p>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    </form>
  );
}
