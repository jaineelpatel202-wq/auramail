/** Loads & trims message/thread/attachment context for AI features (ownership-checked, token-lean). */
import crypto from 'node:crypto';
import type { MessageDetail } from '@shared/types';
import { HttpError } from '../../lib/http';
import { getMessageDetail, getThreadDetail } from '../store';
import { getAccount } from '../accounts';
import { getUser } from '../users';
import { getSettings } from '../settings';
import { getAttachmentTextSafe, getUploadText } from '../attachments';
import { detectKind } from '../attachments/extract';
import { bodyText, capText, firstName, isNoReplyAddress, stripQuotedAndSignature, trimAttachmentText } from './text';

export interface ThreadItem {
  id: string;
  fromName: string;
  fromAddress: string;
  isOutgoing: boolean;
  date: number;
  subject: string;
  text: string;
}

export interface MessageContext {
  detail: MessageDetail;
  /** Body without quoted history/signature (not capped) */
  text: string;
  fromFirst: string;
  automated: boolean;
  /** Other messages in the conversation (oldest first, trimmed), excluding this one */
  thread: ThreadItem[];
}

export function sha(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
}

export function requireMessage(userId: string, messageId: string): MessageDetail {
  const detail = getMessageDetail(userId, messageId);
  if (!detail) throw new HttpError(404, 'Message not found');
  return detail;
}

export function isAutomated(detail: MessageDetail): boolean {
  return isNoReplyAddress(detail.from.address) || !!detail.headers['list-unsubscribe'] || !!detail.headers['list-id'] || detail.category === 'promotions';
}

export function loadMessageContext(userId: string, messageId: string, threadLimit = 4): MessageContext {
  const detail = requireMessage(userId, messageId);
  const text = stripQuotedAndSignature(bodyText(detail)) || detail.snippet;
  const thread: ThreadItem[] = [];
  const t = getThreadDetail(userId, detail.threadId);
  if (t) {
    const others = t.messages.filter((m) => m.id !== detail.id && m.date <= detail.date + 1000);
    for (const m of others.slice(-threadLimit)) {
      thread.push({
        id: m.id,
        fromName: m.from.name || m.from.address,
        fromAddress: m.from.address,
        isOutgoing: m.isOutgoing,
        date: m.date,
        subject: m.subject,
        text: capText(stripQuotedAndSignature(bodyText(m)) || m.snippet, 1000),
      });
    }
  }
  return { detail, text, fromFirst: firstName(detail.from.name, detail.from.address), automated: isAutomated(detail), thread };
}

export interface AttachmentText {
  filename: string;
  text: string;
  source: 'message' | 'upload';
}

/**
 * Attachment texts for AI: explicit `attachmentIds` of the message (or, when undefined and the user allows it,
 * every regular attachment), plus composer uploads. Texts are trimmed to ~4k chars each.
 */
export async function loadAttachmentTexts(
  userId: string,
  detail: MessageDetail | null,
  attachmentIds: string[] | undefined,
  uploadIds: string[] | undefined,
): Promise<AttachmentText[]> {
  const settings = getSettings(userId);
  const out: AttachmentText[] = [];
  if (detail) {
    let ids = attachmentIds;
    if (ids === undefined && settings.ai.includeAttachments) {
      ids = detail.attachments
        .filter((a) => !a.inline && a.size <= 15 * 1024 * 1024 && !['image', 'audio', 'video', 'unsupported'].includes(detectKind(a.filename, a.contentType)))
        .slice(0, 4)
        .map((a) => a.id);
    }
    const valid = (ids ?? []).filter((id) => detail.attachments.some((a) => a.id === id)).slice(0, 6);
    // One at a time, with a shared deadline: office parsers can use far more memory than the file's size suggests,
    // and extracting several at once multiplied that. The race only stops us waiting — the work itself carries on —
    // so running them sequentially is what actually bounds the peak.
    const deadline = Date.now() + 30_000;
    for (const id of valid) {
      if (Date.now() >= deadline) break;
      const r = await Promise.race([
        getAttachmentTextSafe(userId, detail.id, id),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), Math.max(1_000, deadline - Date.now())).unref()),
      ]);
      if (r && r.text.trim()) out.push({ filename: r.filename, text: trimAttachmentText(r.text, 4000), source: 'message' });
    }
  }
  for (const id of (uploadIds ?? []).slice(0, 6)) {
    const r = await getUploadText(userId, id);
    if (r && r.text.trim()) out.push({ filename: r.filename, text: trimAttachmentText(r.text, 4000), source: 'upload' });
  }
  return out;
}

/** First name the user signs with: account display name, else the user's profile name. */
export function userFirstName(userId: string, accountId?: string | null): string {
  const account = accountId ? getAccount(userId, accountId) : null;
  const fromAccount = account && account.displayName && !account.displayName.includes('@') ? firstName(account.displayName) : '';
  if (fromAccount) return fromAccount;
  const user = getUser(userId);
  return user ? firstName(user.name, user.email) : '';
}

export function accountDisplayName(userId: string, accountId?: string | null): string {
  const account = accountId ? getAccount(userId, accountId) : null;
  if (account?.displayName) return account.displayName;
  return getUser(userId)?.name ?? '';
}
