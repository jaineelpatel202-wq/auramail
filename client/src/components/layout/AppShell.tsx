import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Backdrop } from './Backdrop';
import { NavRail } from './NavRail';
import { TopBar } from './TopBar';
import { WhatsNewDialog } from './WhatsNewDialog';
import { ComposerHost } from '@/features/compose/ComposerHost';
import { AdminSettingsModal } from '@/features/settings/AdminSettingsModal';
import { NotificationsBridge } from '@/features/notifications/NotificationsBridge';
import { connectRealtime } from '@/lib/realtime';
import { useCurrentUser, useSettings, useUpdateSettings } from '@/lib/hooks';
import { setSearchHistoryUser } from '@/features/search/searchUtils';
import { applyAppearance } from '@/lib/theme';

export function AppShell() {
  const location = useLocation();
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const me = useCurrentUser();

  // Recent searches are kept per user: a shared browser profile must not show one person the last six things
  // another went looking for.
  useEffect(() => {
    setSearchHistoryUser(me?.id ?? null);
  }, [me?.id]);

  useEffect(() => {
    connectRealtime();
  }, []);

  /*
   * Tell the server which time zone to read the times in your mail as.
   *
   * A time written in an email — "Friday at 11:00" — is a wall-clock time in your day, not an instant. The
   * server has to turn it into one to put it in your calendar, and without this it uses its own zone: on a host
   * keeping UTC, an 11:00 appointment appeared at 12:00 for a reader in British Summer Time. New-mail
   * notifications do that work when no browser is open, so it is stored rather than sent with each request.
   */
  useEffect(() => {
    if (!settings) return;
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (browser && settings.timeZone !== browser) updateSettings.mutate({ timeZone: browser });
    // Only when the stored zone differs: travelling with the laptop should update it, a re-render should not.
  }, [settings?.timeZone]);

  useEffect(() => {
    if (settings) applyAppearance(settings.appearance);
  }, [settings]);

  const section = location.pathname.split('/')[1] || 'mail';

  return (
    <div className="relative h-full w-full">
      <Backdrop />
      <div className="relative z-[1] flex h-full w-full pane-gap p-3">
        <NavRail />
        <main className="flex min-w-0 flex-1 flex-col pane-gap">
          <TopBar />
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={section}
              className="flex min-h-0 flex-1 flex-col"
              initial={{ opacity: 0, y: 10, scale: 0.995 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <ComposerHost />
      <AdminSettingsModal />
      <NotificationsBridge />
      <WhatsNewDialog />
    </div>
  );
}
