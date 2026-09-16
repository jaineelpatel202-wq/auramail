import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';

const FORBIDDEN = ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'textarea', 'select', 'option', 'base', 'meta', 'link'];

/** Sanitize user-supplied signature HTML (keeps inline styles, tables, images and <style> blocks). */
export function sanitizeSignatureHtml(html: string): string {
  return DOMPurify.sanitize(html, { FORBID_TAGS: FORBIDDEN, ADD_ATTR: ['target'], FORCE_BODY: true, ALLOW_DATA_ATTR: false });
}

/** Stricter version for the in-page visual editor: no <style> blocks, which would leak into the app. */
export function sanitizeForEditor(html: string): string {
  return DOMPurify.sanitize(html, { FORBID_TAGS: [...FORBIDDEN, 'style'], ADD_ATTR: ['target'], ALLOW_DATA_ATTR: false });
}

export function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(sanitizeForEditor(html), 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

const BASE_CSS =
  "html,body{margin:0;padding:0;background:#fff;color:#111318;font:14px/1.5 -apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}" +
  'body{padding:18px 22px}img{max-width:100%}a{color:#0a6cff}table{border-collapse:collapse}';

/**
 * Renders HTML on a white "paper" sheet inside a sandboxed iframe (no scripts), so pasted styles can't leak into the app.
 * The frame grows to fit its content.
 */
export function HtmlPaperPreview({ html, minHeight = 96, maxHeight, title = 'Rendered preview', className }: { html: string; minHeight?: number; maxHeight?: number; title?: string; className?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(minHeight);
  const srcDoc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${BASE_CSS}</style></head><body>${sanitizeSignatureHtml(html)}</body></html>`, [html]);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let observer: ResizeObserver | null = null;
    const measure = () => {
      const doc = frame.contentDocument;
      if (!doc?.documentElement) return;
      const h = Math.max(minHeight, doc.documentElement.scrollHeight);
      setHeight(maxHeight ? Math.min(h, maxHeight) : h);
    };
    const onLoad = () => {
      measure();
      const doc = frame.contentDocument;
      if (!doc) return;
      doc.addEventListener('load', measure, true); // images finishing
      try {
        observer = new ResizeObserver(measure);
        observer.observe(doc.body);
      } catch {
        /* cross-realm observe unsupported */
      }
    };
    frame.addEventListener('load', onLoad);
    return () => {
      frame.removeEventListener('load', onLoad);
      observer?.disconnect();
    };
  }, [srcDoc, minHeight, maxHeight]);

  return <iframe ref={ref} title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={srcDoc} className={className} style={{ height, width: '100%', border: 0, display: 'block', background: '#fff' }} />;
}
