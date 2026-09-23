import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff, MoreHorizontal } from 'lucide-react';
import type { MessageDetail } from '@shared/types';
import { Button, Skeleton } from '@/components/ui';
import { useComposer } from '@/lib/stores';
import { cn, parseAddressList } from '@/lib/utils';
import { buildSrcDoc, prepareEmailBody } from './emailHtml';
import { useIsDark } from './useMailUi';

interface SandboxedHtmlProps {
  srcDoc: string;
  title: string;
  /** Grow the iframe to its content (email bodies). Otherwise it fills its container and scrolls. */
  autoHeight?: boolean;
  hideQuotes?: boolean;
  className?: string;
  minHeight?: number;
  onLoaded?: () => void;
}

/**
 * Sandboxed iframe (no allow-scripts). Same-origin access lets the parent measure height,
 * toggle quoted text, forward keyboard shortcuts and intercept mailto: links.
 */
export function SandboxedHtml({ srcDoc, title, autoHeight = true, hideQuotes, className, minHeight = 72, onLoaded }: SandboxedHtmlProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const hideRef = useRef(hideQuotes);
  hideRef.current = hideQuotes;
  const cleanupRef = useRef<(() => void) | null>(null);
  const openComposer = useComposer((s) => s.openComposer);

  // Guard against content sized in vh units growing the iframe forever (height → 100vh → taller → …).
  const growth = useRef({ count: 0, since: 0 });
  const measure = useCallback(() => {
    const doc = ref.current?.contentDocument;
    if (!doc?.body || !autoHeight) return;
    const h = Math.min(60_000, Math.ceil(Math.max(doc.body.scrollHeight, doc.body.offsetHeight)));
    setHeight((prev) => {
      if (prev === h) return prev;
      if (prev !== null && h > prev) {
        const now = performance.now();
        const g = growth.current;
        if (now - g.since > 1500) {
          g.since = now;
          g.count = 0;
        }
        if (++g.count > 25) return prev;
      }
      return h;
    });
  }, [autoHeight]);

  const onLoad = useCallback(() => {
    cleanupRef.current?.();
    const iframe = ref.current;
    const doc = iframe?.contentDocument;
    const win = iframe?.contentWindow as (Window & typeof globalThis) | null | undefined;
    if (!iframe || !doc || !win) return;
    doc.body?.classList.toggle('am-hide-quotes', !!hideRef.current);

    const onKey = (e: KeyboardEvent) => {
      // Forward shortcuts to the app (focus inside the iframe would otherwise swallow them).
      if (e.defaultPrevented) return;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, bubbles: true, cancelable: true }));
    };
    const onDown = () => document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href') ?? '';
      if (/^mailto:/i.test(href)) {
        e.preventDefault();
        const [addr, qs] = href.slice(7).split('?');
        const params = new URLSearchParams(qs ?? '');
        openComposer({
          mode: 'new',
          to: parseAddressList(decodeURIComponent(addr)),
          subject: params.get('subject') ?? undefined,
          html: params.get('body') ? `<p>${params.get('body')!.replace(/</g, '&lt;')}</p>` : undefined,
        });
      }
    };
    doc.addEventListener('keydown', onKey);
    doc.addEventListener('mousedown', onDown);
    doc.addEventListener('click', onClick);

    let ro: ResizeObserver | null = null;
    if (autoHeight && doc.body) {
      const RO = win.ResizeObserver ?? ResizeObserver;
      ro = new RO(() => measure());
      ro.observe(doc.body);
      doc.querySelectorAll('img').forEach((img) => img.addEventListener('load', measure, { once: true }));
      measure();
    }
    cleanupRef.current = () => {
      ro?.disconnect();
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('mousedown', onDown);
      doc.removeEventListener('click', onClick);
    };
    setLoaded(true);
    onLoaded?.();
  }, [autoHeight, measure, onLoaded, openComposer]);

  useEffect(() => () => cleanupRef.current?.(), []);

  useEffect(() => {
    const doc = ref.current?.contentDocument;
    if (!doc?.body) return;
    doc.body.classList.toggle('am-hide-quotes', !!hideQuotes);
    requestAnimationFrame(measure);
  }, [hideQuotes, measure]);

  // Iframe width follows the pane; re-measure when the parent resizes (text reflow).
  useEffect(() => {
    const iframe = ref.current;
    if (!iframe || !autoHeight) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(iframe);
    return () => ro.disconnect();
  }, [autoHeight, measure]);

  return (
    <div className={cn('relative', !autoHeight && 'h-full', className)}>
      {!loaded && (
        <div className="absolute inset-0 flex flex-col gap-2.5 px-7 py-6" aria-hidden>
          <Skeleton className="h-3.5 w-3/4 bg-[rgba(17,19,24,0.08)]" />
          <Skeleton className="h-3.5 w-full bg-[rgba(17,19,24,0.08)]" />
          <Skeleton className="h-3.5 w-5/6 bg-[rgba(17,19,24,0.08)]" />
        </div>
      )}
      <iframe
        ref={ref}
        title={title}
        srcDoc={srcDoc}
        onLoad={onLoad}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        className={cn('block w-full border-0 bg-transparent transition-opacity duration-200', loaded ? 'opacity-100' : 'opacity-0', !autoHeight && 'h-full')}
        style={autoHeight ? { height: Math.max(minHeight, height ?? minHeight) } : undefined}
      />
    </div>
  );
}

