import { GlobalSearchBar } from '@/features/search/GlobalSearchBar';
import { NotificationBell } from '@/features/notifications/NotificationBell';
import { AccountMenu } from './AccountMenu';
import { ThemeToggle } from './ThemeToggle';

export function TopBar() {
  return (
    <header className="glass relative z-20 flex h-[60px] shrink-0 items-center gap-3 rounded-[var(--radius-xl)] px-4">
      <div className="flex min-w-0 flex-1 justify-center">
        <GlobalSearchBar />
      </div>
      <div className="flex items-center gap-1">
        <NotificationBell />
        <ThemeToggle />
        <div className="ml-1.5">
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
