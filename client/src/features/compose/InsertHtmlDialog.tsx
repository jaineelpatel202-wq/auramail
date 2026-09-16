import { useEffect, useMemo, useState } from 'react';
import { CodeXml, Info } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { useDebounced } from '@/lib/hooks';
import { htmlHasStyleBlocks, sanitizeHtml } from './composeUtils';

const EXAMPLE = `<table cellpadding="0" cellspacing="0" style="font-family:Arial,sans-serif;font-size:13px;color:#1f2937">
  <tr>
    <td style="padding-right:12px;border-right:2px solid #0a6cff">
      <strong style="font-size:15px">Your Name</strong><br>
      Product Designer
    </td>
    <td style="padding-left:12px">
      <a href="https://example.com" style="color:#0a6cff">example.com</a><br>
      +1 555 0100
    </td>
  </tr>
</table>`;

/** Paste raw HTML, see it rendered (sanitized) live, insert it at the caret. */
export function InsertHtmlDialog({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (html: string) => void }) {
  const [code, setCode] = useState('');
  const debounced = useDebounced(code, 150);
  const clean = useMemo(() => (debounced.trim() ? sanitizeHtml(debounced) : ''), [debounced]);
  const hasStyleBlocks = htmlHasStyleBlocks(debounced);
  const removedScripts = /<script[\s>]|\son\w+\s*=/i.test(debounced);

  useEffect(() => {
    if (open) setCode('');
  }, [open]);

  const insert = () => {
    const html = sanitizeHtml(code);
    if (!html.trim()) return;
    onInsert(html);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={
        <span className="inline-flex items-center gap-2">
          <CodeXml className="size-[18px] text-accent-text" strokeWidth={1.9} />
          Insert HTML
        </span>
      }
      description="Paste HTML (a signature, a banner, a formatted table). It is sanitized and inserted where your cursor was."
      footer={
        <>
          <Button variant="ghost" onClick={() => setCode(EXAMPLE)} className="mr-auto">
            Use an example
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={insert} disabled={!clean.trim()}>
            Insert
          </Button>
        </>
      }
    >
      <div className="grid min-h-[min(52vh,520px)] grid-cols-1 gap-4 pt-1 md:grid-cols-2">
        <div className="flex min-h-0 flex-col gap-2">
          <label htmlFor="aura-insert-html" className="text-[0.8125rem] font-medium text-fg">
            HTML code
          </label>
          <textarea
            id="aura-insert-html"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                insert();
              }
              if (e.key === 'Tab' && !e.shiftKey) {
                e.preventDefault();
                const t = e.currentTarget;
                const { selectionStart: s, selectionEnd: end } = t;
                const next = `${code.slice(0, s)}  ${code.slice(end)}`;
                setCode(next);
                requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2));
              }
            }}
            spellCheck={false}
            autoFocus
            placeholder={'<table>…</table>'}
            className="min-h-[280px] flex-1 resize-none rounded-[12px] border border-input-border bg-input px-3.5 py-3 font-mono text-[0.8125rem] leading-relaxed text-fg transition-[border,box-shadow] focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent-soft"
          />
          <p className="text-xs text-fg-3">
            Tip: <kbd className="font-sans">⌘/Ctrl</kbd> + <kbd className="font-sans">Enter</kbd> inserts. Use inline styles for the most reliable rendering in email apps.
          </p>
        </div>
        <div className="flex min-h-0 flex-col gap-2">
          <span className="text-[0.8125rem] font-medium text-fg">Live preview</span>
          <div className="scroll-area min-h-[280px] flex-1 rounded-[12px] border border-separator bg-paper px-4 py-3 text-[0.875rem] leading-relaxed text-paper-fg [contain:layout] [&_a]:underline [&_img]:inline [&_img]:max-w-full [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-[0.75em] [&_ul]:list-disc [&_ul]:pl-6">
            {clean ? (
              <div dangerouslySetInnerHTML={{ __html: clean }} />
            ) : (
              <p className="text-[0.8125rem] text-[#535a68]">The rendered result appears here as you type.</p>
            )}
          </div>
          {(hasStyleBlocks || removedScripts) && (
            <div className="flex items-start gap-2 rounded-[10px] bg-fill px-3 py-2 text-[0.8125rem] leading-snug text-fg-2">
              <Info className="mt-0.5 size-4 shrink-0 text-info" strokeWidth={1.9} />
              <span>
                {hasStyleBlocks && '<style> blocks are removed — most email apps ignore them anyway, so use inline style="" attributes. '}
                {removedScripts && 'Scripts and event handlers are stripped for safety.'}
              </span>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
