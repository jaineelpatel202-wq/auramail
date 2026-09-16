import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { Check, LoaderCircle, RotateCcw, TriangleAlert, X } from 'lucide-react';
import type { CancelSendResponse, OutboxItem, SendRequest, SendResponse } from '@shared/types';
import { errorMessage, get, post } from '@/lib/api';
import { useComposer } from '@/lib/stores';
import { cn, displayName } from '@/lib/utils';
import { composeNavigate, useComposeLocal } from './composeStore';

function recipientsLabel(req: SendRequest): string {
  const all = [...req.to, ...req.cc, ...req.bcc];
  if (!all.length) return '';
  const first = displayName(all[0]);
  return all.length > 1 ? `${first} +${all.length - 1}` : first;
}

function CountdownRing({ fraction, seconds }: { fraction: number; seconds: number }) {
  const r = 13;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative flex size-8 shrink-0 items-center justify-center">
      <svg viewBox="0 0 32 32" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="16" cy="16" r={r} fill="none" stroke="var(--fill-active)" strokeWidth="2.5" />
        <circle
          cx="16"
          cy="16"
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(1, fraction)))}
          style={{ transition: 'stroke-dashoffset 250ms linear' }}
        />
      </svg>
      <span className="text-xs font-semibold tabular-nums text-fg">{seconds}</span>
    </span>
  );
}

type Phase = 'countdown' | 'sending' | 'sent' | 'failed' | 'cancelled';

