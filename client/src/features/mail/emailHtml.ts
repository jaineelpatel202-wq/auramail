import createDOMPurify from 'dompurify';
import type { AttachmentMeta } from '@shared/types';
import { attachmentUrl } from '@/lib/api';

/** Isolated DOMPurify instance so our config never leaks into other features (composer etc.). */
const purifier = typeof window !== 'undefined' ? createDOMPurify(window) : null;

const FORBID_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'textarea',
  'select', 'option', 'meta', 'link', 'base', 'portal', 'noscript', 'template', 'audio', 'video', 'source', 'track',
];

const REMOTE_URL = /^\s*(https?:)?\/\//i;
const CSS_REMOTE_URL = /url\(\s*['"]?\s*(https?:)?\/\//i;

export interface PreparedBody {
  html: string;
  hasQuote: boolean;
  hasRemoteContent: boolean;
  isPlain: boolean;
  /** Attachment ids referenced inline via cid: (hidden from the chip list) */
  inlineIds: Set<string>;
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const LINKIFY = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]}])|(\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b)/g;

export function linkify(escaped: string): string {
  return escaped.replace(LINKIFY, (match, url: string | undefined, email: string | undefined) => {
    if (url) return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
    if (email) return `<a href="mailto:${email}">${email}</a>`;
    return match;
  });
}

/** Split plain text into body + quoted history (`>` lines, "On … wrote:", Original Message separators). */
function plainTextToHtml(text: string): { html: string; hasQuote: boolean } {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let quoteStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/i.test(line.trim())) {
      quoteStart = i;
      break;
    }
    if (/^>/.test(line)) {
      const tail = lines.slice(i).filter((l) => l.trim() !== '');
      if (tail.every((l) => /^>/.test(l))) {
        quoteStart = i;
        // include the attribution line(s) directly above
        let j = i - 1;
        while (j >= 0 && lines[j].trim() === '') j--;
        if (j >= 0 && /(wrote|schrieb|a écrit|escribió|scrisse):?\s*$/i.test(lines[j].trim())) {
          quoteStart = j;
          if (j - 1 >= 0 && /^On\s/i.test(lines[j - 1].trim()) && !/wrote/i.test(lines[j - 1])) quoteStart = j - 1;
        }
        break;
      }
    }
  }
  const render = (ls: string[]) => linkify(escapeHtml(ls.join('\n')));
  if (quoteStart > 0) {
    const main = lines.slice(0, quoteStart);
    if (main.join('').trim()) {
      return {
        html: `<div class="am-plain">${render(main).replace(/\s+$/, '')}</div><div class="am-plain am-plain-quote" data-am-quote>${render(lines.slice(quoteStart))}</div>`,
        hasQuote: true,
      };
    }
  }
  return { html: `<div class="am-plain">${render(lines)}</div>`, hasQuote: false };
}

const QUOTE_SELECTORS = [
  '.gmail_quote',
  '.gmail_extra',
  '.yahoo_quoted',
  '.moz-cite-prefix',
  '.protonmail_quote',
  '.zmail_extra',
  'blockquote[type="cite"]',
  'div[id^="mail-editor-reference-message"]',
  '#divRplyFwdMsg',
  '#appendonsend',
].join(',');

function markQuotes(root: HTMLElement): boolean {
  const marked: Element[] = [];
  const mark = (el: Element | null | undefined) => {
    if (!el || el.hasAttribute('data-am-quote')) return;
    el.setAttribute('data-am-quote', '');
    marked.push(el);
  };
  root.querySelectorAll(QUOTE_SELECTORS).forEach((el) => {
    if (el.parentElement?.closest('[data-am-quote]')) return;
    mark(el);
  });
  // Outlook: the reply header and everything after it is history
  for (const sel of ['#divRplyFwdMsg', '#appendonsend']) {
    const start = root.querySelector(sel);
    if (!start) continue;
    const prev = start.previousElementSibling;
    if (prev?.tagName === 'HR') mark(prev);
    for (let n = start.nextElementSibling; n; n = n.nextElementSibling) mark(n);
  }
  // Apple Mail / generic: "On … wrote:" line right before a blockquote
  root.querySelectorAll('blockquote').forEach((bq) => {
    const prev = bq.previousElementSibling;
    const text = prev?.textContent?.trim() ?? '';
    if (prev && text.length < 300 && /(wrote|schrieb|a écrit|escribió|scrisse):?$/i.test(text)) {
      mark(prev);
      if (!bq.closest('[data-am-quote]')) mark(bq);
    }
  });
  if (!marked.length) return false;
  // Never hide everything (e.g. a pure forward): require visible content outside the quotes.
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-am-quote]').forEach((el) => el.remove());
  if (!clone.textContent?.trim() && !clone.querySelector('img')) {
    marked.forEach((el) => el.removeAttribute('data-am-quote'));
    return false;
  }
  return true;
}

