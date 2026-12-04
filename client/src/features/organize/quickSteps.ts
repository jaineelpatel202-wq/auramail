import { useCallback } from 'react';
import { toast } from 'sonner';
import type { QuickStep, QuickStepAction, ThreadDetail } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { post, errorMessage } from '@/lib/api';
import { useFolders } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useComposer } from '@/lib/stores';
import { replyTarget, targetFromItem, useMailCommands, type ListItem } from '@/features/mail/mailApi';
import { useRefreshMail, useThreadState } from './organizeApi';

export const QUICK_ACTION_LABEL: Record<QuickStepAction['type'], string> = {
  read: 'Mark as read',
  unread: 'Mark as unread',
  flag: 'Flag',
  unflag: 'Remove flag',
  archive: 'Archive',
  trash: 'Delete',
  pin: 'Pin to top',
  spam: 'Move to Junk',
  move: 'Move to folder',
  categorize: 'Categorise',
  label: 'Add label',
  snooze: 'Snooze',
  reply: 'Reply',
  replyAll: 'Reply all',
  forward: 'Forward to',
};

/** Run a quick step's actions in order on the chosen conversations, as Outlook does. */
export function useRunQuickStep() {
  const commands = useMailCommands();
  const { data: folders } = useFolders();
  const threadState = useThreadState();
  const refresh = useRefreshMail();
  const qc = useQueryClient();
  const openComposer = useComposer((s) => s.openComposer);

  return useCallback(
    async (step: QuickStep, items: ListItem[]) => {
      if (!items.length) return;
      const targets = items.map(targetFromItem);
      try {
        for (const a of step.actions) {
          switch (a.type) {
            case 'read':
            case 'unread':
              await commands.markRead(targets, a.type === 'read', { silent: true });
              break;
            case 'flag':
            case 'unflag':
              await commands.setFlag(targets, a.type === 'flag');
              break;
            case 'pin':
              await threadState({ threadIds: items.map((i) => i.threadId), pinned: true });
              break;
            case 'snooze':
              await threadState({ threadIds: items.map((i) => i.threadId), snoozedUntil: Date.now() + a.hours * 3600_000 });
              break;
            case 'categorize':
              await post('/messages/actions', { action: 'categorize', threadIds: items.map((i) => i.threadId), category: a.category });
              break;
            case 'label':
              await commands.setLabel(targets, a.labelId, true);
              break;
            case 'archive':
            case 'trash':
            case 'spam':
              await commands.remove(targets, a.type);
              break;
            case 'move': {
              const folder = folders?.find((f) => f.id === a.folderId);
              const same = items.filter((i) => i.latest.accountId === folder?.accountId);
              if (folder && same.length) await commands.moveTo(same.map(targetFromItem), folder);
              break;
            }
            case 'reply':
            case 'replyAll':
            case 'forward': {
              const item = items[0];
              const thread = qc.getQueryData<ThreadDetail>(qk.thread(item.threadId));
              const msg = replyTarget(thread) ?? item.latest;
              openComposer({
                mode: a.type,
                relatedMessageId: msg.id,
                accountId: msg.accountId,
                ...(a.type === 'forward' ? { to: [{ name: '', address: a.to }] } : {}),
              });
              break;
            }
          }
        }
        toast.success(`${step.name} done`);
      } catch (err) {
        toast.error(`${step.name} didn't finish`, { description: errorMessage(err) });
      } finally {
        refresh();
      }
    },
    [commands, folders, threadState, refresh, qc, openComposer],
  );
}
