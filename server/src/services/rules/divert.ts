/**
 * Divert: filters with a `forward` action automatically forward matching new arrivals to another address, and every
 * divert is written to an encrypted log (GET /api/filters/diverts) so the user has a record of what went where.
 *
 * Safety: only fresh inbox arrivals are diverted (never existing mail), forwarded copies carry
 * `X-AuraMail-Diverted` + `Auto-Submitted` so they are never diverted again (no mail loops between mailboxes), bounces and
 * auto-replies are never diverted, mail is never forwarded to the user's own mailboxes, each user is capped at DAILY_LIMIT
 * diverts per 24 hours, adding a forward address needs the password and triggers a notice, and the log keeps 30 days.
 */
import type { Address, AttachmentMeta, DivertLogEntry, DivertStatus, SendRequest } from '@shared/types';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { bus } from '../../lib/bus';
import { getAccount, listAccounts } from '../accounts';
import { getMessageDetail, getMessageRow } from '../store';
import { getAttachmentContent } from '../mail/operations';
import { notify } from '../notifications';

export const DAILY_LIMIT = 300;
const INLINE_IMAGE_MAX = 2 * 1024 * 1024;
const MAX_LOG_ROWS = 2000;

export const DIVERT_HEADER = 'x-auramail-diverted';

interface DivertRow {
  id: string;
  user_id: string;
  account_id: string;
  filter_id: string | null;
  message_id: string | null;
  outbox_id: string | null;
  status: DivertStatus;
  data_enc: string;
  created_at: number;
  sent_at: number | null;
}

interface DivertData {
  filterName: string;
  from: Address;
  subject: string;
  forwardedTo: string;
  error?: string;
}

const EMPTY: DivertData = { filterName: '', from: { name: '', address: '' }, subject: '', forwardedTo: '' };

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const full = (a: Address) => (a.name ? `${a.name} <${a.address}>` : a.address);

