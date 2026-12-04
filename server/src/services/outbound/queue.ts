/**
 * OWNER: Agent B. Undo-send outbox: queue → (undo window) → worker claims → MIME → PGP → SMTP → Sent copy.
 */
import type { CancelSendResponse, OutboxItem, OutboxStatus, SendRequest, SendResponse } from '@shared/types';
import { db } from '../../db';
import { encryptJson, encryptString, tryDecryptJson, decryptString } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { bus } from '../../lib/bus';
import { HttpError, badRequest } from '../../lib/http';
import { publish } from '../../realtime/hub';
import { getSettings } from '../settings';
import { getAccountWithSecret, requireAccount, type AccountWithSecret } from '../accounts';
import { decodeMeta, getFolder, getMessageRow, normalizeMessageId } from '../store';
import { appendAndStore, discardServerDraft, markReadOnResponse } from '../mail/operations';
import { withImap } from '../mail/engine';
import { PgpError, missingEncryptionKeys, protectOutgoing } from '../pgp';
import { ComposeError, buildMessage, makeMessageId, type OutboxPayload } from './compose';
import { getUploadMeta } from './uploads';
import { deleteDraft } from './drafts';
import { getTransport, isTransientError } from './transport';
import { smtpLane } from './lane';
import { isAuthFailure, markNeedsReconnect } from '../mail/oauthAuth';

interface OutboxRow {
  id: string;
  user_id: string;
  account_id: string;
  status: OutboxStatus;
  send_at: number;
  attempts: number;
  payload_enc: string;
  error_enc: string | null;
  sent_at: number | null;
  created_at: number;
  updated_at: number;
}

const TICK_MS = 500;
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [5_000, 30_000, 120_000];
const STALE_SENDING_MS = 2 * 60_000;

const EMPTY_PAYLOAD = null as OutboxPayload | null;

function readError(userId: string, row: Pick<OutboxRow, 'error_enc'>): string | undefined {
  if (!row.error_enc) return undefined;
  try {
    return decryptString(userId, row.error_enc);
  } catch {
    return 'Unknown error';
  }
}

function toItem(row: OutboxRow, payload?: OutboxPayload | null): OutboxItem {
  const p = payload ?? tryDecryptJson<OutboxPayload | null>(row.user_id, row.payload_enc, EMPTY_PAYLOAD);
  return {
    id: row.id,
    accountId: row.account_id,
    status: row.status,
    sendAt: row.send_at,
    subject: p?.request.subject ?? '',
    to: p ? [...p.request.to, ...p.request.cc] : [],
    error: readError(row.user_id, row),
    createdAt: row.created_at,
    ...(p?.request.sendAt && row.send_at > row.created_at + 61_000 ? { scheduled: true } : {}),
  };
}

function getRow(id: string) {
  return db.prepare<[string], OutboxRow>('SELECT * FROM outbox WHERE id = ?').get(id);
}

function publishRow(id: string) {
  const row = getRow(id);
  if (row) publish(row.user_id, { type: 'outbox:updated', item: toItem(row) });
}

/* ───────────────────────── API ───────────────────────── */

export interface EnqueueOptions {
  /** Skip the undo window (automatic sends such as diverts) */
  immediate?: boolean;
  /** Mark the related email read (default true for replies/forwards the user writes) */
  markRead?: boolean;
  /** Automatic divert: stamps loop-protection headers on the outgoing email */
  diverted?: boolean;
  /** Out-of-office answer: stamps Auto-Submitted: auto-replied */
  autoReply?: boolean;
}

