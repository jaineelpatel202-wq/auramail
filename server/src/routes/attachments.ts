import { Router } from 'express';
import { z } from 'zod';
import { route, parse } from '../lib/http';
import { uid } from '../auth/sessions';
import { getAttachmentContent } from '../services/mail/operations';
import { getAttachmentPreview, inlineSafe, requireAttachmentMeta } from '../services/attachments';

/** OWNER: Agent C — attachment download + preview. */
export const attachmentsRouter = Router();

/** RFC 6266 / 5987 Content-Disposition with an ASCII fallback. */
function contentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const name = (filename || 'attachment').replace(/[\r\n]/g, ' ');
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function safeContentType(contentType: string, filename: string): string {
  let ct = (contentType || '').split(';')[0].trim().toLowerCase();
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(ct)) ct = 'application/octet-stream';
  if (ct === 'application/octet-stream') {
    const ext = filename.toLowerCase().split('.').pop() ?? '';
    const byExt: Record<string, string> = {
      pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
      txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', log: 'text/plain', json: 'application/json', ics: 'text/calendar',
      mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip',
    };
    ct = byExt[ext] ?? ct;
  }
  if (ct.startsWith('text/') || ct === 'application/json') ct += '; charset=utf-8';
  return ct;
}

const params = z.object({ messageId: z.string().min(1).max(64), attachmentId: z.string().min(1).max(256) });

attachmentsRouter.get(
  '/:messageId/:attachmentId/preview',
  route(async (req, res) => {
    const { messageId, attachmentId } = parse(params, req.params);
    const preview = await getAttachmentPreview(uid(req), messageId, attachmentId);
    res.set('Cache-Control', 'private, no-store');
    res.json(preview);
  }),
);

attachmentsRouter.get(
  '/:messageId/:attachmentId',
  route(async (req, res) => {
    const userId = uid(req);
    const { messageId, attachmentId } = parse(params, req.params);
    const { disposition } = parse(z.object({ disposition: z.enum(['inline', 'attachment']).optional() }), req.query);
    const meta = requireAttachmentMeta(userId, messageId, attachmentId);
    const file = await getAttachmentContent(userId, messageId, attachmentId);
    const filename = file.filename || meta.filename || 'attachment';
    const contentType = safeContentType(file.contentType || meta.contentType, filename);
    const canInline = inlineSafe(filename, contentType);
    const inline = canInline && disposition !== 'attachment';
    const isPdf = contentType.startsWith('application/pdf');
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', filename),
      'Content-Length': String(file.content.length),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    // Sandbox inline content (no scripts, unique origin). Chrome's PDF viewer refuses sandboxed documents, so PDFs get a
    // restrictive policy without the sandbox directive instead.
    // Chrome's built-in viewer needs object-src for the embed, but the file still shouldn't be able to reach out.
    if (inline && isPdf) res.set('Content-Security-Policy', "default-src 'none'; object-src 'self'; plugin-types application/pdf; frame-ancestors 'self'");
    if (inline && !isPdf) res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
    else if (!inline) res.set('Content-Security-Policy', "sandbox; default-src 'none'");
    res.end(file.content);
  }),
);