/** Sanitize + post-process an email body for the sandboxed iframe. */
export function prepareEmailBody(opts: { html: string | null; text: string | null; messageId: string; attachments: AttachmentMeta[] }): PreparedBody {
  const inlineIds = new Set<string>();
  if (!opts.html || !purifier) {
    const { html, hasQuote } = plainTextToHtml(opts.text ?? '');
    return { html, hasQuote, hasRemoteContent: false, isPlain: true, inlineIds };
  }

  const root = purifier.sanitize(opts.html, {
    RETURN_DOM: true,
    FORCE_BODY: true,
    WHOLE_DOCUMENT: false,
    FORBID_TAGS,
    FORBID_ATTR: ['action', 'formaction', 'ping', 'srcset', 'autofocus'],
    ADD_ATTR: ['target'],
    ALLOW_DATA_ATTR: false,
  }) as HTMLElement;

  // Inline cid: images → attachment endpoint
  const byCid = new Map<string, AttachmentMeta>();
  for (const a of opts.attachments) if (a.contentId) byCid.set(a.contentId.replace(/^<|>$/g, '').toLowerCase(), a);
  root.querySelectorAll<HTMLElement>('[src^="cid:"], [src^="CID:"], [background^="cid:"]').forEach((el) => {
    const attr = el.hasAttribute('src') ? 'src' : 'background';
    const cid = (el.getAttribute(attr) ?? '').slice(4).replace(/^<|>$/g, '').toLowerCase();
    const att = byCid.get(cid);
    if (att) {
      el.setAttribute(attr, attachmentUrl(opts.messageId, att.id));
      inlineIds.add(att.id);
    }
  });

  // Links always open outside, without leaking the opener
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (/^mailto:/i.test(href)) return;
    if (href.startsWith('#')) {
      a.removeAttribute('href');
      return;
    }
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
  });

  let hasRemoteContent = false;
  root.querySelectorAll('[src], [background], [poster]').forEach((el) => {
    for (const attr of ['src', 'background', 'poster']) {
      const v = el.getAttribute(attr);
      if (v && REMOTE_URL.test(v)) hasRemoteContent = true;
    }
  });
  if (!hasRemoteContent) {
    root.querySelectorAll('[style]').forEach((el) => {
      if (CSS_REMOTE_URL.test(el.getAttribute('style') ?? '')) hasRemoteContent = true;
    });
    root.querySelectorAll('style').forEach((el) => {
      if (CSS_REMOTE_URL.test(el.textContent ?? '') || /@import/i.test(el.textContent ?? '')) hasRemoteContent = true;
    });
  }

  const hasQuote = markQuotes(root);
  return { html: root.innerHTML, hasQuote, hasRemoteContent, isPlain: false, inlineIds };
}

const FONT_STACK = `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', 'Segoe UI Variable', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;

const BASE_CSS = `
html,body{margin:0;padding:0;background:transparent;height:auto !important;min-height:0 !important;max-height:none !important}
body{padding:26px 30px 28px;font-family:${FONT_STACK};font-size:15px;line-height:1.6;color:#111318;-webkit-font-smoothing:antialiased;overflow-wrap:break-word;word-wrap:break-word;overflow-x:auto;overflow-y:hidden;letter-spacing:-0.003em}
img{max-width:100%;height:auto}
a{color:#0a5bd6}
p{margin:0 0 0.85em}
h1,h2,h3{line-height:1.25;letter-spacing:-0.01em}
blockquote{margin:0.6em 0 0.6em 0.1em;padding:0 0 0 1em;border-left:3px solid #d5dae3;color:#363b47}
pre,code{font-family:ui-monospace,'SF Mono',Menlo,Consolas,monospace;font-size:13px}
pre{white-space:pre-wrap}
hr{border:0;border-top:1px solid #e3e6ec;margin:1.2em 0}
.am-plain{white-space:pre-wrap;font-size:15px;line-height:1.6}
.am-plain-quote{margin-top:0.9em;padding-left:1em;border-left:3px solid #d5dae3;color:#363b47}
body.am-hide-quotes [data-am-quote]{display:none !important}
`;

const ADAPTIVE_DARK_CSS = `
:root{color-scheme:dark}
body{color:#e9ebf0}
body *:not(img):not(svg):not(svg *):not(picture){background-color:transparent !important;color:#e9ebf0 !important;border-color:rgba(255,255,255,0.14) !important}
a,a *{color:#8ab8ff !important}
blockquote,.am-plain-quote{border-left-color:rgba(255,255,255,0.22) !important;color:#cfd4dc !important}
hr{border-top-color:rgba(255,255,255,0.14) !important}
img{background-color:transparent}
`;

/** Complete srcdoc for the sandboxed iframe. Remote content is blocked by CSP when requested. */
export function buildSrcDoc(bodyHtml: string, opts: { blockRemote: boolean; adaptiveDark: boolean }): string {
  const self = typeof window !== 'undefined' ? window.location.origin : "'self'";
  const img = opts.blockRemote ? `data: blob: 'self' ${self}` : `data: blob: https: http: 'self' ${self}`;
  const font = opts.blockRemote ? 'data:' : 'data: https:';
  const style = opts.blockRemote ? "'unsafe-inline'" : "'unsafe-inline' https:";
  const csp = `default-src 'none'; img-src ${img}; style-src ${style}; font-src ${font}; media-src 'none'; frame-src 'none'; form-action 'none'; script-src 'none'`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>:root{color-scheme:${opts.adaptiveDark ? 'dark' : 'light'}}</style><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>${BASE_CSS}${opts.adaptiveDark ? ADAPTIVE_DARK_CSS : ''}</style></head><body>${bodyHtml}</body></html>`;
}

/** Plain suggestion text → composer HTML paragraphs. */
export function textToParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Sanitized standalone HTML (attachment previews: docx → html). */
export function sanitizeFragment(html: string): string {
  if (!purifier) return '';
  const root = purifier.sanitize(html, { RETURN_DOM: true, FORCE_BODY: true, FORBID_TAGS, FORBID_ATTR: ['action', 'formaction', 'ping', 'srcset'], ADD_ATTR: ['target'] }) as HTMLElement;
  root.querySelectorAll('a[href]').forEach((a) => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
  });
  return root.innerHTML;
}