export async function enqueueSend(userId: string, request: SendRequest, opts: EnqueueOptions = {}): Promise<SendResponse> {
  const account = requireAccount(userId, request.accountId);

  // Validate attachments up-front (ownership + existence)
  for (const ref of request.attachments) {
    if (ref.kind === 'upload') {
      if (!getUploadMeta(userId, ref.uploadId)) throw badRequest('An attachment upload was not found — please re-attach the file');
    } else if (!getMessageRow(userId, ref.messageId)) {
      throw badRequest('A forwarded attachment belongs to a message that no longer exists');
    }
  }

  if (request.encrypt) {
    const recipients = [...request.to, ...request.cc, ...request.bcc].map((a) => a.address);
    const missing = await missingEncryptionKeys(userId, recipients);
    if (missing.length) throw badRequest(`No public key for ${missing.join(', ')}`, { missingKeys: missing });
  }

  // Reply context
  let inReplyTo: string | null = null;
  let references: string[] = [];
  let answeredMessageId: string | null = null;
  if (request.relatedMessageId) {
    const related = getMessageRow(userId, request.relatedMessageId);
    if (related) {
      const meta = decodeMeta(userId, related);
      const ids = [...meta.references, meta.inReplyTo, meta.messageId]
        .filter((x): x is string => !!x)
        .map((x) => `<${normalizeMessageId(x)}>`);
      const unique: string[] = [];
      for (const id of ids) if (!unique.includes(id)) unique.push(id);
      // Keep the thread root + the most recent ancestors (RFC 5322 §3.6.4 allows trimming)
      references = unique.length > 20 ? [unique[0], ...unique.slice(-19)] : unique;
      if (request.mode === 'reply' || request.mode === 'replyAll') {
        inReplyTo = meta.messageId ? `<${normalizeMessageId(meta.messageId)}>` : null;
        answeredMessageId = related.id;
      }
    }
  }

  const undoSeconds = opts.immediate ? 0 : getSettings(userId).sending.undoSendSeconds;
  const ts = Date.now();
  // Schedule send: the later of the chosen time and the undo window.
  const sendAt = Math.max(ts + undoSeconds * 1000, request.sendAt && !opts.immediate ? request.sendAt : 0);
  const payload: OutboxPayload = {
    request,
    inReplyTo,
    references,
    messageId: makeMessageId(account.email),
    answeredMessageId,
    ...(opts.diverted ? { diverted: true } : {}),
    ...(opts.autoReply ? { autoReply: true } : {}),
  };
  const id = newId();
  db.prepare(
    `INSERT INTO outbox (id, user_id, account_id, status, send_at, attempts, payload_enc, created_at, updated_at)
     VALUES (?, ?, ?, 'queued', ?, 0, ?, ?, ?)`,
  ).run(id, userId, account.id, sendAt, encryptJson(userId, payload), ts, ts);
  publishRow(id);
  if (undoSeconds === 0) setImmediate(tick);
  // Answering or forwarding an email means it has been read, even when opening mail leaves it unread.
  if (request.relatedMessageId && request.mode !== 'new' && opts.markRead !== false) {
    markReadOnResponse(userId, request.relatedMessageId).catch((err) =>
      console.warn(`[outbound] could not mark the answered email read: ${(err as Error).message}`),
    );
  }
  return { outboxId: id, sendAt, undoSeconds };
}

export function cancelSend(userId: string, outboxId: string): CancelSendResponse {
  const row = db.prepare<[string, string], OutboxRow>('SELECT * FROM outbox WHERE id = ? AND user_id = ?').get(outboxId, userId);
  if (!row) throw new HttpError(404, 'Outbox item not found');
  const r = db
    .prepare("UPDATE outbox SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ? AND status = 'queued'")
    .run(Date.now(), outboxId, userId);
  if (r.changes === 0) {
    const reasons: Record<OutboxStatus, string> = {
      queued: 'Could not cancel',
      sending: 'The message is already being sent',
      sent: 'The message has already been sent',
      failed: 'The message failed to send',
      cancelled: 'The message was already cancelled',
    };
    const current = getRow(outboxId);
    return { ok: false, reason: reasons[current?.status ?? 'queued'] };
  }
  publishRow(outboxId);
  const payload = tryDecryptJson<OutboxPayload | null>(userId, row.payload_enc, null);
  return { ok: true, request: payload?.request };
}

export function listOutbox(userId: string): OutboxItem[] {
  return db
    .prepare<[string, number], OutboxRow>(
      `SELECT * FROM outbox WHERE user_id = ?
         AND (status IN ('queued', 'sending', 'failed') OR (status = 'sent' AND COALESCE(sent_at, updated_at) > ?))
       ORDER BY created_at DESC LIMIT 200`,
    )
    .all(userId, Date.now() - 86_400_000)
    .map((r) => toItem(r));
}

/** Send a scheduled (still queued) email now instead of at its scheduled time. */
export function sendNow(userId: string, outboxId: string): OutboxItem {
  const ts = Date.now();
  const r = db
    .prepare("UPDATE outbox SET send_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'queued'")
    .run(ts, ts, outboxId, userId);
  if (r.changes === 0) throw new HttpError(409, 'Only queued messages can be sent now');
  publishRow(outboxId);
  setImmediate(tick);
  return toItem(getRow(outboxId)!);
}

/** Retry a failed item now (not part of the contract, handy for the outbox UI). */
export function retrySend(userId: string, outboxId: string): OutboxItem {
  const r = db
    .prepare("UPDATE outbox SET status = 'queued', attempts = 0, send_at = ?, error_enc = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'failed'")
    .run(Date.now(), Date.now(), outboxId, userId);
  if (r.changes === 0) throw new HttpError(409, 'Only failed messages can be retried');
  publishRow(outboxId);
  setImmediate(tick);
  return toItem(getRow(outboxId)!);
}

/* ───────────────────────── Worker ───────────────────────── */

