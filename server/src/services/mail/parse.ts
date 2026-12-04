/**
 * OWNER: Agent A — RFC822 → StoredMeta/StoredBody (parse, sanitize, snippet, attachment ids, cid rewriting).
 */
import { simpleParser, type AddressObject, type Attachment, type ParsedMail } from 'mailparser';
import sanitizeHtml from 'sanitize-html';
import { convert as htmlToText } from 'html-to-text';
import type { Address, AttachmentMeta, PgpState } from '@shared/types';
import type { StoredBody, StoredMeta } from '../store';
import { decryptIncoming } from '../pgp';

export const SELECTED_HEADERS = [
  'list-unsubscribe',
  'list-unsubscribe-post',
  'list-id',
  'list-post',
  'authentication-results',
  'arc-authentication-results',
  'received-spf',
  'x-mailer',
  'x-auramail-diverted',
  'content-type',
  'precedence',
  'auto-submitted',
  'return-path',
  'reply-to',
  'x-spam-flag',
  'x-spam-status',
  'importance',
  'priority',
  'x-priority',
  'x-msmail-priority',
  'disposition-notification-to',
];

export interface ParsedMessage {
  meta: StoredMeta;
  body: StoredBody;
  /** Plain text (from text part, or derived from html) — for classification/indexing */
  text: string;
  date: number | null;
  isEncrypted: boolean;
  attachments: Attachment[];
}

/* ───────── addresses ───────── */

function flattenAddresses(obj: AddressObject | AddressObject[] | undefined): Address[] {
  if (!obj) return [];
  const list = Array.isArray(obj) ? obj : [obj];
  const out: Address[] = [];
  const push = (name: string | undefined, address: string | undefined) => {
    const addr = (address ?? '').trim();
    if (!addr && !name) return;
    out.push({ name: (name ?? '').trim(), address: addr });
  };
  for (const o of list) {
    for (const v of o.value ?? []) {
      if (v.group?.length) for (const g of v.group) push(g.name, g.address);
      else push(v.name, v.address);
    }
  }
  return out;
}

/* ───────── headers ───────── */

function selectedHeaders(parsed: Pick<ParsedMail, 'headerLines'>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key, line } of parsed.headerLines ?? []) {
    const k = key.toLowerCase();
    if (!SELECTED_HEADERS.includes(k)) continue;
    const idx = line.indexOf(':');
    const value = (idx >= 0 ? line.slice(idx + 1) : line).replace(/\r?\n[ \t]+/g, ' ').trim();
    if (!value) continue;
    out[k] = out[k] ? `${out[k]}, ${value}`.slice(0, 4000) : value.slice(0, 4000);
  }
  return out;
}

function toRefs(refs: string | string[] | undefined): string[] {
  if (!refs) return [];
  const list = Array.isArray(refs) ? refs : refs.split(/\s+/);
  return [...new Set(list.map((r) => r.trim()).filter(Boolean))].slice(-50);
}

/* ───────── html ───────── */

const ALLOWED_TAGS = [
  ...sanitizeHtml.defaults.allowedTags,
  'img', 'font', 'center', 'span', 'div', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'col', 'colgroup',
  'style', 'u', 's', 'strike', 'sub', 'sup', 'small', 'big', 'hr', 'br', 'pre', 'code', 'blockquote', 'section', 'article',
  'header', 'footer', 'main', 'nav', 'figure', 'figcaption', 'picture', 'map', 'area', 'del', 'ins', 'mark', 'abbr', 'address',
  'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'wbr',
];

const COMMON_ATTRS = ['style', 'class', 'id', 'align', 'valign', 'width', 'height', 'bgcolor', 'background', 'dir', 'lang', 'title', 'role', 'aria-label', 'aria-hidden'];

const BAD_CSS = /expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:|-moz-binding|@import/gi;

/** Remove legacy script vectors from CSS until none remain (a removal must not assemble a new one). */
function scrubCss(css: string): string {
  let prev: string;
  do {
    prev = css;
    css = css.replace(BAD_CSS, '');
  } while (css !== prev);
  return css;
}

