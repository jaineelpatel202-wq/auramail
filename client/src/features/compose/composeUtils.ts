import DOMPurify, { type Config } from 'dompurify';
import { format } from 'date-fns';
import type { Address, AttachmentMeta, ComposeMode, MessageDetail, Signature } from '@shared/types';
import { attachmentUrl } from '@/lib/api';

/* ───────── Limits ───────── */

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const TOTAL_WARN_BYTES = 25 * 1024 * 1024;
export const INLINE_IMAGE_MAX_BYTES = 1024 * 1024;

/* ───────── Editor markers ───────── */

export const SIG_ATTR = 'data-aura-signature';
export const QUOTE_ATTR = 'data-aura-quote';
export const SIG_SELECTOR = `[${SIG_ATTR}]`;
export const QUOTE_SELECTOR = `[${QUOTE_ATTR}]`;
const ROOT_ATTR = 'data-aura-root';
export const REMOTE_SRC_ATTR = 'data-aura-remote-src';
export const CID_ATTR = 'data-aura-cid';

/* ───────── Sanitizing ───────── */

// A private DOMPurify instance so our hooks never interfere with other features.
const purify = typeof window !== 'undefined' ? DOMPurify(window) : null;

purify?.addHook('afterSanitizeAttributes', (node) => {
  const el = node as Element;
  if (typeof el.getAttribute !== 'function') return;
  const style = el.getAttribute('style');
  // Positioned content inside the composer could overlay the app UI — strip it.
  if (style && /position|z-index/i.test(style)) {
    const cleaned = style
      .split(';')
      .filter((decl) => !/^\s*(position|z-index)\s*:/i.test(decl))
      .join(';');
    if (cleaned.trim()) el.setAttribute('style', cleaned);
    else el.removeAttribute('style');
  }
  if (el.tagName === 'A' && el.getAttribute('href')) {
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer');
  }
});

const SANITIZE_CONFIG: Config = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: [
    'style', 'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select',
    'option', 'link', 'meta', 'base', 'title', 'head', 'noscript', 'template', 'audio', 'video', 'source', 'track', 'dialog',
  ],
  // Classes/ids from foreign HTML could collide with the app's own CSS (e.g. "fixed", "hidden").
  FORBID_ATTR: ['class', 'id', 'contenteditable', 'autofocus', 'tabindex', 'srcset', 'draggable', 'popover'],
  ADD_ATTR: ['target'],
  ALLOW_DATA_ATTR: true,
};

/** Sanitize arbitrary HTML for the composer (keeps inline styles, tables, images, data: images). */
export function sanitizeHtml(html: string): string {
  if (!purify) return '';
  return purify.sanitize(html, SANITIZE_CONFIG);
}

/** Sanitize HTML from an external source and strip any of our own marker attributes it may carry. */
export function sanitizeExternalHtml(html: string): string {
  const clean = sanitizeHtml(html);
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) if (attr.name.startsWith('data-aura')) el.removeAttribute(attr.name);
  });
  return tpl.innerHTML;
}

export function htmlHasStyleBlocks(html: string): boolean {
  return /<style[\s>]/i.test(html);
}

/* ───────── Text ⇄ HTML ───────── */

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Plain text → editor-friendly HTML (one div per line, empty lines preserved). */
export function textToHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.map((l) => (l.trim() ? `<div>${escapeHtml(l)}</div>` : '<div><br></div>')).join('');
}

export function looksLikeHtml(s: string): boolean {
  return /<([a-z][a-z0-9]*)(\s[^>]*)?\/?>/i.test(s);
}

export function htmlToPlainText(html: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const div = document.createElement('div');
  div.appendChild(tpl.content.cloneNode(true));
  return (div.textContent ?? '').replace(/ /g, ' ').trim();
}

/* ───────── Addresses & subjects ───────── */

export function addressKey(a: Address): string {
  return a.address.trim().toLowerCase();
}

export function dedupeAddresses(list: Address[], exclude: Set<string> = new Set()): Address[] {
  const seen = new Set(exclude);
  const out: Address[] = [];
  for (const a of list) {
    const k = addressKey(a);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ name: a.name ?? '', address: a.address.trim() });
  }
  return out;
}