function record(userId: string, row: Omit<DivertRow, 'id' | 'user_id' | 'data_enc'>, data: DivertData): string {
  const id = newId();
  db.prepare(
    `INSERT INTO diverts (id, user_id, account_id, filter_id, message_id, outbox_id, status, data_enc, created_at, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, row.account_id, row.filter_id, row.message_id, row.outbox_id, row.status, encryptJson(userId, data), row.created_at, row.sent_at);
  // Size cap, but never at the expense of the 30-day audit window.
  db.prepare(
    `DELETE FROM diverts WHERE user_id = ? AND created_at < ? AND id NOT IN (SELECT id FROM diverts WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`,
  ).run(userId, Date.now() - LOG_RETENTION_MS, userId, MAX_LOG_ROWS);
  return id;
}

/** True when the incoming mail was itself produced by a divert (ours or another AuraMail's) — never divert it again. */
export function isDivertedCopy(headers: Record<string, string> | undefined): boolean {
  return !!headers?.[DIVERT_HEADER];
}

/**
 * Machine-generated mail that must never be diverted: bounces (null return path, mailer-daemon, multipart/report),
 * auto-replies (Auto-Submitted), and bulk/list mail flagged with Precedence. Diverting these causes bounce/auto-reply
 * ping-pong with a dead or away target address (RFC 3834 §2).
 */
export function isAutomatedMail(headers: Record<string, string> | undefined, fromAddress: string): string | null {
  const h = headers ?? {};
  if (isDivertedCopy(h)) return 'it is itself a diverted copy';
  const auto = (h['auto-submitted'] ?? '').trim().toLowerCase();
  if (auto && !auto.startsWith('no')) return 'it is an automatic reply';
  if (/^(bulk|junk|list|auto_reply)\b/i.test((h['precedence'] ?? '').trim())) return 'it is bulk or automatic mail';
  if ((h['return-path'] ?? '').replace(/\s/g, '') === '<>') return 'it is a delivery report';
  if (/^(mailer-daemon|postmaster)@/i.test(fromAddress.trim())) return 'it is a delivery report';
  if (/^multipart\/report/i.test((h['content-type'] ?? '').trim())) return 'it is a delivery report';
  return null;
}

/** Rewrite the stored message's inline images (served from /api/attachments/…) to data: URIs so they travel with the email. */
async function inlineImages(userId: string, messageId: string, html: string, attachments: AttachmentMeta[]): Promise<string> {
  let out = html;
  for (const a of attachments) {
    // Strict type check: the content type comes from the sender and is written into an HTML attribute below.
    if (!a.inline || !/^image\/[a-z0-9.+-]{1,40}$/i.test(a.contentType) || a.size > INLINE_IMAGE_MAX) continue;
    const re = new RegExp(`/api/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(a.id)}(\\?disposition=inline)?`, 'g');
    if (!re.test(out)) continue;
    try {
      const file = await getAttachmentContent(userId, messageId, a.id);
      out = out.replace(re, `data:${a.contentType};base64,${file.content.toString('base64')}`);
    } catch {
      /* leave the (unreachable) link; the text still forwards */
    }
  }
  return out;
}

type Enqueue = (userId: string, request: SendRequest, opts: { immediate: true; markRead: false; diverted: true }) => Promise<{ outboxId: string }>;

/** Late-bound to avoid an import cycle (outbound → mail → rules). Set by services/outbound at startup. */
let enqueue: Enqueue | null = null;
export function setDivertSender(fn: Enqueue) {
  enqueue = fn;
}

/**
 * Forward one freshly stored email. Never throws — every outcome (sent, skipped, failed) is written to the log.
 */
export async function divertMessage(
  userId: string,
  messageId: string,
  to: string,
  filter: { id: string; name: string },
): Promise<void> {
  const created = Date.now();
  const row = getMessageRow(userId, messageId);
  const detail = row ? getMessageDetail(userId, messageId) : null;
  const accountId = row?.account_id ?? '';
  const base: DivertData = {
    filterName: filter.name,
    from: detail?.from ?? { name: '', address: '' },
    subject: detail?.subject ?? '',
    forwardedTo: to,
  };
  const log = (status: DivertStatus, extra: Partial<DivertData> = {}, outboxId: string | null = null) =>
    record(
      userId,
      { account_id: accountId, filter_id: filter.id, message_id: messageId, outbox_id: outboxId, status, created_at: created, sent_at: null },
      { ...base, ...extra },
    );

  try {
    if (!detail || !row) return void log('failed', { error: 'The email could not be read' });
    const account = getAccount(userId, accountId);
    if (!account) return void log('failed', { error: 'The account no longer exists' });
    // Forwarding to another of your own mailboxes is fine (the copy carries X-AuraMail-Diverted, so it's never re-diverted);
    // forwarding into the very mailbox it arrived in is a loop.
    if (account.email.toLowerCase() === to.toLowerCase()) {
      return void log('skipped', { error: 'Not forwarded: the address is the mailbox the email arrived in' });
    }
    const automated = isAutomatedMail(detail.headers, detail.from.address);
    if (automated) return void log('skipped', { error: `Not forwarded: ${automated}` });
    const since = Date.now() - 86_400_000;
    const today = (db.prepare("SELECT COUNT(*) AS n FROM diverts WHERE user_id = ? AND created_at > ? AND status != 'skipped'").get(userId, since) as { n: number }).n;
    if (today >= DAILY_LIMIT) return void log('skipped', { error: `Daily divert limit reached (${DAILY_LIMIT} per 24 hours)` });
    if (!enqueue) return void log('failed', { error: 'Sending is not available yet' });

    const original = detail.html?.trim()
      ? await inlineImages(userId, messageId, detail.html, detail.attachments)
      : `<div style="white-space:pre-wrap">${escape(detail.text ?? '')}</div>`;
    const header =
      `<p style="color:#555">---------- Forwarded message ----------<br>` +
      `From: ${escape(full(detail.from))}<br>Date: ${escape(new Date(detail.date).toUTCString())}<br>` +
      `Subject: ${escape(detail.subject)}<br>To: ${escape(detail.to.map(full).join(', '))}</p>`;
    const request: SendRequest = {
      accountId,
      to: [{ name: '', address: to }],
      cc: [],
      bcc: [],
      subject: /^fwd?:/i.test(detail.subject) ? detail.subject : `Fwd: ${detail.subject}`,
      html: header + original,
      mode: 'forward',
      relatedMessageId: messageId,
      attachments: detail.attachments.filter((a) => !a.inline).map((a) => ({ kind: 'forward' as const, messageId, attachmentId: a.id })),
    };
    const { outboxId } = await enqueue(userId, request, { immediate: true, markRead: false, diverted: true });
    log('queued', {}, outboxId);
  } catch (err) {
    log('failed', { error: (err as Error).message.slice(0, 300) });
  }
}

/* ───────────── Status tracking & log ───────────── */

bus.on('message:sent', ({ userId, outboxId }) => {
  try {
    db.prepare("UPDATE diverts SET status = 'sent', sent_at = ? WHERE user_id = ? AND outbox_id = ?").run(Date.now(), userId, outboxId);
  } catch (err) {
    console.error('[divert] status update failed', err);
  }
});

bus.on('send:failed', ({ userId, outboxId, error }) => {
  try {
    const row = db.prepare<[string, string], DivertRow>('SELECT * FROM diverts WHERE user_id = ? AND outbox_id = ?').get(userId, outboxId);
    if (!row) return;
    const data = tryDecryptJson<DivertData>(userId, row.data_enc, EMPTY);
    db.prepare("UPDATE diverts SET status = 'failed', data_enc = ? WHERE id = ?").run(encryptJson(userId, { ...data, error: error.slice(0, 300) }), row.id);
  } catch (err) {
    console.error('[divert] status update failed', err);
  }
});

export function listDiverts(userId: string, limit = 200): DivertLogEntry[] {
  const rows = db
    .prepare<[string, number], DivertRow>('SELECT * FROM diverts WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, Math.min(Math.max(limit, 1), 500));
  const outbox = db.prepare<[string], { status: DivertStatus }>('SELECT status FROM outbox WHERE id = ?');
  const thread = db.prepare<[string, string], { thread_id: string }>('SELECT thread_id FROM messages WHERE id = ? AND user_id = ?');
  return rows.map((r) => {
    const d = tryDecryptJson<DivertData>(userId, r.data_enc, EMPTY);
    // Pending rows follow the live outbox state (e.g. cancelled from the outbox).
    const live = (r.status === 'queued' || r.status === 'sending') && r.outbox_id ? outbox.get(r.outbox_id)?.status : undefined;
    const threadId = r.message_id ? (thread.get(r.message_id, userId)?.thread_id ?? null) : null;
    return {
      id: r.id,
      filterId: r.filter_id,
      filterName: d.filterName,
      messageId: threadId ? r.message_id : null,
      threadId,
      accountId: r.account_id,
      from: d.from,
      subject: d.subject,
      forwardedTo: d.forwardedTo,
      status: live ?? r.status,
      ...(d.error ? { error: d.error } : {}),
      createdAt: r.created_at,
      sentAt: r.sent_at,
    };
  });
}

/** Entries younger than this can't be cleared — the log is an audit trail (and the daily cap is counted from it). */
export const LOG_RETENTION_MS = 30 * 86_400_000;

export function clearDiverts(userId: string): number {
  return db.prepare('DELETE FROM diverts WHERE user_id = ? AND created_at < ?').run(userId, Date.now() - LOG_RETENTION_MS).changes;
}

/**
 * Tell the user — in the app and by email to their own mailboxes — whenever mail forwarding to a new address is switched
 * on. A stolen session can't set up silent forwarding: the notice email lands in the user's real inbox.
 */
export async function announceForwarding(userId: string, filterName: string, targets: string[]) {
  if (targets.length === 0) return;
  const list = targets.join(', ');
  try {
    notify(userId, {
      type: 'system',
      title: 'Mail forwarding turned on',
      body: `The filter “${filterName}” now forwards matching new email to ${list}. If this wasn't you, delete the filter and change your password.`,
    });
  } catch (err) {
    console.error('[divert] could not store forwarding notice', err);
  }
  const accounts = listAccounts(userId);
  if (!enqueue || accounts.length === 0) return;
  const html =
    `<p><strong>Mail forwarding was turned on in AuraMail.</strong></p>` +
    `<p>The filter “${escape(filterName)}” now forwards matching new email to <strong>${escape(list)}</strong>.</p>` +
    `<p>If you didn't do this, open AuraMail, delete the filter under Settings → Automated filters, sign out other devices and change your password.</p>`;
  try {
    await enqueue(
      userId,
      {
        accountId: accounts[0].id,
        to: accounts.map((a) => ({ name: '', address: a.email })),
        cc: [],
        bcc: [],
        subject: 'Security notice: mail forwarding turned on',
        html,
        mode: 'new',
        attachments: [],
      },
      { immediate: true, markRead: false, diverted: true },
    );
  } catch (err) {
    console.error('[divert] could not send forwarding notice', (err as Error).message);
  }
}
