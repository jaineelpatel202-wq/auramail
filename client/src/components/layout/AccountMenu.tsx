import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Filter, KeyRound, LogOut, Mailbox, Palette, PenLine, Settings, ShieldCheck, Users } from 'lucide-react';
import { Avatar, MenuItem, MenuLabel, MenuSeparator, Popover } from '@/components/ui';
import { useCurrentUser } from '@/lib/hooks';
import { post } from '@/lib/api';
import { clearAllRecentSearches } from '@/features/search/searchUtils';
import { disconnectRealtime } from '@/lib/realtime';
import { useSettingsModal } from '@/lib/stores';
import { qk } from '@/lib/queryKeys';

/** The "secret place": every setting lives behind the account avatar. */
export function AccountMenu() {
  const user = useCurrentUser();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const qc = useQueryClient();
  const navigate = useNavigate();
  if (!user) return null;

  const signOut = async () => {
    await post('/auth/logout').catch(() => {});
    disconnectRealtime();
    qc.clear();
    // qc.clear() empties memory; this is the one thing that outlives the tab.
    clearAllRecentSearches();
    await qc.invalidateQueries({ queryKey: qk.auth });
    navigate('/login');
  };

  return (
    <Popover
      align="end"
      width={272}
      trigger={({ toggle, ref, open }) => (
        <button ref={ref} type="button" onClick={toggle} aria-expanded={open} aria-label="Account and settings" className="rounded-full ring-offset-2 ring-offset-transparent transition hover:ring-2 hover:ring-accent-soft">
          <Avatar name={user.name} email={user.email} size={34} />
        </button>
      )}
    >
      {(close) => {
        const go = (section: Parameters<typeof openSettings>[0]) => () => {
          close();
          openSettings(section);
        };
        return (
          <div className="flex flex-col">
            <div className="flex items-center gap-3 px-2.5 py-2.5">
              <Avatar name={user.name} email={user.email} size={40} />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-fg">{user.name}</div>
                <div className="truncate text-xs text-fg-2">{user.email}</div>
              </div>
            </div>
            <MenuSeparator />
            <MenuLabel>Account</MenuLabel>
            <MenuItem icon={<Settings />} onClick={go('profile')}>Settings</MenuItem>
            <MenuItem icon={<Mailbox />} onClick={go('accounts')}>Linked email accounts</MenuItem>
            <MenuItem icon={<PenLine />} onClick={go('signatures')}>Signatures</MenuItem>
            <MenuItem icon={<Filter />} onClick={go('filters')}>Automated filters</MenuItem>
            <MenuItem icon={<Palette />} onClick={go('appearance')}>Theme & colors</MenuItem>
            <MenuItem icon={<ShieldCheck />} onClick={go('security')}>Security & encryption</MenuItem>
            {user.role === 'admin' && <MenuItem icon={<Users />} onClick={go('users')}>Users</MenuItem>}
            <MenuItem icon={<KeyRound />} onClick={go('profile')}>Change password</MenuItem>
            <MenuSeparator />
            <MenuItem icon={<LogOut />} danger onClick={signOut}>Sign out</MenuItem>
          </div>
        );
      }}
    </Popover>
  );
}
