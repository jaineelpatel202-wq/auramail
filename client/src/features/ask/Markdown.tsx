import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Tiny, safe Markdown renderer for AI answers.
 * Builds React elements only — model output is never injected as HTML, so there is nothing to escape or sanitize.
 * Supports: paragraphs & line breaks, # headings, - / * / • bullets, 1. numbered lists, > quotes, ``` code fences,
 * **bold**, __bold__, *italic*, _italic_, `code`, [label](https://…) links and [1] citation markers.
 */

type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[]; start: number }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'code'; text: string };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      i++; // closing fence
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const h = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      blocks.push({ kind: 'h', level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*•]\s+/, ''));
      blocks.push({ kind: 'ul', items });
      continue;
    }
    const ol = trimmed.match(/^(\d+)[.)]\s+/);
    if (ol) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''));
      blocks.push({ kind: 'ol', items, start: Number(ol[1]) || 1 });
      continue;
    }
    if (trimmed.startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) q.push(lines[i++].trim().replace(/^>\s?/, ''));
      blocks.push({ kind: 'quote', lines: q });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(\s*[-*•]\s+|\s*\d+[.)]\s+|\s*#{1,4}\s+|\s*>|\s*```)/.test(lines[i])) para.push(lines[i++].trim());
    if (para.length === 0) para.push(lines[i++].trim());
    blocks.push({ kind: 'p', lines: para });
  }
  return blocks;
}

const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\)|\[\d{1,2}\](?!\()|(?<![\w*])\*[^*\s][^*\n]*\*(?!\w)|(?<![\w_])_[^_\s][^_\n]*_(?!\w))/g;

function renderInline(text: string, onCite?: (n: number) => void, keyPrefix = ''): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  // Fresh regex per call: renderInline recurses, and a shared /g regex would clobber lastIndex.
  const re = new RegExp(INLINE.source, 'g');
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${k++}`;
    if (tok.startsWith('**') || tok.startsWith('__')) {
      out.push(
        <strong key={key} className="font-semibold text-fg">
          {renderInline(tok.slice(2, -2), onCite, key)}
        </strong>,
      );
    } else if (tok.startsWith('`')) {
      out.push(
        <code key={key} className="rounded-md bg-fill-active px-1.5 py-px font-mono text-[0.85em] text-fg">
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('[') && m[2]) {
      const label = tok.slice(1, tok.indexOf(']('));
      out.push(
        <a key={key} href={m[2]} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-accent-text underline decoration-accent-soft underline-offset-2 hover:decoration-current">
          {label}
        </a>,
      );
    } else if (/^\[\d{1,2}\]$/.test(tok)) {
      const n = Number(tok.slice(1, -1));
      out.push(
        <button
          key={key}
          type="button"
          onClick={() => onCite?.(n)}
          disabled={!onCite}
          className="mx-0.5 inline-flex h-[1.15rem] min-w-[1.15rem] -translate-y-px items-center justify-center rounded-md bg-accent-soft px-1 align-middle text-[0.6875rem] font-semibold text-accent-text transition-colors hover:bg-accent hover:text-on-accent disabled:pointer-events-none"
          aria-label={`Reference ${n}`}
        >
          {n}
        </button>,
      );
    } else {
      out.push(
        <em key={key} className="italic">
          {renderInline(tok.slice(1, -1), onCite, key)}
        </em>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source, onCite, className }: { source: string; onCite?: (n: number) => void; className?: string }) {
  const blocks = parseBlocks(source);
  return (
    <div className={cn('flex flex-col gap-3 text-[0.9375rem] leading-relaxed text-fg', className)}>
      {blocks.map((b, bi) => {
        const key = `b${bi}`;
        switch (b.kind) {
          case 'h':
            return (
              <p key={key} className={cn('font-semibold tracking-tight text-fg', b.level <= 2 ? 'text-base' : 'text-[0.9375rem]')}>
                {renderInline(b.text, onCite, key)}
              </p>
            );
          case 'ul':
            return (
              <ul key={key} className="flex list-disc flex-col gap-1.5 pl-5 marker:text-fg-3">
                {b.items.map((it, ii) => (
                  <li key={ii} className="pl-0.5">
                    {renderInline(it, onCite, `${key}-${ii}`)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key} start={b.start} className="flex list-decimal flex-col gap-1.5 pl-5 marker:font-medium marker:text-fg-2">
                {b.items.map((it, ii) => (
                  <li key={ii} className="pl-0.5">
                    {renderInline(it, onCite, `${key}-${ii}`)}
                  </li>
                ))}
              </ol>
            );
          case 'quote':
            return (
              <blockquote key={key} className="border-l-[3px] border-separator pl-3.5 text-fg-2">
                {b.lines.map((l, li) => (
                  <Fragment key={li}>
                    {li > 0 && <br />}
                    {renderInline(l, onCite, `${key}-${li}`)}
                  </Fragment>
                ))}
              </blockquote>
            );
          case 'code':
            return (
              <pre key={key} className="scroll-area overflow-x-auto rounded-xl bg-fill-active px-3.5 py-3 font-mono text-[0.8125rem] leading-normal text-fg">
                {b.text}
              </pre>
            );
          default:
            return (
              <p key={key}>
                {b.lines.map((l, li) => (
                  <Fragment key={li}>
                    {li > 0 && <br />}
                    {renderInline(l, onCite, `${key}-${li}`)}
                  </Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