export function formatAddressText(a: Address): string {
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

export function prefixSubject(subject: string, mode: ComposeMode): string {
  const s = (subject ?? '').trim();
  if (mode === 'reply' || mode === 'replyAll') return /^(re|aw|sv|antw)\s*:/i.test(s) ? s : `Re: ${s}`;
  if (mode === 'forward') return /^(fwd?|fw|wg|tr)\s*:/i.test(s) ? s : `Fwd: ${s}`;
  return s;
}

export function buildReplyRecipients(message: MessageDetail, mode: ComposeMode, ownEmails: Set<string>): { to: Address[]; cc: Address[] } {
  if (mode !== 'reply' && mode !== 'replyAll') return { to: [], cc: [] };
  const fromIsMe = ownEmails.has(addressKey(message.from));
  const primary = fromIsMe ? message.to : message.replyTo?.length ? message.replyTo : [message.from];
  if (mode === 'reply') {
    const to = dedupeAddresses(primary, fromIsMe ? new Set() : ownEmails);
    return { to: to.length ? to : dedupeAddresses(primary), cc: [] };
  }
  const to = dedupeAddresses([...primary, ...(fromIsMe ? [] : message.to)], ownEmails);
  const cc = dedupeAddresses(message.cc ?? [], new Set([...ownEmails, ...to.map(addressKey)]));
  return { to: to.length ? to : dedupeAddresses(primary), cc };
}

/* ───────── Quoting ───────── */

function addressHtml(a: Address): string {
  return a.name ? `${escapeHtml(a.name)} &lt;${escapeHtml(a.address)}&gt;` : escapeHtml(a.address);
}

function originalBodyHtml(message: MessageDetail): string {
  if (message.html) return sanitizeExternalHtml(message.html);
  if (message.text) return `<div style="white-space:pre-wrap">${escapeHtml(message.text)}</div>`;
  return '';
}

/** Rewrites cid: images to viewable URLs and (optionally) hides remote images. Reversed by serializeEditorHtml. */
function prepareQuotedImages(html: string, message: MessageDetail, blockRemote: boolean): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const byCid = new Map<string, AttachmentMeta>();
  for (const a of message.attachments ?? []) if (a.contentId) byCid.set(a.contentId.replace(/^<|>$/g, ''), a);
  tpl.content.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') ?? '';
    if (src.toLowerCase().startsWith('cid:')) {
      const cid = src.slice(4).replace(/^<|>$/g, '');
      const att = byCid.get(cid);
      if (att) {
        img.setAttribute(CID_ATTR, cid);
        img.setAttribute('src', attachmentUrl(message.id, att.id));
      }
    } else if (blockRemote && /^https?:/i.test(src)) {
      img.setAttribute(REMOTE_SRC_ATTR, src);
      img.removeAttribute('src');
    }
  });
  return tpl.innerHTML;
}

export function buildQuoteHtml(message: MessageDetail, mode: ComposeMode, blockRemoteImages: boolean): string {
  const body = prepareQuotedImages(originalBodyHtml(message), message, blockRemoteImages);
  const date = format(new Date(message.date), "EEE, d MMM yyyy 'at' HH:mm");
  if (mode === 'forward') {
    const rows = [
      `<div>---------- Forwarded message ---------</div>`,
      `<div>From: ${addressHtml(message.from)}</div>`,
      `<div>Date: ${escapeHtml(date)}</div>`,
      `<div>Subject: ${escapeHtml(message.subject || '(no subject)')}</div>`,
      message.to?.length ? `<div>To: ${message.to.map(addressHtml).join(', ')}</div>` : '',
      message.cc?.length ? `<div>Cc: ${message.cc.map(addressHtml).join(', ')}</div>` : '',
    ].join('');
    return `<div ${QUOTE_ATTR}="forward"><div style="color:#4b5260">${rows}</div><div><br></div><div>${body}</div></div>`;
  }
  return (
    `<div ${QUOTE_ATTR}="reply">` +
    `<div style="color:#4b5260">On ${escapeHtml(date)}, ${addressHtml(message.from)} wrote:</div>` +
    `<blockquote style="margin:4px 0 0 0.8ex;border-left:2px solid #c9ced8;padding-left:1.2ex">${body}</blockquote>` +
    `</div>`
  );
}

