/**
 * OWNER: Agent B. Builds the RFC 822 message for an outbox item with nodemailer's MailComposer.
 */
import crypto from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import { convert } from 'html-to-text';
import type { Address, SendRequest } from '@shared/types';
import type { AccountWithSecret } from '../accounts';
import { getAttachmentContent } from '../mail/operations';
import { readUpload } from './uploads';

/** Stored in outbox.payload_enc */
export interface OutboxPayload {
  request: SendRequest;
  /** Resolved at queue time from the related message */
  inReplyTo: string | null;
  references: string[];
  /** Stable across retries so recipients never get two different Message-IDs */
  messageId: string;
  /** Stored message id of the replied-to message (for \Answered) */
  answeredMessageId: string | null;
  /** Automatic divert (auto-forward): adds loop-protection headers */
  diverted?: boolean;
  /** Out-of-office answer */
  autoReply?: boolean;
}

/** Permanent composition problems (missing attachment…) — never retried. */
export class ComposeError extends Error {}

export function makeMessageId(senderEmail: string): string {
  const domain = (senderEmail.split('@')[1] ?? 'auramail.local').toLowerCase().replace(/[^a-z0-9.-]/g, '') || 'auramail.local';
  return `<${crypto.randomBytes(12).toString('hex')}.${Date.now().toString(36)}@${domain}>`;
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const addr = (a: Address) => ({ name: oneLine(a.name ?? ''), address: a.address.trim() });

export function htmlToPlain(html: string): string {
  return convert(html, {
    wordwrap: 100,
    selectors: [
      { selector: 'img', format: 'skip' },
      { selector: 'a', options: { hideLinkIfSameAsText: true } },
      { selector: 'style', format: 'skip' },
      { selector: 'script', format: 'skip' },
    ],
  });
}

/** Convert inline data: images into CID attachments (many clients block data URIs). */
function extractDataImages(html: string): { html: string; related: { cid: string; content: Buffer; contentType: string; filename: string }[] } {
  const related: { cid: string; content: Buffer; contentType: string; filename: string }[] = [];
  const out = html.replace(
    /(<img\b[^>]{0,2048}?\ssrc\s*=\s*["'])data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)(["'])/gi,
    (_m, prefix: string, contentType: string, data: string, quote: string) => {
      const cid = `${crypto.randomBytes(8).toString('hex')}@auramail`;
      const ext = contentType.split('/')[1]?.replace('svg+xml', 'svg').replace('jpeg', 'jpg') ?? 'img';
      related.push({ cid, content: Buffer.from(data.replace(/\s+/g, ''), 'base64'), contentType, filename: `image-${related.length + 1}.${ext}` });
      return `${prefix}cid:${cid}${quote}`;
    },
  );
  return { html: out, related };
}

export interface BuiltMessage {
  /** For SMTP (no Bcc header) */
  raw: Buffer;
  /** For the Sent copy (keeps Bcc) */
  rawWithBcc: Buffer;
  envelope: { from: string; to: string[] };
}

export async function buildMessage(userId: string, account: AccountWithSecret, payload: OutboxPayload): Promise<BuiltMessage> {
  const req = payload.request;
  const attachments: { filename: string; content: Buffer; contentType: string; cid?: string; contentDisposition?: string }[] = [];

  for (const ref of req.attachments) {
    if (ref.kind === 'upload') {
      const up = readUpload(userId, ref.uploadId);
      if (!up) throw new ComposeError('An attachment is no longer available (upload expired or deleted). Re-attach it and send again.');
      attachments.push({ filename: up.filename, content: up.content, contentType: up.contentType });
    } else {
      let file: Awaited<ReturnType<typeof getAttachmentContent>>;
      try {
        file = await getAttachmentContent(userId, ref.messageId, ref.attachmentId);
      } catch (err) {
        throw new ComposeError(`Could not load forwarded attachment: ${(err as Error).message}`);
      }
      attachments.push({ filename: oneLine(file.filename || 'attachment'), content: file.content, contentType: file.contentType || 'application/octet-stream' });
    }
  }

  const { html, related } = extractDataImages(req.html || '');
  for (const r of related) attachments.push({ ...r, contentDisposition: 'inline' });
  const text = req.text?.trim() ? req.text : htmlToPlain(html);

  const from = { name: oneLine(account.displayName || ''), address: account.email };
  const composer = new MailComposer({
    from,
    to: req.to.map(addr),
    cc: req.cc.map(addr),
    bcc: req.bcc.map(addr),
    subject: oneLine(req.subject ?? ''),
    messageId: payload.messageId,
    date: new Date(),
    inReplyTo: payload.inReplyTo ?? undefined,
    references: payload.references.length ? payload.references : undefined,
    html: html || undefined,
    text,
    attachments,
    // A calendar invitation: the text/calendar part is what makes Outlook/Gmail show Accept/Decline
    ...(req.invite
      ? { icalEvent: { method: req.invite.method, filename: 'invite.ics', content: req.invite.ics } }
      : {}),
    headers: {
      'X-Mailer': 'AuraMail',
      ...(payload.diverted ? { 'X-AuraMail-Diverted': '1', 'Auto-Submitted': 'auto-generated' } : {}),
      ...(payload.autoReply ? { 'Auto-Submitted': 'auto-replied', 'X-Auto-Response-Suppress': 'All', Precedence: 'auto_reply' } : {}),
      ...(req.importance === 'high' ? { Importance: 'High', 'X-Priority': '1 (Highest)', Priority: 'urgent' } : {}),
      ...(req.importance === 'low' ? { Importance: 'Low', 'X-Priority': '5 (Lowest)', Priority: 'non-urgent' } : {}),
      ...(req.readReceipt ? { 'Disposition-Notification-To': account.email } : {}),
    },
    disableFileAccess: true,
    disableUrlAccess: true,
    newline: 'win',
    // PGP/MIME signatures break if an MTA rewrites 8bit data or strips trailing whitespace (RFC 3156 §3/§5)
    encoding: req.sign || req.encrypt ? 'quoted-printable' : undefined,
  });
  const node = composer.compile();
  const raw = await node.build();
  node.keepBcc = true;
  const rawWithBcc = req.bcc.length ? await node.build() : raw;

  const rcpts = [...req.to, ...req.cc, ...req.bcc].map((a) => a.address.trim().toLowerCase());
  return { raw, rawWithBcc, envelope: { from: account.email, to: [...new Set(rcpts)] } };
}