const inFlight = new Set<string>();
let ticking = false;

function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const due = db
      .prepare<[number], { id: string }>("SELECT id FROM outbox WHERE status = 'queued' AND send_at <= ? ORDER BY send_at LIMIT 20")
      .all(Date.now());
    for (const { id } of due) {
      if (inFlight.has(id)) continue;
      const claimed = db
        .prepare("UPDATE outbox SET status = 'sending', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued'")
        .run(Date.now(), id);
      if (claimed.changes !== 1) continue;
      inFlight.add(id);
      publishRow(id);
      processItem(id)
        .catch((err) => console.error('[outbound] unexpected worker error', err))
        .finally(() => inFlight.delete(id));
    }
  } catch (err) {
    console.error('[outbound] tick failed', err);
  } finally {
    ticking = false;
  }
}

function markFailed(row: OutboxRow, message: string, subject: string) {
  db.prepare("UPDATE outbox SET status = 'failed', error_enc = ?, updated_at = ? WHERE id = ?").run(
    encryptString(row.user_id, message),
    Date.now(),
    row.id,
  );
  publishRow(row.id);
  bus.emit('send:failed', { userId: row.user_id, accountId: row.account_id, outboxId: row.id, error: message, subject });
}

async function processItem(id: string) {
  const row = getRow(id);
  if (!row || row.status !== 'sending') return;
  const userId = row.user_id;
  const payload = tryDecryptJson<OutboxPayload | null>(userId, row.payload_enc, null);
  if (row.attempts > MAX_ATTEMPTS + 2) return markFailed(row, 'Giving up after repeated failures', payload?.request.subject ?? '');
  if (!payload) return markFailed(row, 'Message data could not be decrypted', '');
  const subject = payload.request.subject ?? '';
  const account = getAccountWithSecret(userId, row.account_id);
  if (!account) return markFailed(row, 'The sending account no longer exists', subject);

  let raw: Buffer;
  let sentCopy: Buffer;
  let envelope: { from: string; to: string[] };
  try {
    const built = await buildMessage(userId, account, payload);
    envelope = built.envelope;
    const req = payload.request;
    const protectedMsg = await protectOutgoing(userId, {
      raw: built.raw,
      accountId: account.id,
      senderEmail: account.email,
      recipients: envelope.to,
      encrypt: !!req.encrypt,
      sign: !!req.sign,
    });
    raw = protectedMsg.raw;
    // Encrypted mail: store the ciphertext in Sent (never leak plaintext to the IMAP server)
    sentCopy = protectedMsg.encrypted || protectedMsg.signed ? protectedMsg.raw : built.rawWithBcc;
  } catch (err) {
    const message = (err as Error).message || 'Could not build the message';
    if (err instanceof ComposeError || err instanceof PgpError) return markFailed(row, message, subject);
    console.error('[outbound] compose failed', err);
    return markFailed(row, message, subject);
  }

  try {
    // One conversation per server at a time, ahead of any periodic check that is waiting: see ./lane.ts.
    await smtpLane(account.secret.smtp.host).run(async () => (await getTransport(userId, account)).sendMail({ envelope, raw }));
  } catch (err) {
    const message = smtpErrorMessage(err);
    const attempts = row.attempts;
    // A revoked Google/Microsoft sign-in shows up here as an SMTP auth failure: flag it so the UI offers Reconnect
    if (isAuthFailure(err) && markNeedsReconnect(userId, account, message)) {
      return markFailed(row, `${account.email} needs to be reconnected — open Settings → Linked accounts and sign in again.`, subject);
    }
    if (isTransientError(err) && attempts < MAX_ATTEMPTS) {
      const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
      db.prepare("UPDATE outbox SET status = 'queued', send_at = ?, error_enc = ?, updated_at = ? WHERE id = ? AND status = 'sending'").run(
        Date.now() + delay,
        encryptString(userId, `Retrying (attempt ${attempts + 1} of ${MAX_ATTEMPTS}): ${message}`),
        Date.now(),
        id,
      );
      console.warn(`[outbound] transient send error for ${id}, retry in ${delay}ms: ${message}`);
      publishRow(id);
      return;
    }
    console.warn(`[outbound] send failed for ${id}: ${message}`);
    return markFailed(row, message, subject);
  }

  const sentAt = Date.now();
  db.prepare("UPDATE outbox SET status = 'sent', sent_at = ?, error_enc = NULL, updated_at = ? WHERE id = ?").run(sentAt, sentAt, id);
  publishRow(id);

  // Post-send housekeeping — none of this may flip the status back to failed.
  let storedId: string | null = null;
  // Diverts are recorded in the divert log instead of cluttering the Sent folder.
  if (!payload.diverted) try {
    const stored = await appendAndStore(userId, account.id, 'sent', sentCopy, {
      seen: true,
      isOutgoing: true,
      skipServerAppend: shouldSkipServerAppend(account),
    });
    storedId = stored?.messageId ?? null;
  } catch (err) {
    console.error(`[outbound] sent copy for ${id} could not be stored: ${(err as Error).message}`);
  }
  bus.emit('message:sent', { userId, accountId: account.id, outboxId: id, messageId: storedId });

  if (payload.answeredMessageId) {
    markAnswered(userId, payload.answeredMessageId).catch((err) =>
      console.warn(`[outbound] could not set \\Answered: ${(err as Error).message}`),
    );
  }
  if (payload.request.draftId) {
    try {
      deleteDraft(userId, payload.request.draftId);
    } catch (err) {
      console.warn('[outbound] draft cleanup failed', (err as Error).message);
    }
  }
  if (payload.request.replacesMessageId) {
    discardServerDraft(userId, payload.request.replacesMessageId).catch((err) =>
      console.warn(`[outbound] could not remove the superseded server draft: ${(err as Error).message}`),
    );
  }
}

