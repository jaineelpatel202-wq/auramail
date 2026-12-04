/**
 * Outlook's one-click organising actions: Sweep, Block sender, Ignore conversation, Report phishing,
 * Unsubscribe and read receipts. Each acts through the same message actions the rest of the app uses, so the
 * mail server is told and the lists update in real time.
 */
import https from 'node:https';
import type { FilterAction, SendRequest, SpecialUse, SweepRequest, UnsubscribeResult } from '@shared/types';
import { db, placeholders } from '../../db';
import { HttpError, badRequest } from '../../lib/http';
import { resolvePublicHost } from '../../lib/netguard';
import { applyMessageAction, fetchMessageSource } from '../mail/operations';
import { decodeMeta, domainOf, findSpecialFolder, getFolderRow, getMessageRow, hashAddress, hashDomain } from '../store';
import { getSettings, updateSettings } from '../settings';
import { createFilter } from '../rules/filters';
import { enqueueSend, saveUpload } from '../outbound';
import { patchThreadStates } from './threadState';
import { normalizeBlockEntry } from './sanitize';

const BINNED: SpecialUse[] = ['trash', 'junk'];

function requireMessage(userId: string, messageId: string) {
  const row = getMessageRow(userId, messageId);
  if (!row) throw new HttpError(404, 'Message not found');
  return { row, meta: decodeMeta(userId, row) };
}

/* ───────── Sweep ───────── */

export async function sweep(userId: string, req: SweepRequest): Promise<{ affected: number; filterId?: string }> {
  const { row, meta } = requireMessage(userId, req.messageId);
  const address = meta.from.address.trim().toLowerCase();
  if (!address) throw badRequest('This email has no sender address to sweep by');
  if (req.action === 'move') {
    const dest = req.folderId ? getFolderRow(userId, req.folderId) : undefined;
    if (!dest || dest.account_id !== row.account_id) throw badRequest('Pick a folder in the same mailbox');
  }
  const ids = db
    .prepare<[string, string, string], { id: string; date: number }>(
      'SELECT id, date FROM messages WHERE user_id = ? AND folder_id = ? AND from_hash = ? ORDER BY date DESC',
    )
    .all(userId, row.folder_id, hashAddress(userId, address))
    .map((r) => r.id);
  const targets = req.keepLatest ? ids.slice(1) : ids;
  let affected = 0;
  if (targets.length) {
    const action = req.action === 'move' ? 'move' : req.action;
    affected = (await applyMessageAction(userId, { action, messageIds: targets, ...(req.action === 'move' ? { folderId: req.folderId } : {}) })).affected;
  }
  let filterId: string | undefined;
  if (req.always) {
    let filterAction: FilterAction;
    if (req.action === 'trash') filterAction = { type: 'trash' };
    else {
      const folderId = req.action === 'move' ? req.folderId! : findSpecialFolder(userId, row.account_id, 'archive')?.id;
      if (!folderId) throw badRequest('This mailbox has no Archive folder to sweep future email into');
      filterAction = { type: 'move', folderId };
    }
    filterId = createFilter(userId, {
      name: `Sweep: ${meta.from.name || address}`,
      accountId: row.account_id,
      matchType: 'all',
      conditions: [{ field: 'from', operator: 'equals', value: address }],
      actions: [filterAction],
    }).id;
  }
  return { affected, filterId };
}

/* ───────── Block sender ───────── */

export function isBlocked(blocked: string[], address: string): boolean {
  const a = address.trim().toLowerCase();
  if (!a) return false;
  return blocked.includes(a) || blocked.includes(`@${domainOf(a)}`);
}

/** Adds the sender (or their whole domain) to Blocked senders and moves their existing mail to Junk. */
export async function blockSender(userId: string, opts: { messageId?: string; entry?: string; domain?: boolean }): Promise<{ entry: string; affected: number }> {
  let entry: string | null = null;
  if (opts.messageId) {
    const { meta } = requireMessage(userId, opts.messageId);
    const a = meta.from.address.trim().toLowerCase();
    entry = normalizeBlockEntry(opts.domain ? `@${domainOf(a)}` : a);
  } else entry = normalizeBlockEntry(opts.entry);
  if (!entry) throw badRequest('Enter an email address or @domain to block');
  const blocked = getSettings(userId).blockedSenders;
  if (!blocked.includes(entry)) updateSettings(userId, { blockedSenders: [...blocked, entry] } as never);
  const hash = entry.startsWith('@') ? hashDomain(userId, entry.slice(1)) : hashAddress(userId, entry);
  const col = entry.startsWith('@') ? 'from_domain_hash' : 'from_hash';
  const ids = db
    .prepare<string[], { id: string }>(
      `SELECT m.id FROM messages m JOIN folders f ON f.id = m.folder_id
       WHERE m.user_id = ? AND m.${col} = ? AND m.is_outgoing = 0
         AND (f.special_use IS NULL OR f.special_use NOT IN (${placeholders(BINNED.length + 2)}))`,
    )
    .all(userId, hash, ...BINNED, 'all', 'flagged')
    .map((r) => r.id);
  const affected = ids.length ? (await applyMessageAction(userId, { action: 'spam', messageIds: ids })).affected : 0;
  return { entry, affected };
}

/* ───────── Ignore conversation ───────── */