export function sanitizeEmailHtml(html: string): string {
  const clean = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowVulnerableTags: true, // <style> is needed for real-world email layouts; rendered in a script-less sandboxed iframe + DOMPurify
    disallowedTagsMode: 'discard',
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'xml', 'object', 'applet', 'iframe', 'frameset', 'svg', 'math'],
    allowedAttributes: {
      '*': COMMON_ATTRS,
      a: ['href', 'name', 'target', 'rel', ...COMMON_ATTRS],
      img: ['src', 'alt', 'border', 'hspace', 'vspace', 'usemap', 'srcset', 'sizes', 'loading', ...COMMON_ATTRS],
      table: ['border', 'cellpadding', 'cellspacing', 'frame', 'rules', 'summary', ...COMMON_ATTRS],
      td: ['colspan', 'rowspan', 'nowrap', 'headers', 'scope', 'abbr', ...COMMON_ATTRS],
      th: ['colspan', 'rowspan', 'nowrap', 'headers', 'scope', 'abbr', ...COMMON_ATTRS],
      col: ['span', ...COMMON_ATTRS],
      colgroup: ['span', ...COMMON_ATTRS],
      font: ['color', 'face', 'size', ...COMMON_ATTRS],
      ol: ['start', 'type', 'reversed', ...COMMON_ATTRS],
      ul: ['type', ...COMMON_ATTRS],
      li: ['value', 'type', ...COMMON_ATTRS],
      hr: ['size', 'noshade', 'color', ...COMMON_ATTRS],
      area: ['shape', 'coords', 'href', 'alt', 'target', ...COMMON_ATTRS],
      map: ['name', ...COMMON_ATTRS],
      blockquote: ['cite', 'type', ...COMMON_ATTRS],
      source: ['srcset', 'media', 'type'],
      style: ['type', 'media'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel', 'cid'],
    allowedSchemesByTag: { img: ['http', 'https', 'cid', 'data'] },
    allowedSchemesAppliedToAttributes: ['href', 'src', 'cite', 'background', 'srcset'],
    allowProtocolRelative: true,
    parseStyleAttributes: false,
    transformTags: {
      a: (tagName, attribs) => {
        const next = { ...attribs };
        if (next.href && !next.href.startsWith('#')) {
          next.target = '_blank';
          next.rel = 'noopener noreferrer nofollow';
        }
        if (next.style) next.style = scrubCss(next.style);
        return { tagName, attribs: next };
      },
      '*': (tagName, attribs) => {
        if (attribs.style) return { tagName, attribs: { ...attribs, style: scrubCss(attribs.style) } };
        return { tagName, attribs };
      },
    },
  });
  // <style> bodies are passed through raw by sanitize-html: scrub legacy script vectors from them too, and CSS-escape
  // "<" so the text can never close the <style> element and turn into markup.
  return clean.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs: string, css: string) => `<style${attrs}>${scrubCss(css).replace(/</g, '\\3c ')}</style>`);
}

export function htmlToPlain(html: string): string {
  try {
    return htmlToText(html, {
      wordwrap: false,
      selectors: [
        { selector: 'img', format: 'skip' },
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'style', format: 'skip' },
        { selector: 'head', format: 'skip' },
      ],
    });
  } catch {
    return html.replace(/<[^>]+>/g, ' ');
  }
}

export function makeSnippet(text: string): string {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    const l = line.trim();
    if (!l || l.startsWith('>')) continue;
    if (/^On .{4,200}wrote:$/i.test(l)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(l)) break;
    kept.push(l);
    if (kept.join(' ').length > 400) break;
  }
  const normalized = kept.join(' ').replace(/\s+/g, ' ').replace(/[\u200B-\u200D\uFEFF\u034F\u00AD]/g, '').trim();
  return normalized.length > 200 ? normalized.slice(0, 199).trimEnd() + '…' : normalized;
}

/* ───────── attachments ───────── */

export const attachmentId = (index: number) => `att-${index}`;

const normalizeCid = (cid: string) => cid.trim().replace(/^<|>$/g, '').toLowerCase();

