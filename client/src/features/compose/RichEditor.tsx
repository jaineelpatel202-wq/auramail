import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { Signature, WritingSuggestion } from '@shared/types';
import { cn } from '@/lib/utils';
import { INLINE_IMAGE_MAX_BYTES, QUOTE_SELECTOR, escapeHtml, readFileAsDataUrl, sanitizeHtml } from './composeUtils';
import {
  appendToBody,
  applySuggestionToDom,
  caretAtBodyEnd,
  caretAtBodyStart,
  closestLink,
  extractBodyText,
  getBodyHtml,
  getBodyText,
  getSignatureId,
  hasHiddenImages,
  isBodyEmpty,
  isInBody,
  placeCaret,
  replaceRangeWithText,
  revealHiddenImages,
  serializeEditorHtml,
  setBodyHtml,
  setSignature,
  type TextSegment,
} from './editorDom';

export interface SelectionInfo {
  text: string;
  collapsed: boolean;
  inBody: boolean;
}

export interface RichEditorHandle {
  root: () => HTMLDivElement | null;
  focus: (where?: 'start' | 'end' | 'restore') => void;
  exec: (command: string, value?: string) => void;
  queryState: (command: string) => boolean;
  saveSelection: () => void;
  restoreSelection: () => void;
  insertHtml: (html: string) => void;
  insertImage: (src: string, alt: string) => void;
  getSelectionInfo: () => SelectionInfo;
  replaceSelectionWithText: (text: string) => boolean;
  getHtml: () => string;
  getBodyText: () => string;
  getBodyHtml: () => string;
  setBodyHtml: (html: string) => void;
  appendToBody: (html: string) => void;
  isBodyEmpty: () => boolean;
  setSignature: (sig: Signature | null) => void;
  getSignatureId: () => string | null;
  applySuggestion: (s: WritingSuggestion) => boolean;
  extractText: () => { text: string; segments: TextSegment[] };
  toggleQuote: () => void;
  getLinkAtSelection: () => { href: string; text: string } | null;
  setLink: (url: string, text?: string) => void;
  removeLink: () => void;
  hasHiddenImages: () => boolean;
  revealHiddenImages: () => void;
}

export interface RichEditorProps {
  initialHtml: string;
  /** Render on a white "paper" sheet in dark mode (appearance.emailBodyTheme === 'paper'). */
  paper: boolean;
  placeholder?: string;
  showPlaceholder?: boolean;
  onChange: () => void;
  onSelectionChange?: () => void;
  /** Files that should become attachments (non-images or large images). */
  onFiles: (files: File[]) => void;
  onLinkShortcut?: () => void;
  onNotice?: (message: string) => void;
  className?: string;
  ariaLabel?: string;
}

const BLOCKQUOTE_STYLE = 'margin:4px 0 4px 0.8ex;border-left:2px solid #c9ced8;padding-left:1.2ex';

/**
 * Content classes: restore sensible email defaults that Tailwind's preflight resets, so what the user
 * sees matches what recipients see.
 */
const CONTENT_CLASSES = [
  'relative min-h-full outline-none break-words [overflow-wrap:anywhere] text-[0.9375rem] leading-relaxed [contain:layout]',
  '[&_a]:underline [&_a]:underline-offset-2 [&_a]:decoration-accent',
  '[&_ul]:list-disc [&_ul]:pl-[1.75em] [&_ul]:my-1 [&_ol]:list-decimal [&_ol]:pl-[1.75em] [&_ol]:my-1',
  '[&_p]:my-[0.75em] [&_img]:inline [&_img]:max-w-full [&_img]:h-auto',
  '[&_h1]:text-[1.6em] [&_h1]:font-bold [&_h2]:text-[1.35em] [&_h2]:font-semibold [&_h3]:text-[1.15em] [&_h3]:font-semibold',
  '[&_pre]:whitespace-pre-wrap [&_pre]:font-mono [&_hr]:my-3 [&_table]:max-w-full',
].join(' ');

