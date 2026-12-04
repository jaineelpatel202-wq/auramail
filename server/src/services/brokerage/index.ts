import {
  briefingCells,
  companyFor,
  looksLikeBriefingEmail,
  parseBriefingCells,
  readBriefingEmail,
  type Briefing,
  type BriefingResponse,
} from '@shared/brokerage';
import { HttpError } from '../../lib/http';
import { getAccount } from '../accounts';
import { extractText } from '../attachments/extract';
import { ensureMessageBody, getAttachmentContent } from '../mail/operations';
import { getMessageDetail, getMessageRow } from '../store';

/** The attachment that carries the briefing: named "… Package Briefing", else the first document that is not a picture. */
function briefingAttachment(attachments: { id: string; filename: string; contentType: string; inline?: boolean }[]) {
  const docs = attachments.filter((a) => !a.inline && !/^image\//i.test(a.contentType) && /\.(rtf|docx?|pdf|txt)$/i.test(a.filename));
  return docs.find((a) => /briefing/i.test(a.filename)) ?? docs[0] ?? null;
}

const cache = new Map<string, { at: number; value: BriefingResponse }>();
const CACHE_MS = 10 * 60_000;

/**
 * Read a council brokerage briefing: the email for the deadline and urgency, the attached Package Briefing for
 * everything else. Private like the rest of AuraMail — the attachment is read here, nothing is sent anywhere.
 */
export async function readBriefing(userId: string, messageId: string): Promise<BriefingResponse> {
  const key = `${userId}|${messageId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const row = getMessageRow(userId, messageId);
  if (!row) throw new HttpError(404, 'Message not found');
  if (!row.body_enc) await ensureMessageBody(userId, messageId).catch(() => undefined);
  const m = getMessageDetail(userId, messageId);
  if (!m) throw new HttpError(404, 'Message not found');

  const none: BriefingResponse = { messageId, isBriefing: false, source: null, briefing: null, company: null };
  if (!looksLikeBriefingEmail({ from: m.from, subject: m.subject, text: m.text, snippet: m.snippet })) return none;

  const account = getAccount(userId, m.accountId);
  const company = account ? companyFor({ email: account.email, displayName: account.displayName }) : null;
  const fromEmail = readBriefingEmail(m.subject, m.text ?? '');
  const att = briefingAttachment(m.attachments);
  let briefing: Briefing;
  if (att) {
    let text = '';
    try {
      const file = await getAttachmentContent(userId, messageId, att.id);
      text = await extractText(file.content, file.filename || att.filename, file.contentType || att.contentType);
    } catch (err) {
      console.warn('[brokerage] could not read the briefing attachment:', (err as Error).message);
    }
    const fromFile = parseBriefingCells(briefingCells(text));
    if (!text) fromFile.warnings.unshift('The briefing attachment could not be read. Fill the offer in from the attachment.');
    briefing = {
      ...fromEmail,
      ...fromFile,
      // The attachment is the authority on these; the subject line only fills in when it is silent.
      reference: fromFile.reference ?? fromEmail.reference,
      postcode: fromFile.postcode ?? fromEmail.postcode,
    };
  } else {
    briefing = { ...fromEmail, carerGender: null, calls: [], sleepIn: false, liveIn: false, warnings: ['There is no briefing attached to this email.'] };
  }
  const value: BriefingResponse = { messageId, isBriefing: true, source: att ? { attachmentId: att.id, filename: att.filename } : null, briefing, company };
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return value;
}
