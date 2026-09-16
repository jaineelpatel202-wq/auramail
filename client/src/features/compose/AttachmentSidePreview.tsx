import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, Sparkles, TriangleAlert, X } from 'lucide-react';
import { Button, EmptyState, IconButton, Skeleton } from '@/components/ui';
import { attachmentUrl, errorMessage } from '@/lib/api';
import { cn, formatBytes } from '@/lib/utils';
import { useAttachmentPreview } from './composeApi';
import { fileKind, parseCsv, sanitizeHtml } from './composeUtils';
import type { PreviewTarget } from './composeTypes';
import { FileGlyph } from './AttachmentBar';

const LOCAL_TEXT_LIMIT = 1024 * 1024;

function SheetTable({ sheets, truncated }: { sheets: { name: string; rows: string[][] }[]; truncated?: boolean }) {
  const [index, setIndex] = useState(0);
  const sheet = sheets[Math.min(index, sheets.length - 1)];
  if (!sheet) return <EmptyState title="Empty spreadsheet" />;
  const [head, ...rows] = sheet.rows;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {sheets.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto px-4 pb-2 [scrollbar-width:none]" role="tablist">
          {sheets.map((s, i) => (
            <button
              key={`${s.name}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === index}
              onClick={() => setIndex(i)}
              className={cn(
                'h-7 shrink-0 rounded-lg px-2.5 text-xs font-medium transition-colors',
                i === index ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-fill-hover hover:text-fg',
              )}
            >
              {s.name || `Sheet ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      <div className="scroll-area mx-4 mb-4 min-h-0 flex-1 rounded-xl bg-glass-strong text-fg ring-1 ring-separator">
        <table className="w-max min-w-full border-separate border-spacing-0 text-[0.8125rem]">
          {head && (
            <thead>
              <tr>
                {head.map((cell, i) => (
                  <th key={i} className="sticky top-0 border-b border-separator bg-glass-strong px-3 py-2 text-left font-semibold whitespace-nowrap text-fg backdrop-blur">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri} className="even:bg-fill">
                {r.map((cell, ci) => (
                  <td key={ci} className="max-w-[320px] truncate border-b border-separator px-3 py-1.5 whitespace-nowrap text-fg" title={cell}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {truncated && <p className="px-3 py-2 text-xs text-fg-3">Showing the first rows only.</p>}
      </div>
    </div>
  );
}

function HtmlFrame({ html, title }: { html: string; title: string }) {
  const doc = useMemo(
    () =>
      `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:20px 24px;font:14px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111318;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #e3e6eb;padding:4px 8px}</style></head><body>${sanitizeHtml(html)}</body></html>`,
    [html],
  );
  return <iframe title={title} sandbox="" srcDoc={doc} className="mx-4 mb-4 min-h-0 flex-1 rounded-xl bg-paper ring-1 ring-separator" />;
}

function TextBlock({ text, truncated }: { text: string; truncated?: boolean }) {
  return (
    <div className="scroll-area mx-4 mb-4 min-h-0 flex-1 rounded-xl bg-glass-strong px-4 py-3 text-fg ring-1 ring-separator">
      <pre className="font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap break-words">{text}</pre>
      {truncated && <p className="pt-2 text-xs text-fg-3">Preview truncated.</p>}
    </div>
  );
}

function MessageAttachmentPreview({ target }: { target: Extract<PreviewTarget, { type: 'message' }> }) {
  const { data, isLoading, isError, error } = useAttachmentPreview(target.messageId, target.attachmentId);
  const url = attachmentUrl(target.messageId, target.attachmentId);
  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col gap-3 px-4 pb-4">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="min-h-40 flex-1" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <EmptyState
        className="flex-1"
        icon={<TriangleAlert />}
        title="Preview unavailable"
        description={errorMessage(error)}
        action={
          <Button size="sm" icon={<Download className="size-4" />} onClick={() => window.open(attachmentUrl(target.messageId, target.attachmentId, 'attachment'), '_blank')}>
            Download
          </Button>
        }
      />
    );
  }
  switch (data.kind) {
    case 'image':
      return (
        <div className="scroll-area mx-4 mb-4 flex min-h-0 flex-1 items-start justify-center rounded-xl bg-fill p-3">
          <img src={url} alt={data.filename} className="max-w-full rounded-lg object-contain shadow-sm" />
        </div>
      );
    case 'pdf':
      return <iframe title={data.filename} src={url} className="mx-4 mb-4 min-h-0 flex-1 rounded-xl bg-paper ring-1 ring-separator" />;
    case 'html':
      return <HtmlFrame html={data.html ?? ''} title={data.filename} />;
    case 'table':
      return <SheetTable sheets={data.sheets ?? []} truncated={data.truncated} />;
    case 'text':
      return <TextBlock text={data.text ?? ''} truncated={data.truncated} />;
    default:
      return (
        <EmptyState
          className="flex-1"
          icon={<FileGlyph contentType={data.contentType} filename={data.filename} className="size-7" />}
          title="No preview for this file type"
          description={`${data.filename} · ${formatBytes(data.size)}`}
          action={
            <Button size="sm" icon={<Download className="size-4" />} onClick={() => window.open(attachmentUrl(target.messageId, target.attachmentId, 'attachment'), '_blank')}>
              Download
            </Button>
          }
        />
      );
  }
}

function LocalFilePreview({ target }: { target: Extract<PreviewTarget, { type: 'local' }> }) {
  const kind = fileKind(target.contentType, target.filename);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== 'image' && kind !== 'pdf') return;
    const u = URL.createObjectURL(target.file);
    setObjectUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [target.file, kind]);

  useEffect(() => {
    if (kind !== 'text' && kind !== 'sheet') return;
    let cancelled = false;
    const isCsv = /\.(csv|tsv)$/i.test(target.filename) || target.contentType.includes('csv');
    if (kind === 'sheet' && !isCsv) return;
    target.file
      .slice(0, LOCAL_TEXT_LIMIT)
      .text()
      .then((t) => !cancelled && setText(t))
      .catch(() => !cancelled && setText(''));
    return () => {
      cancelled = true;
    };
  }, [target.file, target.filename, target.contentType, kind]);

  if (kind === 'image') return objectUrl ? (
    <div className="scroll-area mx-4 mb-4 flex min-h-0 flex-1 items-start justify-center rounded-xl bg-fill p-3">
      <img src={objectUrl} alt={target.filename} className="max-w-full rounded-lg object-contain shadow-sm" />
    </div>
  ) : null;
  if (kind === 'pdf') return objectUrl ? <iframe title={target.filename} src={objectUrl} className="mx-4 mb-4 min-h-0 flex-1 rounded-xl bg-paper ring-1 ring-separator" /> : null;
  if (kind === 'text' && text !== null) return <TextBlock text={text} truncated={target.size > LOCAL_TEXT_LIMIT} />;
  if (kind === 'sheet' && text !== null) return <SheetTable sheets={[{ name: target.filename, rows: parseCsv(text) }]} truncated={target.size > LOCAL_TEXT_LIMIT} />;
  return (
    <EmptyState
      className="flex-1"
      icon={<FileGlyph contentType={target.contentType} filename={target.filename} className="size-7" />}
      title="No local preview"
      description="This file type can't be previewed before sending."
    />
  );
}

export function AttachmentSidePreview({
  target,
  onClose,
  onUseInAi,
  inAi,
}: {
  target: PreviewTarget;
  onClose: () => void;
  /** Toggle including this attachment in AI drafting (message attachments only). */
  onUseInAi?: () => void;
  inAi?: boolean;
}) {
  const { data } = useAttachmentPreview(target.type === 'message' ? target.messageId : null, target.type === 'message' ? target.attachmentId : null);
  const filename = target.filename ?? data?.filename ?? 'Attachment';
  const contentType = target.contentType ?? data?.contentType ?? '';
  const size = target.size ?? data?.size;
  const openUrl = target.type === 'message' ? attachmentUrl(target.messageId, target.attachmentId) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2.5 px-4 pt-3 pb-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-fill">
          <FileGlyph contentType={contentType} filename={filename} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold text-fg" title={filename}>
            {filename}
          </span>
          <span className="text-xs text-fg-3">{size ? formatBytes(size) : target.type === 'local' ? 'Local file' : ' '}</span>
        </div>
        {onUseInAi && (
          <Button size="xs" variant={inAi ? 'secondary' : 'ghost'} icon={<Sparkles className="size-3.5" />} onClick={onUseInAi} className={cn(inAi && 'text-accent-text')}>
            {inAi ? 'Used by AI' : 'Use in AI draft'}
          </Button>
        )}
        {openUrl && (
          <IconButton label="Open in new tab" size="sm" onClick={() => window.open(openUrl, '_blank', 'noopener')}>
            <ExternalLink />
          </IconButton>
        )}
        <IconButton label="Close preview" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {target.type === 'message' ? <MessageAttachmentPreview key={`${target.messageId}:${target.attachmentId}`} target={target} /> : <LocalFilePreview key={target.key} target={target} />}
    </div>
  );
}
