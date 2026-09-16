import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ChevronLeft, ChevronRight, Cloud, CloudUpload, Download, ExternalLink, PenLine, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { AttachmentPreview as AttachmentPreviewData } from '@shared/types';
import { Button, EmptyState, IconButton, MenuItem, MenuLabel, MenuSeparator, Popover, Skeleton, Spinner } from '@/components/ui';
import { attachmentUrl, errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useComposer, useSettingsModal } from '@/lib/stores';
import { cn, formatBytes } from '@/lib/utils';
import type { AttachmentRef } from './AttachmentList';
import { SandboxedHtml } from './EmailBody';
import { buildSrcDoc, sanitizeFragment } from './emailHtml';
import { FileTypeIcon, fileKind, fileKindLabel } from './icons';
import { useIntegrations } from './mailApi';

type CloudProvider = 'google_drive' | 'dropbox' | 'onedrive';

const PROVIDERS: { id: CloudProvider; label: string; key: 'google' | 'dropbox' | 'microsoft' }[] = [
  { id: 'google_drive', label: 'Google Drive', key: 'google' },
  { id: 'dropbox', label: 'Dropbox', key: 'dropbox' },
  { id: 'onedrive', label: 'OneDrive', key: 'microsoft' },
];

export function AttachmentPreview({
  target,
  siblings,
  onNavigate,
  onClose,
}: {
  target: AttachmentRef;
  siblings: AttachmentRef[];
  onNavigate: (ref: AttachmentRef) => void;
  onClose: () => void;
}) {
  const { message, attachment } = target;
  const kind = fileKind(attachment.contentType, attachment.filename);
  const direct = kind === 'image' || kind === 'pdf';
  const openComposer = useComposer((s) => s.openComposer);
  const index = siblings.findIndex((s) => s.message.id === message.id && s.attachment.id === attachment.id);

  const preview = useQuery({
    queryKey: qk.attachmentPreview(message.id, attachment.id),
    queryFn: ({ signal }) => get<AttachmentPreviewData>(`/attachments/${encodeURIComponent(message.id)}/${encodeURIComponent(attachment.id)}/preview`, undefined, signal),
    enabled: !direct,
    staleTime: 10 * 60_000,
    retry: 1,
  });

  const replyWithFile = () =>
    openComposer({ mode: 'reply', relatedMessageId: message.id, accountId: message.accountId, viewAttachment: { messageId: message.id, attachmentId: attachment.id } });

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      {/* header */}
      <div className="flex shrink-0 items-center gap-3 px-4 pt-3.5 pb-3 hairline-b">
        <FileTypeIcon contentType={attachment.contentType} filename={attachment.filename} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-fg" title={attachment.filename}>
            {attachment.filename || 'Attachment'}
          </div>
          <div className="truncate text-xs text-fg-3">
            {fileKindLabel(attachment.contentType, attachment.filename)} · {formatBytes(attachment.size)}
            {siblings.length > 1 && index >= 0 && ` · ${index + 1} of ${siblings.length}`}
          </div>
        </div>
        {siblings.length > 1 && (
          <div className="flex items-center">
            <IconButton label="Previous attachment" size="sm" disabled={index <= 0} onClick={() => onNavigate(siblings[index - 1])}>
              <ChevronLeft />
            </IconButton>
            <IconButton label="Next attachment" size="sm" disabled={index < 0 || index >= siblings.length - 1} onClick={() => onNavigate(siblings[index + 1])}>
              <ChevronRight />
            </IconButton>
          </div>
        )}
        <IconButton label="Close preview (Esc)" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </div>

      {/* actions */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2.5 hairline-b">
        <Button variant="primary" size="sm" icon={<PenLine className="size-3.5" />} onClick={replyWithFile}>
          Reply with this file in view
        </Button>
        <a
          href={attachmentUrl(message.id, attachment.id, 'attachment')}
          download={attachment.filename}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input-border bg-glass-strong px-3 text-[0.8125rem] font-medium text-fg transition-colors hover:bg-fill-hover"
        >
          <Download className="size-3.5" />
          Download
        </a>
        <SaveToCloud messageId={message.id} attachmentId={attachment.id} />
        {direct && (
          <a
            href={attachmentUrl(message.id, attachment.id)}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[0.8125rem] font-medium text-fg-2 hover:bg-fill-hover hover:text-fg"
            title="Open in new tab"
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>

      {/* body */}
      <div className="relative min-h-0 flex-1">
        {kind === 'image' ? (
          <ImageView src={attachmentUrl(message.id, attachment.id)} alt={attachment.filename} />
        ) : kind === 'pdf' ? (
          <iframe title={attachment.filename} src={attachmentUrl(message.id, attachment.id)} className="size-full border-0 bg-paper" />
        ) : preview.isLoading ? (
          <div className="flex flex-col gap-3 p-6" aria-busy>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-3/4" />
            <div className="mt-2 flex items-center gap-2 text-xs text-fg-3">
              <Spinner size={14} /> Preparing preview…
            </div>
          </div>
        ) : preview.isError ? (
          <EmptyState
            icon={<AlertTriangle />}
            title="Preview unavailable"
            description={errorMessage(preview.error)}
            action={<DownloadButton messageId={message.id} attachmentId={attachment.id} filename={attachment.filename} />}
          />
        ) : preview.data ? (
          <PreviewBody data={preview.data} messageId={message.id} attachmentId={attachment.id} />
        ) : null}
      </div>
    </div>
  );
}

function DownloadButton({ messageId, attachmentId, filename }: { messageId: string; attachmentId: string; filename: string }) {
  return (
    <a
      href={attachmentUrl(messageId, attachmentId, 'attachment')}
      download={filename}
      className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover"
    >
      <Download className="size-4" /> Download file
    </a>
  );
}

function PreviewBody({ data, messageId, attachmentId }: { data: AttachmentPreviewData; messageId: string; attachmentId: string }) {
  switch (data.kind) {
    case 'image':
      return <ImageView src={attachmentUrl(messageId, attachmentId)} alt={data.filename} />;
    case 'pdf':
      return <iframe title={data.filename} src={attachmentUrl(messageId, attachmentId)} className="size-full border-0 bg-paper" />;
    case 'html':
      return <HtmlView html={data.html ?? ''} title={data.filename} truncated={data.truncated} />;
    case 'text':
      return (
        <div className="scroll-area h-full">
          {data.truncated && <TruncatedNote />}
          <pre className="px-6 py-5 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap break-words text-fg">{data.text}</pre>
        </div>
      );
    case 'table':
      return <TableView sheets={data.sheets ?? []} truncated={data.truncated} />;
    default:
      return (
        <EmptyState
          icon={<FileTypeIcon contentType={data.contentType} filename={data.filename} size={28} className="bg-transparent" />}
          title="No preview for this file type"
          description="Download it to open with an app on your device."
          action={<DownloadButton messageId={messageId} attachmentId={attachmentId} filename={data.filename} />}
        />
      );
  }
}

function TruncatedNote() {
  return <div className="mx-4 mt-3 rounded-lg bg-fill px-3 py-1.5 text-xs text-fg-2">Large file — showing the first part only. Download for the full content.</div>;
}

function ImageView({ src, alt }: { src: string; alt: string }) {
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <EmptyState icon={<AlertTriangle />} title="Couldn't load image" />;
  return (
    <div className={cn('scroll-area relative h-full bg-fill', !zoom && 'flex items-center justify-center p-6')}>
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        onClick={() => setZoom((z) => !z)}
        className={cn('rounded-lg shadow-[0_10px_40px_-12px_rgba(0,0,0,0.35)] transition-transform', zoom ? 'max-w-none cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain')}
      />
      <div className="absolute right-3 bottom-3">
        <IconButton label={zoom ? 'Fit to pane' : 'Actual size'} variant="glass" size="sm" onClick={() => setZoom((z) => !z)}>
          {zoom ? <ZoomOut /> : <ZoomIn />}
        </IconButton>
      </div>
    </div>
  );
}

function HtmlView({ html, title, truncated }: { html: string; title: string; truncated?: boolean }) {
  const srcDoc = useMemo(() => buildSrcDoc(sanitizeFragment(html), { blockRemote: true, adaptiveDark: false }), [html]);
  return (
    <div className="scroll-area h-full bg-fill p-4">
      {truncated && <TruncatedNote />}
      <div className="mx-auto max-w-[820px] overflow-hidden rounded-[14px] bg-paper shadow-[0_0_0_1px_rgba(15,23,42,0.06),0_12px_36px_-16px_rgba(15,23,42,0.35)]">
        <SandboxedHtml srcDoc={srcDoc} title={title} />
      </div>
    </div>
  );
}

function TableView({ sheets, truncated }: { sheets: { name: string; rows: string[][] }[]; truncated?: boolean }) {
  const [active, setActive] = useState(0);
  const sheet = sheets[active] ?? sheets[0];
  if (!sheet) return <EmptyState title="Empty spreadsheet" />;
  const [header, ...rows] = sheet.rows;
  const cols = Math.max(header?.length ?? 0, ...rows.map((r) => r.length));
  return (
    <div className="flex h-full min-h-0 flex-col">
      {sheets.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto px-3 pt-2.5 pb-2 hairline-b" role="tablist">
          {sheets.map((s, i) => (
            <button
              key={`${s.name}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === active}
              onClick={() => setActive(i)}
              className={cn('h-7 shrink-0 rounded-lg px-3 text-xs font-medium transition-colors', i === active ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-fill-hover hover:text-fg')}
            >
              {s.name || `Sheet ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      {truncated && <TruncatedNote />}
      <div className="scroll-area min-h-0 flex-1">
        <table className="min-w-full border-separate border-spacing-0 text-[0.8125rem]">
          {header && (
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 w-10 border-r border-b border-separator bg-glass-strong px-2 py-2 text-right text-[0.6875rem] font-medium text-fg-3" />
                {Array.from({ length: cols }).map((_, c) => (
                  <th key={c} className="sticky top-0 z-10 border-r border-b border-separator bg-glass-strong px-3 py-2 text-left font-semibold whitespace-nowrap text-fg backdrop-blur">
                    {header[c] ?? ''}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="hover:bg-fill-hover">
                <td className="sticky left-0 border-r border-b border-separator bg-glass-strong px-2 py-1.5 text-right text-[0.6875rem] text-fg-3 tabular-nums">{r + 2}</td>
                {Array.from({ length: cols }).map((_, c) => (
                  <td key={c} className="max-w-[320px] truncate border-r border-b border-separator px-3 py-1.5 text-fg" title={row[c] ?? ''}>
                    {row[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="px-4 py-6 text-sm text-fg-3">No rows.</p>}
      </div>
    </div>
  );
}

function SaveToCloud({ messageId, attachmentId }: { messageId: string; attachmentId: string }) {
  const { data: integrations } = useIntegrations();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const [saving, setSaving] = useState<CloudProvider | null>(null);

  const save = async (provider: CloudProvider, label: string) => {
    setSaving(provider);
    try {
      const res = await post<{ ok: boolean; url?: string }>('/cloud/save-attachment', { provider, messageId, attachmentId });
      toast.success(`Saved to ${label}`, res.url ? { action: { label: 'Open', onClick: () => window.open(res.url, '_blank', 'noopener,noreferrer') } } : undefined);
    } catch (err) {
      toast.error(`Couldn't save to ${label}`, {
        description: errorMessage(err),
        action: { label: 'Connect', onClick: () => openSettings('integrations') },
      });
    } finally {
      setSaving(null);
    }
  };

  return (
    <Popover
      width={248}
      trigger={({ toggle, ref, open }) => (
        <Button ref={ref} size="sm" variant="secondary" onClick={toggle} aria-expanded={open} loading={!!saving} icon={<CloudUpload className="size-3.5" />}>
          Save to cloud
        </Button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Save a copy to</MenuLabel>
          {PROVIDERS.map((p) => {
            const connected = integrations ? integrations[p.key].connected : false;
            return (
              <MenuItem
                key={p.id}
                icon={<Cloud />}
                shortcut={integrations ? (connected ? 'Connected' : 'Not connected') : undefined}
                onClick={() => {
                  close();
                  if (integrations && !connected) {
                    toast(`${p.label} isn't connected`, { description: 'Connect it in Settings → Calendar & cloud.', action: { label: 'Open settings', onClick: () => openSettings('integrations') } });
                    return;
                  }
                  void save(p.id, p.label);
                }}
              >
                {p.label}
              </MenuItem>
            );
          })}
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              close();
              openSettings('integrations');
            }}
          >
            Manage integrations…
          </MenuItem>
        </>
      )}
    </Popover>
  );
}
