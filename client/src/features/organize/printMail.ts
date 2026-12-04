import DOMPurify from 'dompurify';
import type { MessageDetail, ThreadDetail } from '@shared/types';
import { get } from '@/lib/api';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const addr = (list: { name: string; address: string }[]) => list.map((a) => (a.name ? `${esc(a.name)} &lt;${esc(a.address)}&gt;` : esc(a.address))).join(', ');

function messageHtml(m: MessageDetail) {
  const body = m.html
    ? DOMPurify.sanitize(m.html, { FORBID_TAGS: ['style', 'script', 'form', 'iframe'], FORBID_ATTR: ['onerror', 'onload'] })
    : `<pre>${esc(m.text ?? '')}</pre>`;
  return `<article>
    <table class="meta">
      <tr><th>From</th><td>${addr([m.from])}</td></tr>
      <tr><th>Sent</th><td>${esc(new Date(m.date).toLocaleString())}</td></tr>
      ${m.to.length ? `<tr><th>To</th><td>${addr(m.to)}</td></tr>` : ''}
      ${m.cc.length ? `<tr><th>Cc</th><td>${addr(m.cc)}</td></tr>` : ''}
      ${m.attachments.length ? `<tr><th>Attachments</th><td>${m.attachments.map((a) => esc(a.filename)).join(', ')}</td></tr>` : ''}
    </table>
    <div class="body">${body}</div>
  </article>`;
}

/** Print a conversation (or one email of it), the way Outlook's Print does: headers, then the body. */
export async function printThread(threadId: string, onlyMessageId?: string | null) {
  // Opened before the request so the browser does not treat it as an unrequested pop-up.
  const win = window.open('', '_blank', 'noopener=no,width=900,height=1000');
  if (!win) return false;
  win.document.write('<p style="font:14px system-ui;padding:24px">Preparing to print…</p>');
  const thread = await get<ThreadDetail>(`/threads/${encodeURIComponent(threadId)}`);
  const messages = onlyMessageId ? thread.messages.filter((m) => m.id === onlyMessageId) : thread.messages;
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(thread.subject || 'Email')}</title>
<style>
  body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111;margin:32px;}
  h1{font-size:20px;margin:0 0 16px}
  article{border-top:1px solid #ccc;padding-top:12px;margin-bottom:28px;page-break-inside:avoid}
  table.meta{border-collapse:collapse;margin-bottom:12px;font-size:13px}
  table.meta th{text-align:left;color:#555;padding:2px 12px 2px 0;vertical-align:top;font-weight:600}
  .body img{max-width:100%;height:auto}
  pre{white-space:pre-wrap;font:inherit}
</style></head><body><h1>${esc(thread.subject || '(no subject)')}</h1>${messages.map(messageHtml).join('')}</body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 400);
  return true;
}

/** Download the original email as a .eml file. */
export function downloadEml(messageId: string) {
  const a = document.createElement('a');
  a.href = `/api/organize/messages/${encodeURIComponent(messageId)}/eml`;
  a.download = 'email.eml';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
