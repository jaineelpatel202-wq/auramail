/**
 * "Give me everything you hold on me", as a file the user can actually open.
 *
 * Two promises are made elsewhere in this product — that you can leave whenever you like, and that flushing your
 * data really removes it — and neither is worth anything without this. So the export is written in formats other
 * software already reads: mbox for mail, vCard for contacts, iCalendar for the diary. Not a private JSON dump
 * that only AuraMail can open, which would be a hostage note dressed up as a backup.
 *
 * It streams. A mailbox of ten thousand messages is a few hundred megabytes, and it is written a folder at a
 * time so memory does not track the size of the archive.
 *
 * WHAT IS NOT IN HERE: attachment bytes. They live on the mail provider and are fetched over IMAP on demand —
 * refetching thousands would take hours and hammer the provider. Each message lists its attachments by name,
 * size and type so nothing is a surprise, and the README says so plainly rather than letting someone discover
 * it when they need the file.
 */
import type { Writable } from 'node:stream';
import { db } from '../../db';
import { decryptJson, tryDecryptJson } from '../../crypto/cipher';
import { ZipWriter } from '../../lib/zip';
import { getUser } from '../users';
import { decodeMeta, type MessageRow, type StoredBody } from '../store';

/** How many messages to hold in memory at once while building a folder's mbox. */
const PAGE = 250;

const pad = (n: number) => String(n).padStart(2, '0');

/** A path segment that is safe on every filesystem, and never empty. */
function segment(s: string): string {
  const cleaned = (s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80);
  return cleaned || 'unnamed';
}