/** Hide remote images inside quoted text of HTML being restored (e.g. after Undo send). */
export function hideRemoteImagesInQuote(html: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll(`${QUOTE_SELECTOR} img`).forEach((img) => {
    const src = img.getAttribute('src') ?? '';
    if (/^https?:/i.test(src)) {
      img.setAttribute(REMOTE_SRC_ATTR, src);
      img.removeAttribute('src');
    }
  });
  return tpl.innerHTML;
}

/* ───────── Signatures ───────── */

export function signaturesForAccount(sigs: Signature[], accountId: string | null | undefined): Signature[] {
  return sigs.filter((s) => s.accountId === null || s.accountId === accountId);
}

export function pickDefaultSignature(sigs: Signature[] | undefined, accountId: string | null | undefined, kind: 'new' | 'reply'): Signature | null {
  if (!sigs?.length) return null;
  const flag = (s: Signature) => (kind === 'new' ? s.isDefaultNew : s.isDefaultReply);
  return sigs.find((s) => s.accountId && s.accountId === accountId && flag(s)) ?? sigs.find((s) => s.accountId === null && flag(s)) ?? null;
}

export function signatureWrapperHtml(sig: Signature): string {
  return `<div ${SIG_ATTR}="${escapeHtml(sig.id)}">${sanitizeHtml(sig.html)}</div>`;
}

/* ───────── Outgoing HTML ───────── */

const OUTGOING_STYLE =
  "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:14px;line-height:1.5";

export function wrapOutgoingHtml(inner: string): string {
  return `<div ${ROOT_ATTR}="1" style="${OUTGOING_STYLE}">${inner}</div>`;
}

export function unwrapOutgoingHtml(html: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html ?? '';
  const kids = Array.from(tpl.content.childNodes).filter((n) => !(n.nodeType === Node.TEXT_NODE && !n.textContent?.trim()));
  if (kids.length === 1 && kids[0] instanceof HTMLElement && kids[0].hasAttribute(ROOT_ATTR)) return kids[0].innerHTML;
  return tpl.innerHTML;
}

/* ───────── Files ───────── */

export type FileKind = 'image' | 'pdf' | 'sheet' | 'doc' | 'text' | 'archive' | 'media' | 'other';

export function fileKind(contentType: string, filename: string): FileKind {
  const ct = (contentType || '').toLowerCase();
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ct.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'avif'].includes(ext)) return 'image';
  if (ct === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (ct.includes('spreadsheet') || ct.includes('excel') || ct === 'text/csv' || ['csv', 'xlsx', 'xls', 'numbers', 'tsv'].includes(ext)) return 'sheet';
  if (ct.includes('word') || ct.includes('document') || ['doc', 'docx', 'rtf', 'odt', 'pages'].includes(ext)) return 'doc';
  if (ct.startsWith('text/') || ct.includes('json') || ct.includes('xml') || ['txt', 'md', 'json', 'log', 'xml', 'yaml', 'yml', 'ics'].includes(ext)) return 'text';
  if (ct.includes('zip') || ct.includes('compressed') || ['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return 'archive';
  if (ct.startsWith('video/') || ct.startsWith('audio/')) return 'media';
  return 'other';
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('Could not read file'));
    r.readAsDataURL(file);
  });
}

/** Minimal CSV parser (quotes, escaped quotes, commas/semicolons/tabs). */
export function parseCsv(text: string, maxRows = 500): string[][] {
  const firstLine = text.split('\n', 1)[0] ?? '';
  const delim = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) return rows;
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/* ───────── Links ───────── */

export function normalizeUrl(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  if (/^(javascript|data|vbscript):/i.test(v)) return null;
  if (/^(https?|mailto|tel):/i.test(v)) return v;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(v)) return `https://${v}`;
  return null;
}

/* ───────── Tiny emitter ───────── */

export interface Emitter<T> {
  on: (fn: (value: T) => void) => () => void;
  emit: (value: T) => void;
}

export function createEmitter<T = void>(): Emitter<T> {
  const fns = new Set<(value: T) => void>();
  return {
    on: (fn) => {
      fns.add(fn);
      return () => {
        fns.delete(fn);
      };
    },
    emit: (value) => fns.forEach((fn) => fn(value)),
  };
}

export function composeTitle(mode: ComposeMode): string {
  switch (mode) {
    case 'reply':
      return 'Reply';
    case 'replyAll':
      return 'Reply all';
    case 'forward':
      return 'Forward';
    default:
      return 'New message';
  }
}

export function reduceMotionEnabled(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('reduce-motion') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