function smtpErrorMessage(err: unknown): string {
  const e = err as { message?: string; response?: string; code?: string };
  if (e?.code === 'EAUTH') return 'SMTP authentication failed — check the account password';
  if (e?.response) return `SMTP server rejected the message: ${e.response}`;
  if (e?.code === 'ECONNECTION' || e?.code === 'ECONNREFUSED') return `Could not connect to the SMTP server (${e.message ?? e.code})`;
  return e?.message ?? 'Unknown SMTP error';
}

/**
 * Gmail and Microsoft 365 / Outlook.com file SMTP-submitted mail into Sent themselves, so appending would duplicate it.
 * 'always' forces an append, 'never' skips it.
 */
export function shouldSkipServerAppend(account: AccountWithSecret): boolean {
  const mode = account.saveCopyToSent;
  if (mode === 'always') return false;
  if (mode === 'never') return true;
  const hosts = `${account.secret.smtp.host} ${account.secret.imap.host}`.toLowerCase();
  if (account.provider === 'gmail' || account.provider === 'outlook') return true;
  return /gmail\.com|googlemail\.com|office365\.com|outlook\.com|hotmail\.com|live\.com/.test(hosts);
}

async function markAnswered(userId: string, messageId: string) {
  const row = getMessageRow(userId, messageId);
  if (!row) return;
  if (!row.answered) {
    db.prepare('UPDATE messages SET answered = 1 WHERE id = ? AND user_id = ?').run(messageId, userId);
    publish(userId, { type: 'mail:updated', accountId: row.account_id, folderIds: [row.folder_id], messageIds: [messageId] });
  }
  const folder = getFolder(userId, row.folder_id);
  if (!folder || row.uid == null) return;
  const uid = row.uid;
  await withImap(userId, row.account_id, async (client) => {
    const lock = await client.getMailboxLock(folder.path);
    try {
      await client.messageFlagsAdd(String(uid), ['\\Answered'], { uid: true });
    } finally {
      lock.release();
    }
  });
}

/* ───────────────────────── Lifecycle ───────────────────────── */

let timer: NodeJS.Timeout | null = null;

export function startQueueWorker() {
  if (timer) return;
  const now = Date.now();
  // Crash safety: rows left in 'sending' by a previous process go back to the queue.
  const reset = db
    .prepare("UPDATE outbox SET status = 'queued', updated_at = ? WHERE status = 'sending' AND updated_at < ?")
    .run(now, now - STALE_SENDING_MS);
  if (reset.changes) console.log(`[outbound] re-queued ${reset.changes} interrupted message(s)`);
  timer = setInterval(tick, TICK_MS);
  timer.unref();

  // Periodic: re-queue stuck rows not owned by this process, purge old history.
  setInterval(() => {
    try {
      const cutoff = Date.now() - STALE_SENDING_MS;
      const stuck = db
        .prepare<[number], { id: string }>("SELECT id FROM outbox WHERE status = 'sending' AND updated_at < ?")
        .all(cutoff)
        .filter((r) => !inFlight.has(r.id));
      for (const r of stuck) {
        db.prepare("UPDATE outbox SET status = 'queued', updated_at = ? WHERE id = ? AND status = 'sending'").run(Date.now(), r.id);
      }
      db.prepare("DELETE FROM outbox WHERE status IN ('sent', 'cancelled') AND updated_at < ?").run(Date.now() - 3 * 86_400_000);
      db.prepare("DELETE FROM outbox WHERE status = 'failed' AND updated_at < ?").run(Date.now() - 30 * 86_400_000);
    } catch (err) {
      console.error('[outbound] maintenance failed', err);
    }
  }, 60_000).unref();
}