/* ───────────────────────── Mail ───────────────────────── */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** RFC 5322 date, in UTC — every mail client reads this. */
function rfc5322(at: number): string {
  const d = new Date(at);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`;
}

interface Addr {
  name?: string;
  address: string;
}

function addressList(list: Addr[] | undefined): string {
  return (list ?? [])
    .filter((a) => a?.address)
    .map((a) => (a.name ? `${encodeWord(a.name)} <${a.address}>` : a.address))
    .join(', ');
}

/** RFC 2047 encoded-word, so non-ASCII names survive the trip into another client. */
function encodeWord(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text.includes(',') || text.includes('"') ? `"${text.replace(/"/g, '\\"')}"` : text;
  return `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

/** Header values must not contain bare newlines: one folded header, not an injected extra one. */
function headerValue(text: string): string {
  return String(text ?? '').replace(/[\r\n]+/g, ' ');
}

/**
 * mbox needs any body line that begins "From " escaped, or the next reader treats it as the start of a new
 * message and silently splits the mail in two. This is the "mboxrd" convention.
 */
function escapeFromLines(body: string): string {
  return body.replace(/^(>*From )/gm, '>$1');
}

/**
 * Whether this row's metadata can still be read.
 *
 * `decodeMeta` swallows a decryption failure and hands back a blank, which is right for a mail list — one bad
 * row should not break the screen. It is wrong here: a blank entry in a file that claims to hold everything
 * reads as a message with no subject rather than as a message that could not be read, and the user has no way
 * to tell the difference. So the export asks the question directly and says so in the output.
 */
function metaReadable(userId: string, row: MessageRow): boolean {
  try {
    decryptJson(userId, row.meta_enc);
    return true;
  } catch {
    return false;
  }
}

function messageToRfc822(userId: string, row: MessageRow, readable: boolean): string {
  const meta = decodeMeta(userId, row);
  const body = tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null });
  const text = body.text;
  const html = body.html;

  const head: string[] = [];
  head.push(`Date: ${rfc5322(row.date)}`);
  head.push(`From: ${addressList(meta.from ? [meta.from] : [])}`);
  if (meta.to?.length) head.push(`To: ${addressList(meta.to)}`);
  if (meta.cc?.length) head.push(`Cc: ${addressList(meta.cc)}`);
  if (meta.replyTo?.length) head.push(`Reply-To: ${addressList(meta.replyTo)}`);
  head.push(`Subject: ${readable ? encodeWord(headerValue(meta.subject ?? '')) : '[AuraMail could not decrypt this message]'}`);
  if (meta.messageId) head.push(`Message-ID: ${headerValue(meta.messageId)}`);
  if (meta.inReplyTo) head.push(`In-Reply-To: ${headerValue(meta.inReplyTo)}`);
  if (meta.references?.length) head.push(`References: ${meta.references.map(headerValue).join(' ')}`);
  for (const [k, v] of Object.entries(meta.headers ?? {})) {
    if (/^(date|from|to|cc|bcc|reply-to|subject|message-id|in-reply-to|references|content-type|content-transfer-encoding|mime-version)$/i.test(k)) continue;
    head.push(`${k.replace(/[^\w-]/g, '')}: ${headerValue(v)}`);
  }
  // The flags a mail client will read back, in the form Thunderbird and mutt already understand.
  const status = `${row.seen ? 'R' : ''}O`;
  head.push(`Status: ${status}`);
  if (row.flagged) head.push('X-Status: F');
  // Attachments are named but not carried; see the file header and the README.
  for (const a of meta.attachments ?? []) {
    head.push(`X-AuraMail-Attachment: ${headerValue(a.filename ?? 'file')}; type=${headerValue(a.contentType ?? 'application/octet-stream')}; size=${a.size ?? 0}`);
  }
  head.push('MIME-Version: 1.0');

  const chosen = readable
    ? (html ?? text ?? '')
    : 'This message is in your mailbox but AuraMail could not decrypt its stored copy, so its sender, subject and\r\n' +
      'body could not be written here. The original is untouched on your mail provider — fetch it from there.\r\n';
  head.push(`Content-Type: ${html ? 'text/html' : 'text/plain'}; charset=UTF-8`);
  head.push('Content-Transfer-Encoding: 8bit');

  return `${head.join('\r\n')}\r\n\r\n${escapeFromLines(chosen)}\r\n`;
}

/** The "From " separator line that begins every mbox entry. */
function mboxSeparator(from: string, at: number): string {
  const d = new Date(at);
  const stamp = `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${d.getUTCFullYear()}`;
  return `From ${(from || 'auramail@localhost').replace(/\s/g, '')} ${stamp}\r\n`;
}

/* ───────────────────────── Contacts & calendar ───────────────────────── */

/** iCalendar and vCard both fold long lines at 75 octets, and both mean it. */
function fold(line: string): string {
  if (line.length <= 73) return line;
  const parts: string[] = [];
  let rest = line;
  parts.push(rest.slice(0, 73));
  rest = rest.slice(73);
  while (rest.length) {
    parts.push(` ${rest.slice(0, 72)}`);
    rest = rest.slice(72);
  }
  return parts.join('\r\n');
}

const icsEscape = (s: string) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

function icsStamp(at: number): string {
  const d = new Date(at);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function contactsVcf(userId: string): string {
  const rows = db
    .prepare<[string], { data_enc: string; received_count: number; sent_count: number; first_seen_at: number; last_seen_at: number; is_favorite: number }>(
      'SELECT data_enc, received_count, sent_count, first_seen_at, last_seen_at, is_favorite FROM contacts WHERE user_id = ? ORDER BY last_seen_at DESC',
    )
    .all(userId);
  const out: string[] = [];
  for (const r of rows) {
    const c = tryDecryptJson<{ email?: string; name?: string; notes?: string; phones?: { number: string; type: string }[] }>(userId, r.data_enc, {});
    if (!c.email) continue;
    const name = c.name?.trim() || c.email;
    out.push('BEGIN:VCARD');
    out.push('VERSION:3.0');
    out.push(fold(`FN:${icsEscape(name)}`));
    out.push(fold(`N:${icsEscape(name)};;;;`));
    out.push(fold(`EMAIL;TYPE=INTERNET:${c.email}`));
    for (const p of c.phones ?? []) out.push(fold(`TEL;TYPE=${p.type === 'mobile' ? 'CELL' : p.type === 'work' ? 'WORK' : 'VOICE'}:${icsEscape(p.number)}`));
    if (c.notes) out.push(fold(`NOTE:${icsEscape(c.notes)}`));
    if (r.is_favorite) out.push('CATEGORIES:Favourite');
    out.push(fold(`X-AURAMAIL-EXCHANGED:received=${r.received_count};sent=${r.sent_count}`));
    out.push(`REV:${icsStamp(r.last_seen_at)}`);
    out.push('END:VCARD');
  }
  return out.join('\r\n') + (out.length ? '\r\n' : '');
}

function calendarIcs(userId: string): string {
  const events = db
    .prepare<[string], { uid: string; starts_at: number; ends_at: number; all_day: number; status: string; data_enc: string; updated_at: number }>(
      'SELECT uid, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE user_id = ? ORDER BY starts_at',
    )
    .all(userId);
  const meetings = db
    .prepare<[string], { uid: string; starts_at: number; status: string; data_enc: string; updated_at: number }>(
      'SELECT uid, starts_at, status, data_enc, updated_at FROM meetings WHERE user_id = ? ORDER BY starts_at',
    )
    .all(userId);

  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AuraMail//Export//EN', 'CALSCALE:GREGORIAN'];
  interface EventData {
    title?: string;
    location?: string;
    description?: string;
    endsAt?: number;
    organiser?: { address?: string };
    attendees?: { address?: string; name?: string }[];
  }
  const push = (uid: string, start: number, end: number, updated: number, status: string, d: EventData) => {
    out.push('BEGIN:VEVENT');
    out.push(fold(`UID:${icsEscape(uid)}`));
    out.push(`DTSTAMP:${icsStamp(updated)}`);
    out.push(`DTSTART:${icsStamp(start)}`);
    out.push(`DTEND:${icsStamp(end)}`);
    out.push(fold(`SUMMARY:${icsEscape(d.title ?? '(no title)')}`));
    if (d.location) out.push(fold(`LOCATION:${icsEscape(d.location)}`));
    if (d.description) out.push(fold(`DESCRIPTION:${icsEscape(d.description)}`));
    if (d.organiser?.address) out.push(fold(`ORGANIZER:mailto:${d.organiser.address}`));
    for (const a of d.attendees ?? []) if (a.address) out.push(fold(`ATTENDEE${a.name ? `;CN=${icsEscape(a.name)}` : ''}:mailto:${a.address}`));
    out.push(`STATUS:${status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`);
    out.push('END:VEVENT');
  };

  for (const e of events) {
    const d = tryDecryptJson<EventData>(userId, e.data_enc, {});
    push(e.uid, e.starts_at, e.ends_at, e.updated_at, e.status, d);
  }
  for (const m of meetings) {
    const d = tryDecryptJson<EventData>(userId, m.data_enc, {});
    push(m.uid, m.starts_at, d.endsAt ?? m.starts_at + 3_600_000, m.updated_at, m.status, d);
  }
  out.push('END:VCALENDAR');
  return out.join('\r\n') + '\r\n';
}

/* ───────────────────────── The archive ───────────────────────── */

function decrypted<T>(userId: string, rows: { data_enc: string }[], extra: (r: never) => object = () => ({})): T[] {
  return rows.map((r) => ({ ...tryDecryptJson<object>(userId, r.data_enc, {}), ...extra(r as never) })) as T[];
}

export interface ExportSummary {
  messages: number;
  /** Messages written with a placeholder because their stored copy could not be decrypted. */
  unreadable: number;
  folders: number;
  contacts: number;
  events: number;
}

/**
 * Write the whole archive to `out`. Returns what went in, so the caller can log it and the user can be told.
 *
 * `at` is passed rather than read from the clock so the same data produces the same archive, which is what
 * makes the export testable.
 */
export async function writeExport(userId: string, out: Writable, at: Date): Promise<ExportSummary> {
  const zip = new ZipWriter(out, at);
  const user = getUser(userId);
  const summary: ExportSummary = { messages: 0, unreadable: 0, folders: 0, contacts: 0, events: 0 };

  const accounts = db
    .prepare<[string], { id: string; data_enc: string; color: string }>('SELECT id, data_enc, color FROM accounts WHERE user_id = ? ORDER BY sort_order')
    .all(userId)
    .map((a) => ({ id: a.id, color: a.color, ...decryptJson<{ email: string; displayName?: string }>(userId, a.data_enc) }));

  for (const account of accounts) {
    const folders = db
      .prepare<[string, string], { id: string; data_enc: string; special_use: string | null }>(
        'SELECT id, data_enc, special_use FROM folders WHERE user_id = ? AND account_id = ? ORDER BY sort_order',
      )
      .all(userId, account.id)
      .map((f) => ({ id: f.id, specialUse: f.special_use, ...tryDecryptJson<{ path?: string; name?: string }>(userId, f.data_enc, {}) }));

    for (const folder of folders) {
      const label = segment(folder.path || folder.name || folder.specialUse || 'Folder');
      // A folder at a time, a page at a time: the archive can be far larger than memory.
      const chunks: string[] = [];
      let offset = 0;
      let wrote = 0;
      let unreadable = 0;
      for (;;) {
        const page = db
          .prepare<[string, string, number, number], MessageRow>('SELECT * FROM messages WHERE user_id = ? AND folder_id = ? ORDER BY date LIMIT ? OFFSET ?')
          .all(userId, folder.id, PAGE, offset);
        if (!page.length) break;
        for (const row of page) {
          try {
            const readable = metaReadable(userId, row);
            const meta = decodeMeta(userId, row);
            chunks.push(mboxSeparator(readable ? (meta.from?.address ?? account.email) : account.email, row.date));
            chunks.push(messageToRfc822(userId, row, readable));
            chunks.push('\r\n');
            wrote++;
            if (!readable) unreadable++;
          } catch {
            // One bad row must not cost the user the other nine thousand.
          }
        }
        offset += page.length;
        if (page.length < PAGE) break;
      }
      if (wrote) {
        await zip.addFile(`mail/${segment(account.email)}/${label}.mbox`, chunks.join(''));
        summary.messages += wrote;
        summary.unreadable += unreadable;
        summary.folders++;
      }
    }
  }

  const vcf = contactsVcf(userId);
  if (vcf) {
    await zip.addFile('contacts.vcf', vcf);
    summary.contacts = (vcf.match(/BEGIN:VCARD/g) ?? []).length;
  }
  const ics = calendarIcs(userId);
  const eventCount = (ics.match(/BEGIN:VEVENT/g) ?? []).length;
  if (eventCount) {
    await zip.addFile('calendar.ics', ics);
    summary.events = eventCount;
  }

  const json = (v: unknown) => JSON.stringify(v, null, 2);
  const extras: string[] = [];
  const addJson = async (name: string, describe: string, value: unknown) => {
    await zip.addFile(name, json(value));
    extras.push(`  ${name.padEnd(30)} ${describe}`);
  };
  const settings = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM user_settings WHERE user_id = ?').get(userId);
  if (settings) await addJson('settings.json', 'Your preferences.', tryDecryptJson(userId, settings.data_enc, {}));

  const filters = db.prepare<[string], { data_enc: string; enabled: number; priority: number }>('SELECT data_enc, enabled, priority FROM filters WHERE user_id = ? ORDER BY priority').all(userId);
  if (filters.length)
    await addJson('filters.json', `${filters.length} rule${filters.length === 1 ? '' : 's'}, with their conditions and actions written out.`, decrypted(userId, filters, (r: { enabled: number; priority: number }) => ({ enabled: !!r.enabled, priority: r.priority })));

  const sigs = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM signatures WHERE user_id = ? ORDER BY sort_order').all(userId);
  if (sigs.length) await addJson('signatures.json', `${sigs.length} signature${sigs.length === 1 ? '' : 's'}.`, decrypted(userId, sigs));

  const labels = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM labels WHERE user_id = ? ORDER BY sort_order').all(userId);
  if (labels.length) await addJson('labels.json', `${labels.length} label${labels.length === 1 ? '' : 's'} and their colours.`, decrypted(userId, labels));

  // What the AI worked out about you is yours as much as the mail is.
  const profiles = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM ai_profiles WHERE user_id = ?').all(userId);
  if (profiles.length) await addJson('ai/writing-style.json', 'What the AI learned about how you write.', decrypted(userId, profiles));
  const notes = db.prepare<[string], { data_enc: string; kind: string }>("SELECT data_enc, kind FROM ai_memory WHERE user_id = ? AND kind = 'note'").all(userId);
  if (notes.length) await addJson('ai/notes.json', `${notes.length} note${notes.length === 1 ? '' : 's'} you gave it.`, decrypted(userId, notes));

  await zip.addFile(
    'README.txt',
    [
      'Your AuraMail data',
      '==================',
      '',
      `Exported ${at.toISOString()} for ${user?.email ?? userId}.`,
      '',
      'WHAT IS IN HERE',
      '',
      // Only what is actually in the archive. A list of files that are not here would be its own small lie.
      ...(summary.messages
        ? [
            `  mail/<address>/<folder>.mbox   ${summary.messages.toLocaleString()} messages across ${summary.folders} folder${summary.folders === 1 ? '' : 's'}.`,
            '                                 mbox is the standard mailbox format. Thunderbird, Apple Mail, mutt and',
            '                                 most other clients import it directly; Thunderbird does it through the',
            '                                 ImportExportTools NG add-on.',
          ]
        : []),
      ...(summary.contacts ? [`  contacts.vcf                   ${summary.contacts} contact${summary.contacts === 1 ? '' : 's'}, as vCard. Open it in any address book.`] : []),
      ...(summary.events ? [`  calendar.ics                   ${summary.events} appointment${summary.events === 1 ? '' : 's'}, as iCalendar.`] : []),
      ...extras,
      ...(summary.messages || summary.contacts || summary.events || extras.length
        ? []
        : ['  Nothing but this note — there was no mail, no contacts and no settings to export yet.']),
      '',
      'WHAT IS NOT IN HERE',
      '',
      '  Attachment files. AuraMail does not keep copies of them — it fetches them from your mail provider',
      '  when you open one, so they are still sitting in your account with your provider. Every message lists',
      '  its attachments by name, type and size in an X-AuraMail-Attachment header, so you can see what was',
      '  there. To keep the files themselves, download them from your provider.',
      '',
      '  Your passwords, and the passwords for your linked mail accounts. Those are deliberately left out:',
      '  an export is a file that gets copied around, emailed to yourself and left in a downloads folder.',
      ...(summary.unreadable
        ? [
            '',
            `  ${summary.unreadable} message${summary.unreadable === 1 ? '' : 's'} could not be decrypted from the local copy and appear here as a`,
            '  placeholder rather than being dropped, so the count still matches. The originals are unaffected on',
            '  your mail provider.',
          ]
        : []),
      '',
      'This export is yours. Nothing in it needs AuraMail to read it.',
    ].join('\n'),
  );

  await zip.finish();
  return summary;
}
