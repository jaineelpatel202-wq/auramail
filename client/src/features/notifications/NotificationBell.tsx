import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion, useAnimationControls } from 'motion/react';
import { Bell, BellOff, CheckCheck, Settings2, Trash2 } from 'lucide-react';
import type { AppNotification } from '@shared/types';
import { IconButton, Popover, SegmentedControl, Skeleton } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import { notificationUrl } from './calendar';
import { NotificationItem } from './NotificationItem';
import { useNotificationActions, useNotificationsQuery } from './useNotifications';

export function NotificationBell() {
  const { data } = useNotificationsQuery();
  const unread = data?.filter((n) => !n.isRead).length ?? 0;
  const controls = useAnimationControls();
  const prevUnread = useRef<number | null>(null);

  // Ring the bell when the unread count grows (skip the initial load).
  useEffect(() => {
    if (prevUnread.current !== null && unread > prevUnread.current && !document.documentElement.classList.contains('reduce-motion')) {
      void controls.start({ rotate: [0, -16, 13, -9, 6, -2, 0], transition: { duration: 0.7, ease: 'easeInOut' } });
    }
    prevUnread.current = unread;
  }, [unread, controls]);

  return (
    <Popover
      align="end"
      width={380}
      trigger={({ toggle, ref, open }) => (
        <IconButton ref={ref} onClick={toggle} label={unread ? `Notifications, ${unread} unread` : 'Notifications'} active={open} aria-expanded={open} aria-haspopup="dialog" className="relative">
          <motion.span animate={controls} style={{ originX: 0.5, originY: 0.1 }} className="flex">
            <Bell />
          </motion.span>
          <AnimatePresence>
            {unread > 0 && (
              <motion.span
                key="badge"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[0.625rem] font-bold leading-none text-white shadow-[0_0_0_2px_var(--glass-strong)]"
                aria-hidden
              >
                {unread > 99 ? '99+' : unread}
              </motion.span>
            )}
          </AnimatePresence>
        </IconButton>
      )}
    >
      {(close) => <NotificationPanel list={data} close={close} />}
    </Popover>
  );
}

function NotificationPanel({ list, close }: { list: AppNotification[] | undefined; close: () => void }) {
  const navigate = useNavigate();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const { data: accounts } = useAccounts();
  const { markRead, markAllRead, clearAll } = useNotificationActions();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const colors = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a.color])), [accounts]);
  const unread = list?.filter((n) => !n.isRead).length ?? 0;
  const shown = (list ?? []).filter((n) => filter === 'all' || !n.isRead);

  const open = (n: AppNotification) => {
    if (!n.isRead) markRead.mutate(n.id);
    close();
    navigate(notificationUrl(n));
  };

  return (
    <div className="flex max-h-[min(640px,calc(100vh-96px))] flex-col" role="dialog" aria-label="Notifications">
      <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[0.9375rem] font-semibold tracking-tight text-fg">Notifications</h2>
          {unread > 0 && <span className="text-xs font-medium text-fg-2">{unread} unread</span>}
        </div>
        <div className="flex items-center">
          <IconButton label="Mark all as read" size="sm" disabled={!unread || markAllRead.isPending} onClick={() => markAllRead.mutate()}>
            <CheckCheck />
          </IconButton>
          <IconButton label="Clear all notifications" size="sm" disabled={!list?.length || clearAll.isPending} onClick={() => clearAll.mutate()}>
            <Trash2 />
          </IconButton>
        </div>
      </div>
      <div className="px-2.5 pb-2">
        <SegmentedControl
          size="sm"
          value={filter}
          onChange={setFilter}
          className="w-full [&>button]:flex-1"
          options={[
            { value: 'all', label: 'All' },
            { value: 'unread', label: unread ? `Unread (${unread})` : 'Unread' },
          ]}
        />
      </div>
      <div className="scroll-area min-h-0 flex-1 pb-1">
        {!list ? (
          <div className="flex flex-col gap-2 p-2">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-9 rounded-xl" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-fill text-fg-2">
              <BellOff className="size-6" />
            </span>
            <p className="text-sm font-semibold text-fg">{filter === 'unread' ? 'You’re all caught up' : 'No notifications yet'}</p>
            <p className="text-[0.8125rem] text-fg-2">New mail and reminders will show up here.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5">
            <AnimatePresence initial={false}>
              {shown.map((n) => (
                <motion.li key={n.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 36 }}>
                  <NotificationItem n={n} accountColor={n.accountId ? colors.get(n.accountId) : undefined} onOpen={open} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>
      <div className="flex items-center justify-between px-2.5 pb-1 pt-2.5 hairline-t">
        <button
          type="button"
          onClick={() => {
            close();
            openSettings('notifications');
          }}
          className="inline-flex items-center gap-1.5 rounded-md text-[0.8125rem] font-medium text-accent-text hover:underline underline-offset-2"
        >
          <Settings2 className="size-4" />
          Notification settings
        </button>
        {list && list.length > 0 && <span className="text-xs text-fg-3">Latest {list.length}</span>}
      </div>
    </div>
  );
}