export const RichEditor = memo(
  forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(
    { initialHtml, paper, placeholder, showPlaceholder, onChange, onSelectionChange, onFiles, onLinkShortcut, onNotice, className, ariaLabel },
    ref,
  ) {
    const rootRef = useRef<HTMLDivElement>(null);
    const savedRange = useRef<Range | null>(null);
    const cb = useRef({ onChange, onSelectionChange, onFiles, onLinkShortcut, onNotice });
    cb.current = { onChange, onSelectionChange, onFiles, onLinkShortcut, onNotice };

    useLayoutEffect(() => {
      if (rootRef.current) rootRef.current.innerHTML = initialHtml;
      // initialHtml is consumed once on mount; later content changes go through the handle.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      const onSel = () => {
        const root = rootRef.current;
        const sel = window.getSelection();
        if (!root || !sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (!root.contains(range.commonAncestorContainer)) return;
        savedRange.current = range.cloneRange();
        cb.current.onSelectionChange?.();
      };
      document.addEventListener('selectionchange', onSel);
      return () => document.removeEventListener('selectionchange', onSel);
    }, []);

    const changed = useCallback(() => cb.current.onChange(), []);

    const restoreSelection = useCallback(() => {
      const root = rootRef.current;
      if (!root) return;
      if (document.activeElement !== root) root.focus({ preventScroll: true });
      const sel = window.getSelection();
      const r = savedRange.current;
      if (sel && r && root.contains(r.startContainer) && root.contains(r.endContainer)) {
        sel.removeAllRanges();
        sel.addRange(r);
      } else if (sel && (sel.rangeCount === 0 || !root.contains(sel.getRangeAt(0).commonAncestorContainer))) {
        caretAtBodyEnd(root);
      }
    }, []);

    const currentRange = useCallback((): Range | null => {
      const root = rootRef.current;
      if (!root) return null;
      restoreSelection();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      return root.contains(range.commonAncestorContainer) ? range : null;
    }, [restoreSelection]);

    const setCaretAfter = (node: Node | null) => {
      if (!node) return;
      const sel = window.getSelection();
      if (!sel) return;
      const r = document.createRange();
      r.setStartAfter(node);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      savedRange.current = r.cloneRange();
    };

    const insertHtml = useCallback(
      (html: string) => {
        const range = currentRange();
        if (!range) return;
        range.deleteContents();
        const frag = range.createContextualFragment(html);
        const last = frag.lastChild;
        range.insertNode(frag);
        setCaretAfter(last);
        changed();
      },
      [currentRange, changed],
    );

    const insertImage = useCallback(
      (src: string, alt: string) => {
        insertHtml(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="max-width:100%;height:auto">`);
      },
      [insertHtml],
    );

    const handleFiles = useCallback(
      async (files: File[]) => {
        const attach: File[] = [];
        for (const file of files) {
          if (file.type.startsWith('image/') && file.size <= INLINE_IMAGE_MAX_BYTES) {
            try {
              insertImage(await readFileAsDataUrl(file), file.name);
            } catch {
              attach.push(file);
            }
          } else {
            if (file.type.startsWith('image/')) cb.current.onNotice?.(`${file.name} is larger than 1 MB, so it was attached instead of inlined.`);
            attach.push(file);
          }
        }
        if (attach.length) cb.current.onFiles(attach);
      },
      [insertImage],
    );

    const exec = useCallback(
      (command: string, value?: string) => {
        restoreSelection();
        document.execCommand('styleWithCSS', false, 'true');
        document.execCommand(command, false, value);
        const sel = window.getSelection();
        if (sel && sel.rangeCount) savedRange.current = sel.getRangeAt(0).cloneRange();
        changed();
      },
      [restoreSelection, changed],
    );

    useImperativeHandle(
      ref,
      (): RichEditorHandle => ({
        root: () => rootRef.current,
        focus: (where = 'restore') => {
          const root = rootRef.current;
          if (!root) return;
          root.focus({ preventScroll: true });
          if (where === 'start') caretAtBodyStart(root);
          else if (where === 'end') caretAtBodyEnd(root);
          else restoreSelection();
        },
        exec,
        queryState: (command) => {
          try {
            return document.queryCommandState(command);
          } catch {
            return false;
          }
        },
        saveSelection: () => {
          const root = rootRef.current;
          const sel = window.getSelection();
          if (root && sel && sel.rangeCount && root.contains(sel.getRangeAt(0).commonAncestorContainer)) savedRange.current = sel.getRangeAt(0).cloneRange();
        },
        restoreSelection,
        insertHtml,
        insertImage,
        getSelectionInfo: () => {
          const root = rootRef.current;
          const r = savedRange.current;
          if (!root || !r || !root.contains(r.commonAncestorContainer)) return { text: '', collapsed: true, inBody: true };
          return { text: r.toString(), collapsed: r.collapsed, inBody: isInBody(root, r.startContainer) && isInBody(root, r.endContainer) };
        },
        replaceSelectionWithText: (text) => {
          const root = rootRef.current;
          const r = savedRange.current;
          if (!root || !r || r.collapsed || !root.contains(r.commonAncestorContainer)) return false;
          const last = replaceRangeWithText(r, text);
          root.focus({ preventScroll: true });
          setCaretAfter(last);
          changed();
          return true;
        },
        getHtml: () => (rootRef.current ? serializeEditorHtml(rootRef.current) : ''),
        getBodyText: () => (rootRef.current ? getBodyText(rootRef.current) : ''),
        getBodyHtml: () => (rootRef.current ? getBodyHtml(rootRef.current) : ''),
        setBodyHtml: (html) => {
          const root = rootRef.current;
          if (!root) return;
          const last = setBodyHtml(root, html);
          root.focus({ preventScroll: true });
          if (last) placeCaret(last, true);
          changed();
        },
        appendToBody: (html) => {
          const root = rootRef.current;
          if (!root) return;
          const last = appendToBody(root, html);
          root.focus({ preventScroll: true });
          if (last) placeCaret(last, true);
          changed();
        },
        isBodyEmpty: () => (rootRef.current ? isBodyEmpty(rootRef.current) : true),
        setSignature: (sig) => {
          if (!rootRef.current) return;
          setSignature(rootRef.current, sig);
          changed();
        },
        getSignatureId: () => (rootRef.current ? getSignatureId(rootRef.current) : null),
        applySuggestion: (s) => {
          if (!rootRef.current) return false;
          const ok = applySuggestionToDom(rootRef.current, s);
          if (ok) changed();
          return ok;
        },
        extractText: () => (rootRef.current ? extractBodyText(rootRef.current) : { text: '', segments: [] }),
        toggleQuote: () => {
          const root = rootRef.current;
          if (!root) return;
          restoreSelection();
          const sel = window.getSelection();
          let n: Node | null = sel?.anchorNode ?? null;
          let bq: HTMLElement | null = null;
          while (n && n !== root) {
            if (n instanceof HTMLElement && n.tagName === 'BLOCKQUOTE') {
              bq = n;
              break;
            }
            n = n.parentNode;
          }
          if (bq && !bq.closest(QUOTE_SELECTOR)) {
            const parent = bq.parentNode!;
            const last = bq.lastChild;
            while (bq.firstChild) parent.insertBefore(bq.firstChild, bq);
            bq.remove();
            if (last) placeCaret(last, true);
          } else {
            document.execCommand('formatBlock', false, 'blockquote');
            root.querySelectorAll('blockquote:not([style])').forEach((el) => el.setAttribute('style', BLOCKQUOTE_STYLE));
          }
          changed();
        },
        getLinkAtSelection: () => {
          const root = rootRef.current;
          const r = savedRange.current;
          if (!root || !r) return null;
          const a = closestLink(r.startContainer, root);
          return a ? { href: a.getAttribute('href') ?? '', text: a.textContent ?? '' } : null;
        },
        setLink: (url, text) => {
          const root = rootRef.current;
          if (!root) return;
          const r = savedRange.current;
          const existing = r ? closestLink(r.startContainer, root) : null;
          if (existing) {
            existing.setAttribute('href', url);
            existing.setAttribute('target', '_blank');
            existing.setAttribute('rel', 'noopener noreferrer');
            if (text && text !== existing.textContent) existing.textContent = text;
            changed();
            return;
          }
          const range = currentRange();
          if (!range) return;
          if (range.collapsed || text) {
            insertHtml(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text || url)}</a>&nbsp;`);
          } else {
            document.execCommand('createLink', false, url);
            root.querySelectorAll('a:not([target])').forEach((a) => {
              a.setAttribute('target', '_blank');
              a.setAttribute('rel', 'noopener noreferrer');
            });
            changed();
          }
        },
        removeLink: () => {
          const root = rootRef.current;
          const r = savedRange.current;
          if (!root || !r) return;
          const a = closestLink(r.startContainer, root);
          if (!a) return;
          const parent = a.parentNode!;
          const last = a.lastChild;
          while (a.firstChild) parent.insertBefore(a.firstChild, a);
          a.remove();
          root.focus({ preventScroll: true });
          if (last) placeCaret(last, true);
          changed();
        },
        hasHiddenImages: () => (rootRef.current ? hasHiddenImages(rootRef.current) : false),
        revealHiddenImages: () => {
          if (rootRef.current) revealHiddenImages(rootRef.current);
        },
      }),
      [exec, insertHtml, insertImage, restoreSelection, currentRange, changed],
    );

    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (!e.shiftKey && (k === 'b' || k === 'i' || k === 'u')) {
        e.preventDefault();
        exec(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
      } else if (!e.shiftKey && k === 'k') {
        e.preventDefault();
        const sel = window.getSelection();
        if (sel && sel.rangeCount) savedRange.current = sel.getRangeAt(0).cloneRange();
        cb.current.onLinkShortcut?.();
      } else if (e.shiftKey && k === 'x') {
        e.preventDefault();
        exec('strikeThrough');
      }
    };

    const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const cd = e.clipboardData;
      const files = Array.from(cd.files ?? []);
      if (files.length) {
        e.preventDefault();
        void handleFiles(files);
        return;
      }
      const html = cd.getData('text/html');
      if (html) {
        e.preventDefault();
        const clean = sanitizeHtml(html);
        if (!document.execCommand('insertHTML', false, clean)) insertHtml(clean);
        changed();
        return;
      }
      const text = cd.getData('text/plain');
      if (text) {
        e.preventDefault();
        document.execCommand('insertText', false, text);
        changed();
      }
    };

    const caretFromPoint = (x: number, y: number) => {
      const doc = document as Document & {
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      };
      let range: Range | null = null;
      if (doc.caretPositionFromPoint) {
        const p = doc.caretPositionFromPoint(x, y);
        if (p) {
          range = document.createRange();
          range.setStart(p.offsetNode, p.offset);
          range.collapse(true);
        }
      } else if (doc.caretRangeFromPoint) range = doc.caretRangeFromPoint(x, y);
      if (range && rootRef.current?.contains(range.startContainer)) savedRange.current = range;
    };

    const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length) {
        e.preventDefault();
        e.stopPropagation();
        caretFromPoint(e.clientX, e.clientY);
        void handleFiles(files);
        return;
      }
      const html = e.dataTransfer.getData('text/html');
      if (html) {
        e.preventDefault();
        caretFromPoint(e.clientX, e.clientY);
        insertHtml(sanitizeHtml(html));
      }
    };

    return (
      <div
        className={cn('relative min-h-full cursor-text', paper && 'dark:rounded-[14px] dark:bg-paper dark:text-paper-fg dark:shadow-[0_1px_3px_rgba(0,0,0,0.3)]', className)}
        onMouseDown={(e) => {
          // Clicking the empty area below the content should behave like clicking at the end of the message.
          const el = rootRef.current;
          if (!el || e.target !== e.currentTarget) return;
          e.preventDefault();
          el.focus();
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }}
      >
        {showPlaceholder && placeholder && (
          <div aria-hidden className={cn('pointer-events-none absolute left-0 right-0 top-0 select-none px-3 pt-3 text-[0.9375rem] leading-relaxed text-fg-3', paper && 'dark:text-[#535a68]')}>
            {placeholder}
          </div>
        )}
        <div
          ref={rootRef}
          role="textbox"
          aria-multiline="true"
          aria-label={ariaLabel ?? 'Message body'}
          contentEditable
          suppressContentEditableWarning
          spellCheck
          className={cn(CONTENT_CLASSES, 'px-3 py-3 text-fg', paper && 'dark:text-paper-fg')}
          onInput={changed}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onDrop={onDrop}
          onFocus={() => {
            try {
              document.execCommand('defaultParagraphSeparator', false, 'div');
            } catch {
              /* unsupported */
            }
          }}
        />
      </div>
    );
  }),
);
