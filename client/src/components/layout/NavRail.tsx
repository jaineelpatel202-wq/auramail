import { Link, NavLink } from 'react-router';
import { motion } from 'motion/react';
import { useState } from 'react';
import { Activity, BookUser, CalendarDays, CalendarPlus, LayoutDashboard, ListTodo, Mail, PenSquare, Sparkles } from 'lucide-react';
import { useComposer } from '@/lib/stores';
import { useRealtimeConnected } from '@/lib/realtime';
import { cn } from '@/lib/utils';
import { MeetingDialog } from '@/features/meetings/MeetingDialog';
import { BrandMark } from '@/components/brand';

const NAV = [
  { to: '/mail', label: 'Mail', icon: Mail },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/tasks', label: 'To Do', icon: ListTodo },
  { to: '/contacts', label: 'Contacts', icon: BookUser },
  { to: '/ask', label: 'Ask AI', icon: Sparkles },
  { to: '/status', label: 'Status', icon: Activity },
];

export function NavRail() {
  const openComposer = useComposer((s) => s.openComposer);
  const live = useRealtimeConnected();
  const [meetingOpen, setMeetingOpen] = useState(false);
  return (
    <nav className="glass relative z-10 flex w-[76px] shrink-0 flex-col items-center gap-2 rounded-[var(--radius-xl)] py-4" aria-label="Primary">
      {/* The mark doubles as the way home, the way a site's logo does. */}
      <Link to="/dashboard" className="mb-2 rounded-2xl transition-transform hover:scale-105 active:scale-95" title="Dashboard" aria-label="Go to the dashboard">
        <BrandMark size={40} track="self" className="drop-shadow-[0_6px_14px_var(--brand-glow)]" />
      </Link>
      <button
        type="button"
        onClick={() => openComposer({ mode: 'new' })}
        className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-accent text-on-accent shadow-[0_8px_20px_-6px_var(--accent)] transition-transform hover:scale-105 active:scale-95"
        title="New email"
        aria-label="New email"
      >
        <PenSquare className="size-5" />
      </button>
      <button
        type="button"
        onClick={() => setMeetingOpen(true)}
        className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-fill-active text-fg transition-[transform,background] hover:scale-105 hover:bg-fill-hover active:scale-95"
        title="New meeting"
        aria-label="New meeting"
      >
        <CalendarPlus className="size-5" />
      </button>
      <MeetingDialog open={meetingOpen} onClose={() => setMeetingOpen(false)} />
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} className="group relative flex w-full flex-col items-center gap-1 px-2" title={label}>
          {({ isActive }) => (
            <>
              {isActive && (
                <motion.span
                  layoutId="nav-active"
                  className="absolute inset-x-2.5 top-0 h-10 rounded-xl bg-accent-soft"
                  transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                />
              )}
              <span className={cn('relative flex h-10 w-full items-center justify-center rounded-xl transition-colors', isActive ? 'text-accent-text' : 'text-fg-2 group-hover:bg-fill-hover group-hover:text-fg')}>
                <Icon className="size-[21px]" strokeWidth={isActive ? 2.2 : 1.9} />
              </span>
              <span className={cn('relative text-[0.6875rem] font-medium leading-none', isActive ? 'text-accent-text' : 'text-fg-2')}>{label}</span>
            </>
          )}
        </NavLink>
      ))}
      <div className="mt-auto flex flex-col items-center gap-1" title={live ? 'Live updates connected' : 'Reconnecting…'}>
        <span className={cn('size-2.5 rounded-full', live ? 'bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,0.18)]' : 'bg-amber-500 animate-pulse')} />
        <span className="text-[0.625rem] font-medium text-fg-3">{live ? 'Live' : 'Offline'}</span>
      </div>
    </nav>
  );
}