function SendToast({ toastId, outboxId }: { toastId: string | number; outboxId: string }) {
  const send = useComposeLocal((s) => s.sends[outboxId]);
  const status = useComposeLocal((s) => s.statuses[outboxId]);
  const updateStatus = useComposeLocal((s) => s.updateStatus);
  const trackSend = useComposeLocal((s) => s.trackSend);
  const [now, setNow] = useState(() => Date.now());
  const [undoing, setUndoing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const pollCount = useRef(0);

  const undoMs = (send?.response.undoSeconds ?? 0) * 1000;
  const localSendAt = (send?.receivedAt ?? Date.now()) + undoMs;
  const remaining = Math.max(0, localSendAt - now);

  let phase: Phase = 'countdown';
  if (status?.status === 'sent') phase = 'sent';
  else if (status?.status === 'failed') phase = 'failed';
  else if (status?.status === 'cancelled') phase = 'cancelled';
  else if (status?.status === 'sending' || remaining <= 0 || undoMs === 0) phase = 'sending';

  useEffect(() => {
    if (phase !== 'countdown' && phase !== 'sending') return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [phase]);

  // Fallback if the realtime stream is down: poll the outbox a little after the send time.
  useEffect(() => {
    if (phase !== 'sending' || now < localSendAt + 6000) return;
    if (pollCount.current > 12) return;
    const t = window.setTimeout(async () => {
      pollCount.current++;
      try {
        const items = await get<OutboxItem[]>('/send/outbox');
        const item = items.find((i) => i.id === outboxId);
        if (item && item.status !== status?.status) updateStatus(item);
      } catch {
        /* ignore */
      }
    }, 4000);
    return () => clearTimeout(t);
  }, [phase, now, localSendAt, outboxId, status?.status, updateStatus]);

  useEffect(() => {
    if (phase === 'sent') {
      const t = window.setTimeout(() => toast.dismiss(toastId), 6000);
      return () => clearTimeout(t);
    }
    if (phase === 'cancelled') {
      const t = window.setTimeout(() => toast.dismiss(toastId), 2500);
      return () => clearTimeout(t);
    }
  }, [phase, toastId]);

  if (!send) return null;
  const req = send.request;
  const secondsLeft = Math.ceil(remaining / 1000);

  const undo = async () => {
    setUndoing(true);
    try {
      const res = await post<CancelSendResponse>(`/send/${encodeURIComponent(outboxId)}/cancel`);
      if (res.ok) {
        updateStatus({ id: outboxId, accountId: req.accountId, status: 'cancelled', sendAt: send.response.sendAt, subject: req.subject, to: req.to, createdAt: Date.now() });
        toast.dismiss(toastId);
        const restore = res.request ?? req;
        useComposer.getState().openComposer({ mode: restore.mode, relatedMessageId: restore.relatedMessageId ?? undefined, restore });
      } else {
        toast.error('Too late to undo', { description: res.reason ?? 'The message is already on its way.' });
      }
    } catch (err) {
      toast.error('Could not cancel', { description: errorMessage(err) });
    } finally {
      setUndoing(false);
    }
  };

  /** Re-queue the failed item on the server (POST /send/:id/retry). */
  const retry = async () => {
    setRetrying(true);
    try {
      const res = await post<Partial<SendResponse> & Partial<OutboxItem>>(`/send/${encodeURIComponent(outboxId)}/retry`);
      pollCount.current = 0;
      const undoSeconds = typeof res?.undoSeconds === 'number' ? res.undoSeconds : 0;
      trackSend({ ...send, response: { ...send.response, undoSeconds, sendAt: res?.sendAt ?? Date.now() }, receivedAt: Date.now() });
      updateStatus({
        id: outboxId,
        accountId: req.accountId,
        status: 'queued',
        sendAt: res?.sendAt ?? Date.now(),
        subject: req.subject,
        to: req.to,
        createdAt: status?.createdAt ?? Date.now(),
      });
      setNow(Date.now());
    } catch (err) {
      toast.error('Retry failed', { description: errorMessage(err) });
    } finally {
      setRetrying(false);
    }
  };

  /** Reopen the failed message in a composer to fix it (e.g. a bad address). */
  const edit = () => {
    toast.dismiss(toastId);
    useComposer.getState().openComposer({ mode: req.mode, relatedMessageId: req.relatedMessageId ?? undefined, restore: req });
  };

  const who = recipientsLabel(req);
  const subject = req.subject.trim() || '(no subject)';

  return (
    <div className="flex w-[356px] max-w-[calc(100vw-32px)] items-center gap-3 px-3.5 py-3 font-normal" role="status" aria-live="polite">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={phase}
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.7 }}
          transition={{ type: 'spring', stiffness: 520, damping: 30 }}
          className="flex size-8 shrink-0 items-center justify-center"
        >
          {phase === 'countdown' ? (
            <CountdownRing fraction={undoMs ? remaining / undoMs : 0} seconds={secondsLeft} />
          ) : phase === 'sending' ? (
            <LoaderCircle className="size-5 animate-spin text-accent-text" />
          ) : phase === 'sent' ? (
            <span className="flex size-7 items-center justify-center rounded-full bg-success text-on-accent">
              <Check className="size-4" strokeWidth={3} />
            </span>
          ) : phase === 'failed' ? (
            <span className="flex size-7 items-center justify-center rounded-full bg-danger text-on-accent">
              <TriangleAlert className="size-4" strokeWidth={2.4} />
            </span>
          ) : (
            <span className="flex size-7 items-center justify-center rounded-full bg-fill-active text-fg-2">
              <RotateCcw className="size-4" strokeWidth={2.2} />
            </span>
          )}
        </motion.span>
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold text-fg">
          {phase === 'countdown'
            ? `Sending in ${secondsLeft}s…`
            : phase === 'sending'
              ? 'Sending…'
              : phase === 'sent'
                ? 'Sent'
                : phase === 'failed'
                  ? 'Couldn’t send'
                  : 'Send cancelled'}
        </span>
        <span className={cn('truncate text-xs', phase === 'failed' ? 'text-danger' : 'text-fg-2')} title={phase === 'failed' ? status?.error : subject}>
          {phase === 'failed' ? (status?.error ?? 'Unknown error') : `${who ? `To ${who} · ` : ''}${subject}`}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {phase === 'countdown' && (
          <button
            type="button"
            onClick={() => void undo()}
            disabled={undoing}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[0.8125rem] font-semibold text-on-accent transition-[background,transform] hover:bg-accent-hover active:scale-[0.97] disabled:opacity-60"
          >
            {undoing ? <LoaderCircle className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" strokeWidth={2.4} />}
            Undo
          </button>
        )}
        {phase === 'sent' && (
          <button
            type="button"
            onClick={() => {
              toast.dismiss(toastId);
              composeNavigate('/mail/unified/sent');
            }}
            className="inline-flex h-8 items-center rounded-lg bg-fill-active px-3 text-[0.8125rem] font-semibold text-fg transition-colors hover:bg-fill-hover"
          >
            View
          </button>
        )}
        {phase === 'failed' && (
          <>
            <button
              type="button"
              onClick={edit}
              className="inline-flex h-8 items-center rounded-lg bg-fill-active px-2.5 text-[0.8125rem] font-semibold text-fg transition-colors hover:bg-fill-hover"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => void retry()}
              disabled={retrying}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[0.8125rem] font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {retrying ? <LoaderCircle className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" strokeWidth={2.4} />}
              Retry
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => toast.dismiss(toastId)}
          className="inline-flex size-7 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-fill-hover hover:text-fg"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Show the live "Sending in Ns… Undo" toast for a queued message. */
export function showSendToast(request: SendRequest, response: SendResponse) {
  useComposeLocal.getState().trackSend({ outboxId: response.outboxId, request, response, receivedAt: Date.now() });
  toast.custom((id) => <SendToast toastId={id} outboxId={response.outboxId} />, {
    id: `send-${response.outboxId}`,
    duration: Infinity,
  });
}
