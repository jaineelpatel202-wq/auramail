import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CalendarClock, Circle, CircleCheck, Flag, ListTodo, Mail, Plus, Star, Trash2 } from 'lucide-react';
import type { MailTask } from '@shared/types';
import { Button, EmptyState, IconButton, Input, Popover, Spinner } from '@/components/ui';
import { cn } from '@/lib/utils';
import { flattenPages, useMessageList } from '@/features/mail/mailApi';
import { duePresets, formatWhen, useTaskMutations, useTasks } from './organizeApi';
import { TimeMenu } from './TimeMenu';

type View = 'open' | 'important' | 'planned' | 'flagged' | 'done';

const VIEWS: { id: View; label: string; icon: typeof ListTodo }[] = [
  { id: 'open', label: 'Tasks', icon: ListTodo },
  { id: 'important', label: 'Important', icon: Star },
  { id: 'planned', label: 'Planned', icon: CalendarClock },
  { id: 'flagged', label: 'Flagged email', icon: Flag },
  { id: 'done', label: 'Completed', icon: CircleCheck },
];

/** To Do: your own tasks, tasks made from emails, and flagged email in one place, as in Outlook. */
export function TasksPage() {
  const { data: tasks, isLoading } = useTasks();
  const { create, update, remove } = useTaskMutations();
  const [view, setView] = useState<View>('open');
  const [title, setTitle] = useState('');
  const flagged = useMessageList({ view: 'unified', mailbox: 'flagged', threaded: true, limit: 100 }, view === 'flagged');
  const flaggedItems = useMemo(() => flattenPages(flagged.data), [flagged.data]);

  const shown = useMemo(() => {
    const list = tasks ?? [];
    switch (view) {
      case 'important':
        return list.filter((t) => !t.done && t.important);
      case 'planned':
        return list.filter((t) => !t.done && t.dueAt).sort((a, b) => a.dueAt! - b.dueAt!);
      case 'done':
        return list.filter((t) => t.done);
      default:
        return list.filter((t) => !t.done);
    }
  }, [tasks, view]);
  const counts = useMemo(() => {
    const list = tasks ?? [];
    return {
      open: list.filter((t) => !t.done).length,
      important: list.filter((t) => !t.done && t.important).length,
      planned: list.filter((t) => !t.done && t.dueAt).length,
      done: list.filter((t) => t.done).length,
      flagged: 0,
    } as Record<View, number>;
  }, [tasks]);

  return (
    <div className="flex min-h-0 flex-1 pane-gap">
      <aside className="glass flex w-[240px] shrink-0 flex-col gap-1 rounded-[var(--radius-xl)] p-3" aria-label="Task lists">
        <h1 className="px-2 pt-1 pb-3 text-[1.25rem] font-semibold tracking-[-0.02em] text-fg">To Do</h1>
        {VIEWS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={cn('flex h-9 items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium transition-colors', view === id ? 'bg-accent-soft text-accent-text' : 'text-fg hover:bg-fill-hover')}
          >
            <Icon className="size-4" />
            <span className="flex-1 text-left">{label}</span>
            {counts[id] > 0 && <span className="text-xs text-fg-3 tabular-nums">{counts[id]}</span>}
          </button>
        ))}
      </aside>

      <section className="glass flex min-h-0 min-w-0 flex-1 flex-col rounded-[var(--radius-xl)]">
        <div className="shrink-0 px-6 pt-5 pb-3">
          <h2 className="text-[1.3125rem] font-semibold tracking-[-0.02em] text-fg">{VIEWS.find((v) => v.id === view)?.label}</h2>
          {view !== 'flagged' && view !== 'done' && (
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!title.trim()) return;
                create.mutate({ title: title.trim(), important: view === 'important', dueAt: view === 'planned' ? duePresets()[1].at : null });
                setTitle('');
              }}
            >
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" aria-label="New task" leftIcon={<Plus className="size-4" />} className="flex-1" />
              <Button type="submit" variant="primary" disabled={!title.trim()}>
                Add
              </Button>
            </form>
          )}
        </div>
        <div className="scroll-area min-h-0 flex-1 px-4 pb-6">
          {view === 'flagged' ? (
            flagged.isLoading ? (
              <Center />
            ) : flaggedItems.length === 0 ? (
              <EmptyState icon={<Flag />} title="No flagged email" description="Flag an email to see it here." />
            ) : (
              flaggedItems.map((item) => (
                <Link
                  key={item.key}
                  to={`/mail/unified/flagged?thread=${encodeURIComponent(item.threadId)}`}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-fill-hover"
                >
                  <Flag className="size-4 shrink-0 fill-current text-warning" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-fg">{item.latest.subject || '(no subject)'}</div>
                    <div className="truncate text-xs text-fg-2">
                      {item.latest.from.name || item.latest.from.address}
                      {item.state?.dueAt ? ` · due ${formatWhen(item.state.dueAt)}` : ''}
                    </div>
                  </div>
                </Link>
              ))
            )
          ) : isLoading ? (
            <Center />
          ) : shown.length === 0 ? (
            <EmptyState icon={<ListTodo />} title={view === 'done' ? 'Nothing completed yet' : 'All done'} description={view === 'done' ? undefined : 'Add a task above, or use “Add to To Do” on an email.'} />
          ) : (
            shown.map((t) => <TaskRow key={t.id} task={t} onUpdate={(p) => update.mutate({ id: t.id, ...p })} onDelete={() => remove.mutate(t.id)} />)
          )}
        </div>
      </section>
    </div>
  );
}