export function EmailBody({
  message,
  blockRemoteImages,
  bodyTheme,
}: {
  message: MessageDetail;
  blockRemoteImages: boolean;
  bodyTheme: 'paper' | 'adaptive';
}) {
  const dark = useIsDark();
  const adaptiveDark = bodyTheme === 'adaptive' && dark;
  const [allowRemote, setAllowRemote] = useState(false);
  const [showQuotes, setShowQuotes] = useState(false);

  const prepared = useMemo(
    () => prepareEmailBody({ html: message.html, text: message.text, messageId: message.id, attachments: message.attachments }),
    [message.html, message.text, message.id, message.attachments],
  );
  // The strict policy applies until the reader asks for images: detection decides only whether to explain why.
  // (A sender can hide a remote URL from any detector — e.g. CSS escapes like url(http\3a //host/x.png) — so the
  // content policy must never depend on having spotted it.)
  const blocked = blockRemoteImages && !allowRemote;
  const srcDoc = useMemo(() => buildSrcDoc(prepared.html, { blockRemote: blocked, adaptiveDark }), [prepared.html, blocked, adaptiveDark]);
  const empty = !message.html?.trim() && !message.text?.trim();

  return (
    <div className="flex flex-col gap-2">
      {blocked && prepared.hasRemoteContent && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-separator bg-fill px-3.5 py-2 text-[0.8125rem] text-fg-2">
          <ImageOff className="size-4 shrink-0 text-fg-3" strokeWidth={1.9} />
          <span className="min-w-0 flex-1">Remote images are blocked to protect your privacy.</span>
          <Button variant="link" size="sm" onClick={() => setAllowRemote(true)}>
            Load images
          </Button>
        </div>
      )}
      <div
        className={cn(
          'relative overflow-hidden rounded-[18px]',
          adaptiveDark
            ? 'border border-separator bg-[#15171d]'
            : 'bg-paper text-paper-fg shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.05),0_10px_30px_-18px_rgba(15,23,42,0.25)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.06),0_16px_40px_-18px_rgba(0,0,0,0.8)]',
        )}
      >
        {empty ? (
          <p className={cn('px-7 py-6 text-[0.9375rem] italic', adaptiveDark ? 'text-fg-3' : 'text-[#535a68]')}>This message has no content.</p>
        ) : (
          <SandboxedHtml srcDoc={srcDoc} title={`Email: ${message.subject || '(no subject)'}`} hideQuotes={prepared.hasQuote && !showQuotes} />
        )}
        {prepared.hasQuote && (
          <div className="px-7 pb-5 -mt-2">
            <button
              type="button"
              onClick={() => setShowQuotes((v) => !v)}
              aria-expanded={showQuotes}
              aria-label={showQuotes ? 'Hide quoted text' : 'Show quoted text'}
              title={showQuotes ? 'Hide quoted text' : 'Show quoted text'}
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors',
                adaptiveDark ? 'bg-fill text-fg-2 hover:bg-fill-hover hover:text-fg' : 'bg-[rgba(17,19,24,0.07)] text-[#2f3440] hover:bg-[rgba(17,19,24,0.12)]',
              )}
            >
              <MoreHorizontal className="size-4" />
              {showQuotes && <span>Hide quoted text</span>}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
