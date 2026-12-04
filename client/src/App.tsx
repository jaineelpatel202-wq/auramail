import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { queryClient } from '@/lib/queryClient';
import { setUnauthorizedHandler } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useAuth } from '@/lib/hooks';
import { ConfirmProvider, Spinner } from '@/components/ui';
import { AppShell } from '@/components/layout/AppShell';
import { LoginPage, SetupPage } from '@/features/auth/AuthPages';
import { MailPage } from '@/features/mail/MailPage';

// Mail is the landing screen and ships in the main bundle; the other pages (charts, chat, …) load on first visit.
const SearchPage = lazy(() => import('@/features/search/SearchPage').then((m) => ({ default: m.SearchPage })));
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ContactsPage = lazy(() => import('@/features/contacts/ContactsPage').then((m) => ({ default: m.ContactsPage })));
const AskPage = lazy(() => import('@/features/ask/AskPage').then((m) => ({ default: m.AskPage })));
const StatusPage = lazy(() => import('@/features/status/StatusPage').then((m) => ({ default: m.StatusPage })));
const TasksPage = lazy(() => import('@/features/organize/TasksPage').then((m) => ({ default: m.TasksPage })));
const CalendarPage = lazy(() => import('@/features/calendar/CalendarPage').then((m) => ({ default: m.CalendarPage })));

function Page({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Spinner size={24} />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function AuthGate() {
  const { data, isLoading } = useAuth();
  const location = useLocation();
  const qc = useQueryClient();

  useEffect(() => {
    setUnauthorizedHandler(() => qc.invalidateQueries({ queryKey: qk.auth }));
  }, [qc]);

  if (isLoading || !data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner size={28} />
      </div>
    );
  }

  if (data.setupRequired) {
    return (
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="*" element={<Navigate to="/setup" replace />} />
      </Routes>
    );
  }

  if (!data.user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace state={{ from: location.pathname }} />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/mail/*" element={<MailPage />} />
        <Route path="/search" element={<Page><SearchPage /></Page>} />
        <Route path="/dashboard" element={<Page><DashboardPage /></Page>} />
        <Route path="/contacts" element={<Page><ContactsPage /></Page>} />
        <Route path="/ask" element={<Page><AskPage /></Page>} />
        <Route path="/calendar" element={<Page><CalendarPage /></Page>} />
        <Route path="/tasks" element={<Page><TasksPage /></Page>} />
        <Route path="/status" element={<Page><StatusPage /></Page>} />
      </Route>
      <Route path="*" element={<Navigate to="/mail" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ConfirmProvider>
          <AuthGate />
        </ConfirmProvider>
      </BrowserRouter>
      <Toaster
        position="bottom-center"
        gap={10}
        toastOptions={{
          classNames: {
            toast: 'glass-strong !rounded-2xl !border-0 !text-fg !font-sans !shadow-xl',
            title: '!text-fg !font-semibold',
            description: '!text-fg-2',
            actionButton: '!bg-accent !text-on-accent !rounded-lg !font-semibold',
            cancelButton: '!bg-fill-active !text-fg !rounded-lg',
          },
        }}
      />
    </QueryClientProvider>
  );
}
