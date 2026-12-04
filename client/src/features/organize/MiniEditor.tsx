import { useEffect, useRef } from 'react';
import { Bold, Italic, Link2, List, Underline } from 'lucide-react';
import DOMPurify from 'dompurify';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/utils';

/**
 * A small rich-text box for automatic replies and templates: bold, italic, underline, lists and links. The HTML
 * is cleaned on the way in and the server cleans it again.
 */
export function MiniEditor({ html, onChange, placeholder, className }: { html: string; onChange: (html: string) => void; placeholder?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || html === last.current) return;
    el.innerHTML = DOMPurify.sanitize(html);
    last.current = html;
  }, [html]);
  const emit = () => {
    const v = ref.current?.innerHTML ?? '';
    last.current = v;
    onChange(v);
  };
  const cmd = (name: string, value?: string) => {
    ref.current?.focus();
    document.execCommand(name, false, value);
    emit();
  };
  return (
    <div className={cn('overflow-hidden rounded-xl border border-input-border bg-input', className)}>
      <div className="flex items-center gap-0.5 border-b border-separator px-1.5 py-1">
        <IconButton label="Bold" size="sm" onClick={() => cmd('bold')}>
          <Bold />
        </IconButton>
        <IconButton label="Italic" size="sm" onClick={() => cmd('italic')}>
          <Italic />
        </IconButton>
        <IconButton label="Underline" size="sm" onClick={() => cmd('underline')}>
          <Underline />
        </IconButton>
        <IconButton label="Bulleted list" size="sm" onClick={() => cmd('insertUnorderedList')}>
          <List />
        </IconButton>
        <IconButton
          label="Link"
          size="sm"
          onClick={() => {
            const url = window.prompt('Link address (https://…)');
            if (url && /^(https?:|mailto:)/i.test(url)) cmd('createLink', url);
          }}
        >
          <Link2 />
        </IconButton>
      </div>
      <div
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        data-placeholder={placeholder}
        onInput={emit}
        onBlur={emit}
        className="min-h-[140px] px-3.5 py-3 text-sm leading-relaxed text-fg outline-none empty:before:text-fg-3 empty:before:content-[attr(data-placeholder)] [&_a]:text-accent-text [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5"
      />
    </div>
  );
}