function attachmentMetas(atts: Attachment[], html: string | null): AttachmentMeta[] {
  const htmlLower = html?.toLowerCase() ?? '';
  return atts.map((a, i) => {
    const cid = a.cid ?? (a.contentId ? normalizeCid(a.contentId) : undefined);
    const referenced = !!cid && htmlLower.includes(`cid:${cid.toLowerCase()}`);
    return {
      id: attachmentId(i),
      filename: a.filename || defaultFilename(a.contentType, i),
      contentType: (a.contentType || 'application/octet-stream').toLowerCase(),
      size: a.size ?? a.content?.length ?? 0,
      ...(cid ? { contentId: cid } : {}),
      inline: referenced,
    };
  });
}

function defaultFilename(contentType: string | undefined, index: number): string {
  const sub = (contentType ?? '').split('/')[1]?.split(/[;+]/)[0];
  const ext = sub && /^[a-z0-9.-]{1,10}$/i.test(sub) ? `.${sub === 'plain' ? 'txt' : sub}` : '';
  return `attachment-${index + 1}${ext}`;
}

/** Rewrite `cid:` references to the attachment endpoint once the stored message id is known. */
export function rewriteCidLinks(html: string | null, messageId: string, attachments: AttachmentMeta[]): string | null {
  if (!html || !/cid:/i.test(html)) return html;
  const byCid = new Map<string, AttachmentMeta>();
  for (const a of attachments) if (a.contentId) byCid.set(normalizeCid(a.contentId), a);
  if (byCid.size === 0) return html;
  return html.replace(/(\b(?:src|background)\s*=\s*)(["']?)cid:([^"'\s>]+)\2/gi, (match, prefix: string, quote: string, rawCid: string) => {
    let cid = rawCid;
    try {
      cid = decodeURIComponent(rawCid);
    } catch {
      /* keep raw */
    }
    const att = byCid.get(normalizeCid(cid));
    if (!att) return match;
    const q = quote || '"';
    return `${prefix}${q}/api/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(att.id)}?disposition=inline${q}`;
  });
}

/* ───────── main parse ───────── */

function detectPgp(parsed: ParsedMail, text: string): { isEncrypted: boolean; pgp?: { pgp: PgpState } } {
  const ct = String((parsed.headers.get('content-type') as { value?: string } | undefined)?.value ?? '').toLowerCase();
  if (ct === 'multipart/encrypted' || /-----BEGIN PGP MESSAGE-----/.test(text)) return { isEncrypted: true, pgp: { pgp: 'encrypted' } };
  if (ct === 'multipart/signed' || /-----BEGIN PGP SIGNED MESSAGE-----/.test(text)) return { isEncrypted: false, pgp: { pgp: 'signed' } };
  return { isEncrypted: false };
}

/**
 * Parse a raw message. With `userId`, OpenPGP mail is decrypted/verified first (services/pgp) so bodies,
 * attachments (and their stable ids), filters and spam scoring all see the plaintext.
 */
export async function parseMessageSource(source: Buffer | string, userId?: string): Promise<ParsedMessage> {
  const buf = typeof source === 'string' ? Buffer.from(source, 'utf8') : source;
  const pgpResult = userId
    ? await decryptIncoming(userId, buf).catch((err: Error) => {
        console.warn('[mail] PGP processing failed', err.message);
        return null;
      })
    : null;
  const parsed = await simpleParser(pgpResult?.raw ?? buf, {
    keepCidLinks: true,
    skipTextToHtml: true,
    skipImageLinks: true,
    skipTextLinks: true,
    maxHtmlLengthToParse: 5 * 1024 * 1024,
  });
  const rawHtml = typeof parsed.html === 'string' && parsed.html.trim() ? parsed.html : null;
  const html = rawHtml ? sanitizeEmailHtml(rawHtml) : null;
  const plain = parsed.text?.trim() ? parsed.text : rawHtml ? htmlToPlain(rawHtml) : '';
  const attachments = parsed.attachments ?? [];
  const metas = attachmentMetas(attachments, rawHtml);
  const pgp: { isEncrypted: boolean; pgp?: StoredMeta['pgp'] } = pgpResult
    ? {
        isEncrypted: pgpResult.state !== 'signed',
        pgp: {
          pgp: pgpResult.state,
          ...(pgpResult.signatureValid !== undefined ? { signatureValid: pgpResult.signatureValid } : {}),
          ...(pgpResult.signedBy ? { signedBy: pgpResult.signedBy } : {}),
        },
      }
    : detectPgp(parsed, plain);
  const meta: StoredMeta = {
    subject: (parsed.subject ?? '').trim(),
    from: flattenAddresses(parsed.from)[0] ?? { name: '', address: '' },
    to: flattenAddresses(parsed.to),
    cc: flattenAddresses(parsed.cc),
    bcc: flattenAddresses(parsed.bcc),
    replyTo: flattenAddresses(parsed.replyTo),
    snippet: makeSnippet(plain),
    messageId: parsed.messageId?.trim() || null,
    inReplyTo: parsed.inReplyTo?.trim().split(/\s+/)[0] || null,
    references: toRefs(parsed.references),
    attachments: metas,
    headers: selectedHeaders(parsed),
    ...(pgp.pgp ? { pgp: pgp.pgp } : {}),
  };
  const date = parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.getTime() : null;
  return {
    meta,
    body: { html, text: parsed.text ?? (rawHtml ? plain : null) },
    text: plain,
    date,
    isEncrypted: pgp.isEncrypted,
    attachments,
  };
}

/** Meta-only parse for oversized messages (header block + BODYSTRUCTURE leaves). */
export interface StructureNode {
  part?: string;
  type: string;
  parameters?: Record<string, string>;
  id?: string;
  size?: number;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  childNodes?: StructureNode[];
}

export async function parseHeadersOnly(headers: Buffer, structure: StructureNode | undefined): Promise<ParsedMessage> {
  const parsed = await simpleParser(Buffer.concat([headers, Buffer.from('\r\n\r\n')]), { skipHtmlToText: true, skipTextToHtml: true });
  const metas: AttachmentMeta[] = [];
  const walk = (node: StructureNode) => {
    if (node.childNodes?.length) {
      node.childNodes.forEach(walk);
      return;
    }
    const type = (node.type || 'application/octet-stream').toLowerCase();
    const disposition = (node.disposition ?? '').toLowerCase();
    // mailparser treats non-attachment text parts as body content, not attachments
    if ((type === 'text/plain' || type === 'text/html') && disposition !== 'attachment') return;
    const filename = node.dispositionParameters?.filename ?? node.parameters?.name ?? defaultFilename(type, metas.length);
    const cid = node.id ? normalizeCid(node.id) : undefined;
    metas.push({
      id: attachmentId(metas.length),
      filename,
      contentType: type,
      size: node.size ?? 0,
      ...(cid ? { contentId: cid } : {}),
      inline: disposition === 'inline' && !!cid,
    });
  };
  if (structure) walk(structure);
  const meta: StoredMeta = {
    subject: (parsed.subject ?? '').trim(),
    from: flattenAddresses(parsed.from)[0] ?? { name: '', address: '' },
    to: flattenAddresses(parsed.to),
    cc: flattenAddresses(parsed.cc),
    bcc: flattenAddresses(parsed.bcc),
    replyTo: flattenAddresses(parsed.replyTo),
    snippet: '(Large message — open to download)',
    messageId: parsed.messageId?.trim() || null,
    inReplyTo: parsed.inReplyTo?.trim().split(/\s+/)[0] || null,
    references: toRefs(parsed.references),
    attachments: metas,
    headers: selectedHeaders(parsed),
  };
  const date = parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.getTime() : null;
  return { meta, body: { html: null, text: null }, text: meta.subject, date, isEncrypted: false, attachments: [] };
}

/** Find an attachment of a parsed message by its stable id. */
export function findAttachment(parsed: ParsedMessage, id: string): { att: Attachment; meta: AttachmentMeta } | null {
  const idx = parsed.meta.attachments.findIndex((a) => a.id === id);
  if (idx < 0 || !parsed.attachments[idx]) return null;
  return { att: parsed.attachments[idx], meta: parsed.meta.attachments[idx] };
}