function Center() {
  return (
    <div className="flex justify-center py-10">
      <Spinner />
    </div>
  );
}

function TaskRow({ task: t, onUpdate, onDelete }: { task: MailTask; onUpdate: (p: Partial<MailTask>) => void; onDelete: () => void }) {
  const overdue = !t.done && !!t.dueAt && t.dueAt < Date.now();
  return (
    <div className="group flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-fill-hover">
      <button type="button" aria-label={t.done ? 'Mark as not done' : 'Mark as done'} onClick={() => onUpdate({ done: !t.done })} className="shrink-0 text-accent-text">
        {t.done ? <CircleCheck className="size-5 fill-accent-soft" /> : <Circle className="size-5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className={cn('truncate text-sm font-medium', t.done ? 'text-fg-3 line-through' : 'text-fg')}>{t.title}</div>
        <div className="flex items-center gap-2 text-xs text-fg-2">
          {t.dueAt && <span className={cn(overdue && 'font-semibold text-danger')}>Due {formatWhen(t.dueAt)}</span>}
          {t.threadId && (
            <Link to={`/mail/unified/all?thread=${encodeURIComponent(t.threadId)}`} className="inline-flex items-center gap-1 text-accent-text hover:underline">
              <Mail className="size-3" /> Open email
            </Link>
          )}
        </div>
      </div>
      <Popover
        width={300}
        align="end"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label="Set due date" size="sm" onClick={toggle} active={open || !!t.dueAt}>
            <CalendarClock />
          </IconButton>
        )}
      >
        {(close) => (
          <TimeMenu title="Due" presets={duePresets()} close={close} onPick={(at) => onUpdate({ dueAt: at })} clearLabel="Remove due date" onClear={t.dueAt ? () => onUpdate({ dueAt: null }) : undefined} />
        )}
      </Popover>
      <IconButton label={t.important ? 'Not important' : 'Mark as important'} size="sm" active={t.important} onClick={() => onUpdate({ important: !t.important })}>
        <Star className={t.important ? 'fill-current' : undefined} />
      </IconButton>
      <IconButton label="Delete task" size="sm" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={onDelete}>
        <Trash2 />
      </IconButton>
    </div>
  );
}
