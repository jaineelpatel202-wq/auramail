import { lazy, Suspense, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Modal, Skeleton } from '@/components/ui';
import { qk } from '@/lib/queryKeys';
import { useSettingsModal } from '@/lib/stores';

const loadWindow = () => import('./SettingsWindow');
const SettingsWindow = lazy(loadWindow);

const PROVIDER_NAMES: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', dropbox: 'Dropbox' };

/**
 * All settings live here, behind the account avatar (AccountMenu → openSettings(section, params)).
 * Deep-link params understood by sections:
 *   accounts   { accountId } focus an account · { add: '1' } open the add-account wizard
 *   signatures { signatureId } edit · { new: '1', accountId? } create
 *   filters    { filterId } edit · { new: '1', accountId?, sender?, domain?, subject? } create prefilled
 */
export function AdminSettingsModal() {
  const open = useSettingsModal((s) => s.open);
  const closeSettings = useSettingsModal((s) => s.closeSettings);
  useIntegrationReturn();

  // Warm the (lazy) settings bundle shortly after the app loads so the first open is instant.
  useEffect(() => {
    const t = setTimeout(() => void loadWindow(), 2500);
    return () => clearTimeout(t);
  }, []);

  return (
    <Modal open={open} onClose={closeSettings} size="full" bare dismissible={false}>
      <Suspense fallback={<WindowSkeleton />}>
        <SettingsWindow />
      </Suspense>
    </Modal>
  );
}

/** OAuth callbacks land on /mail?integration=google&status=connected|error&message=… — confirm it and reopen Calendar & cloud. */
function useIntegrationReturn() {
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const provider = searchParams.get('integration');
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!provider || handled.current === searchParams.toString()) return;
    handled.current = searchParams.toString();
    const failed = searchParams.get('status') === 'error';
    const message = searchParams.get('message');
    const name = PROVIDER_NAMES[provider] ?? provider;
    if (failed) toast.error(`Couldn’t connect ${name}`, { description: message ?? undefined });
    else toast.success(`${name} connected`, { description: 'Calendar events and cloud files are now available.' });
    qc.invalidateQueries({ queryKey: qk.integrations });
    openSettings('integrations');
    // A route redirect (e.g. /mail → /mail/unified/inbox) may already have dropped the query.
    if (new URLSearchParams(window.location.search).has('integration')) {
      const next = new URLSearchParams(window.location.search);
      for (const key of ['integration', 'status', 'message']) next.delete(key);
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);
}

function WindowSkeleton() {
  return (
    <div className="flex h-full w-full">
      <div className="hidden w-[264px] shrink-0 flex-col gap-3 border-r border-separator bg-fill p-4 md:flex">
        <Skeleton className="h-8 w-full rounded-[9px]" />
        <Skeleton className="mt-2 h-14 w-full rounded-xl" />
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="flex items-center gap-2.5">
            <Skeleton className="size-6 rounded-md" />
            <Skeleton className="h-3.5 flex-1" />
          </div>
        ))}
      </div>
      <div className="flex flex-1 flex-col gap-5 px-10 pt-14">
        <div className="flex items-center gap-4">
          <Skeleton className="size-11 rounded-xl" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-3.5 w-80" />
          </div>
        </div>
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </div>
  );
}