export async function ignoreConversation(userId: string, threadId: string, ignore: boolean): Promise<{ affected: number }> {
  patchThreadStates(userId, { threadIds: [threadId], ignored: ignore, ...(ignore ? { pinned: false, snoozedUntil: null } : {}) });
  if (!ignore) return { affected: 0 };
  const ids = db
    .prepare<[string, string], { id: string }>(
      `SELECT m.id FROM messages m JOIN folders f ON f.id = m.folder_id
       WHERE m.user_id = ? AND m.thread_id = ? AND (f.special_use IS NULL OR f.special_use NOT IN ('trash', 'all', 'flagged', 'sent', 'drafts'))`,
    )
    .all(userId, threadId)
    .map((r) => r.id);
  return ids.length ? { affected: (await applyMessageAction(userId, { action: 'trash', messageIds: ids })).affected } : { affected: 0 };
}

/* ───────── Report phishing ───────── */

export async function reportPhishing(userId: string, messageIds: string[]): Promise<{ reported: number; forwardedTo: string | null }> {
  const settings = getSettings(userId);
  const to = settings.phishingReportAddress;
  let reported = 0;
  for (const id of messageIds.slice(0, 50)) {
    const { row, meta } = requireMessage(userId, id);
    if (to) {
      // Reporting services want the original, headers and all, attached as a .eml file.
      const source = await fetchMessageSource(userId, id);
      const upload = saveUpload(userId, { buffer: source, originalname: 'reported-email.eml', mimetype: 'message/rfc822' });
      const request: SendRequest = {
        accountId: row.account_id,
        to: [{ name: '', address: to }],
        cc: [],
        bcc: [],
        subject: `Phishing report: ${meta.subject || '(no subject)'}`,
        html: `<p>Reporting a suspected phishing email from ${escapeHtml(meta.from.address)}. The original is attached.</p>`,
        mode: 'new',
        attachments: [{ kind: 'upload', uploadId: upload.id }],
      };
      await enqueueSend(userId, request, { immediate: true, markRead: false });
    }
    const a = meta.from.address.trim().toLowerCase();
    if (a) {
      const blocked = getSettings(userId).blockedSenders;
      if (!blocked.includes(a)) updateSettings(userId, { blockedSenders: [...blocked, a] } as never);
    }
    reported++;
  }
  await applyMessageAction(userId, { action: 'spam', messageIds });
  return { reported, forwardedTo: to || null };
}

/* ───────── Unsubscribe ───────── */

function parseListUnsubscribe(header: string): { https: string[]; mailto: string[] } {
  const out = { https: [] as string[], mailto: [] as string[] };
  for (const m of header.matchAll(/<([^>]+)>/g)) {
    const v = m[1].trim();
    if (/^https:\/\//i.test(v)) out.https.push(v);
    else if (/^mailto:/i.test(v)) out.mailto.push(v);
  }
  return out;
}

async function oneClickPost(url: string): Promise<boolean> {
  const u = new URL(url);
  const pinned = await resolvePublicHost(u.hostname);
  const body = 'List-Unsubscribe=One-Click';
  return new Promise((resolve) => {
    const req = https.request(
      {
        method: 'POST',
        host: pinned.address,
        servername: pinned.servername || undefined,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        headers: { Host: u.host, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'AuraMail' },
        timeout: 10_000,
      },
      (res) => {
        res.resume();
        resolve((res.statusCode ?? 500) < 400);
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

export async function unsubscribe(userId: string, messageId: string): Promise<UnsubscribeResult> {
  const { row, meta } = requireMessage(userId, messageId);
  const header = meta.headers['list-unsubscribe'] ?? '';
  const { https: links, mailto } = parseListUnsubscribe(header);
  const oneClick = /list-unsubscribe=one-click/i.test(meta.headers['list-unsubscribe-post'] ?? '');
  if (oneClick && links[0]) {
    try {
      if (await oneClickPost(links[0])) return { method: 'one-click' };
    } catch {
      /* fall through to the other methods */
    }
  }
  if (mailto[0]) {
    const u = new URL(mailto[0]);
    const address = decodeURIComponent(u.pathname);
    if (/^[^\s@]+@[^\s@]+$/.test(address)) {
      const subject = u.searchParams.get('subject') || 'unsubscribe';
      const bodyText = u.searchParams.get('body') || 'unsubscribe';
      await enqueueSend(
        userId,
        { accountId: row.account_id, to: [{ name: '', address }], cc: [], bcc: [], subject, html: `<p>${escapeHtml(bodyText)}</p>`, text: bodyText, mode: 'new', attachments: [] },
        { immediate: true, markRead: false },
      );
      return { method: 'email' };
    }
  }
  if (links[0]) return { method: 'link', url: links[0] };
  return { method: 'none' };
}

/* ───────── Read receipts ───────── */

export async function sendReadReceipt(userId: string, messageId: string): Promise<{ ok: true }> {
  const { row, meta } = requireMessage(userId, messageId);
  const raw = meta.headers['disposition-notification-to'] ?? '';
  const address = (raw.match(/<([^>]+)>/)?.[1] ?? raw).trim();
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(address)) throw badRequest('This email did not ask for a read receipt');
  const when = new Date().toUTCString();
  await enqueueSend(
    userId,
    {
      accountId: row.account_id,
      to: [{ name: '', address }],
      cc: [],
      bcc: [],
      subject: `Read: ${meta.subject || '(no subject)'}`,
      html: `<p>Your message</p><p>&nbsp;&nbsp;Subject: ${escapeHtml(meta.subject || '(no subject)')}<br>&nbsp;&nbsp;Sent: ${escapeHtml(new Date(row.date).toUTCString())}</p><p>was read on ${escapeHtml(when)}.</p>`,
      mode: 'new',
      relatedMessageId: row.id,
      attachments: [],
    },
    { immediate: true, markRead: false },
  );
  return { ok: true };
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
