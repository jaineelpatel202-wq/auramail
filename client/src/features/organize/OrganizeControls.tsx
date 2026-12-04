import { useState } from 'react';
import {
  AlarmClock,
  Ban,
  CalendarClock,
  Download,
  EyeOff,
  Fish,
  Inbox,
  ListTodo,
  MoreHorizontal,
  Pin,
  Printer,
  Settings2,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { IconButton, MenuItem, MenuLabel, MenuSeparator, Popover, useConfirm } from '@/components/ui';
import { post, errorMessage } from '@/lib/api';
import { useSettings } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import { targetFromItem, useMailCommands, type ListItem } from '@/features/mail/mailApi';
import { duePresets, formatWhen, snoozePresets, useOrganizeActions, useRefreshMail, useTaskMutations, useThreadState } from './organizeApi';
import { TimeMenu } from './TimeMenu';
import { SweepDialog } from './SweepDialog';
import { printThread, downloadEml } from './printMail';
import { useRunQuickStep } from './quickSteps';
import type { MessageSummary } from '@shared/types';

const FOCUSED = new Set(['primary', 'work', 'personal', 'finance', 'travel']);

/**
 * The Outlook actions AuraMail lacked, beside the existing ones in the command bar: Pin, Snooze, Flag with a
 * due date, Quick steps, and a ⋯ menu with Sweep, Block, Ignore, Report phishing, Focused/Other, To Do, Print and
 * Download.
 */
export function OrganizeControls({ targets }: { targets: ListItem[] }) {
  const none = targets.length === 0;
  const one = targets.length === 1 ? targets[0] : null;
  const threadIds = targets.map((t) => t.threadId);
  const pinned = targets.length > 0 && targets.every((t) => t.state?.pinned);
  const snoozed = targets.some((t) => t.state?.snoozedUntil);
  const due = one?.state?.dueAt ?? null;
  const n = targets.length > 1 ? ` (${targets.length})` : '';

  const threadState = useThreadState();
  const commands = useMailCommands();
  const actions = useOrganizeActions();
  const tasks = useTaskMutations();
  const runQuickStep = useRunQuickStep();
  const refresh = useRefreshMail();
  const confirm = useConfirm();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const { data: settings } = useSettings();
  const [sweeping, setSweeping] = useState<MessageSummary | null>(null);
  const quickSteps = settings?.quickSteps ?? [];

  const setDue = async (at: number | null) => {
    if (at !== null) await commands.setFlag(targets.map(targetFromItem), true);
    // Remind at 9:00 on the due day, or an hour before when that has passed.
    const reminder = at === null ? null : Math.max(Date.now() + 60_000, new Date(new Date(at).setHours(9, 0, 0, 0)).getTime());
    await threadState({ threadIds, dueAt: at, reminderAt: reminder }, at ? `Flagged · due ${formatWhen(at)}` : 'Due date cleared');
  };

  return (
    <>
      <IconButton
        label={pinned ? `Unpin${n}` : `Pin to top${n}`}
        size="sm"
        disabled={none}
        active={pinned}
        onClick={() => void threadState({ threadIds, pinned: !pinned }, pinned ? 'Unpinned' : 'Pinned to the top')}
      >
        <Pin className={pinned ? 'fill-current' : undefined} />
      </IconButton>
      <Popover
        width={300}
        align="start"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label={`Snooze${n}`} size="sm" onClick={toggle} active={open || snoozed} disabled={none}>
            <AlarmClock />
          </IconButton>
        )}
      >
        {(close) => (
          <TimeMenu
            title="Snooze until"
            presets={snoozePresets()}
            close={close}
            onPick={(at) => void threadState({ threadIds, snoozedUntil: at }, `Snoozed until ${formatWhen(at)}`)}
            clearLabel="Unsnooze"
            onClear={snoozed ? () => void threadState({ threadIds, snoozedUntil: null }, 'Back in the inbox') : undefined}
          />
        )}
      </Popover>
      <Popover
        width={300}
        align="start"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label={due ? `Flag due ${formatWhen(due)}` : `Flag with a due date${n}`} size="sm" onClick={toggle} active={open || !!due} disabled={none}>
            <CalendarClock />
          </IconButton>
        )}
      >
        {(close) => (
          <TimeMenu
            title="Flag · due"
            presets={duePresets()}
            close={close}
            onPick={(at) => void setDue(at)}
            clearLabel="Clear due date"
            onClear={due ? () => void setDue(null) : undefined}
          />
        )}
      </Popover>
      <Popover
        width={260}
        align="start"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label="Quick steps" size="sm" onClick={toggle} active={open} disabled={none}>
            <Zap />
          </IconButton>
        )}
      >
        {(close) => (
          <div className="p-1">
            <MenuLabel>Quick steps</MenuLabel>
            {quickSteps.length === 0 && <p className="px-2.5 py-1.5 text-xs text-fg-3">Make one-click actions, like “Move to Clients and mark read”.</p>}
            {quickSteps.map((step) => (
              <MenuItem
                key={step.id}
                icon={<Zap />}
                onClick={() => {
                  close();
                  void runQuickStep(step, targets);
                }}
              >
                {step.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem
              icon={<Settings2 />}
              onClick={() => {
                close();
                openSettings('quicksteps');
              }}
            >
              Manage quick steps
            </MenuItem>
          </div>
        )}
      </Popover>
      <Popover
        width={270}
        align="start"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label="More actions" size="sm" onClick={toggle} active={open} disabled={none}>
            <MoreHorizontal />
          </IconButton>
        )}
      >
        {(close) => {
          const run = (fn: () => void) => () => {
            close();
            fn();
          };
          const latest = one?.latest;
          const focused = targets.every((t) => FOCUSED.has(t.latest.category));
          return (
            <div className="p-1">
              <MenuItem icon={<Wand2 />} disabled={!latest} onClick={run(() => latest && setSweeping(latest))}>
                Sweep…
              </MenuItem>
              <MenuItem
                icon={<Ban />}
                disabled={!latest || latest.isOutgoing}
                onClick={run(async () => {
                  if (!latest) return;
                  if (await confirm({ title: `Block ${latest.from.address}?`, description: 'Their email, past and future, goes to Junk. You can unblock them in Settings → Blocked senders.', confirmLabel: 'Block', danger: true }))
                    void actions.block({ messageId: latest.id });
                })}
              >
                Block sender
              </MenuItem>
              <MenuItem
                icon={<Ban />}
                disabled={!latest || latest.isOutgoing}
                onClick={run(async () => {
                  if (!latest) return;
                  const domain = latest.from.address.split('@')[1];
                  if (await confirm({ title: `Block everyone at ${domain}?`, description: 'All email from this domain goes to Junk.', confirmLabel: 'Block domain', danger: true }))
                    void actions.block({ messageId: latest.id, domain: true });
                })}
              >
                Block sender’s domain
              </MenuItem>
              <MenuItem icon={<EyeOff />} disabled={!one} onClick={run(() => one && void actions.ignore(one.threadId))}>
                Ignore conversation
              </MenuItem>
              <MenuItem
                icon={<Fish />}
                onClick={run(async () => {
                  const to = settings?.phishingReportAddress;
                  if (
                    await confirm({
                      title: 'Report as phishing?',
                      description: to
                        ? `The email is forwarded to ${to}, moved to Junk, and the sender is blocked.`
                        : 'The email is moved to Junk and the sender is blocked.',
                      confirmLabel: 'Report',
                      danger: true,
                    })
                  )
                    void actions.reportPhishing(targets.map((t) => t.latest.id));
                })}
              >
                Report phishing
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                icon={<Inbox />}
                onClick={run(async () => {
                  try {
                    await post('/messages/actions', { action: 'categorize', threadIds, category: focused ? 'updates' : 'primary' });
                    toast.success(focused ? 'Moved to Other' : 'Moved to Focused');
                  } catch (err) {
                    toast.error("Couldn't move it", { description: errorMessage(err) });
                  }
                  refresh();
                })}
              >
                {focused ? 'Move to Other' : 'Move to Focused'}
              </MenuItem>
              <MenuItem
                icon={<ListTodo />}
                onClick={run(() => {
                  for (const t of targets) tasks.create.mutate({ title: t.latest.subject || '(no subject)', messageId: t.latest.id });
                  toast.success(targets.length > 1 ? `Added ${targets.length} tasks to To Do` : 'Added to To Do');
                })}
              >
                Add to To Do
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Printer />} disabled={!one} onClick={run(() => one && void printThread(one.threadId, one.threaded ? null : one.messageId))}>
                Print
              </MenuItem>
              <MenuItem icon={<Download />} disabled={!latest} onClick={run(() => latest && downloadEml(latest.id))}>
                Download (.eml)
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Sparkles />} onClick={run(() => openSettings('autoreply'))}>
                Automatic replies…
              </MenuItem>
            </div>
          );
        }}
      </Popover>
      <SweepDialog message={sweeping} onClose={() => setSweeping(null)} />
    </>
  );
}
