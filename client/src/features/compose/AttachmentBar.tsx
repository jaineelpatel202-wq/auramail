import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Cloud,
  Eye,
  File as FileIcon,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  HardDrive,
  LoaderCircle,
  Paperclip,
  RotateCcw,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { AttachmentMeta, CloudFile, UploadedFile } from '@shared/types';
import { Button, IconButton, Input, SegmentedControl, Spinner } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import { cn, formatBytes, timeAgo } from '@/lib/utils';
import { Floating } from './Floating';
import { useCloudFiles, useIntegrations } from './composeApi';
import { TOTAL_WARN_BYTES, fileKind } from './composeUtils';
import type { AttachmentItem } from './composeTypes';

export function FileGlyph({ contentType, filename, className }: { contentType: string; filename: string; className?: string }) {
  const kind = fileKind(contentType, filename);
  const cls = cn('size-4 shrink-0', className);
  if (kind === 'image') return <FileImage className={cn(cls, 'text-info')} strokeWidth={1.9} />;
  if (kind === 'pdf') return <FileText className={cn(cls, 'text-danger')} strokeWidth={1.9} />;
  if (kind === 'sheet') return <FileSpreadsheet className={cn(cls, 'text-success')} strokeWidth={1.9} />;
  if (kind === 'doc' || kind === 'text') return <FileText className={cn(cls, 'text-info')} strokeWidth={1.9} />;
  if (kind === 'archive') return <FileArchive className={cn(cls, 'text-warning')} strokeWidth={1.9} />;
  return <FileIcon className={cn(cls, 'text-fg-2')} strokeWidth={1.9} />;
}

export function canPreview(item: AttachmentItem): boolean {
  if (item.kind === 'forward') return true;
  if (!item.file) return false;
  const k = fileKind(item.contentType, item.filename);
  return k === 'image' || k === 'pdf' || k === 'text' || (k === 'sheet' && /\.(csv|tsv)$/i.test(item.filename));
}

export function AttachmentBar({
  items,
  onRemove,
  onView,
  onRetry,
  activePreviewKey,
}: {
  items: AttachmentItem[];
  onRemove: (key: string) => void;
  onView: (item: AttachmentItem) => void;
  onRetry: (key: string) => void;
  activePreviewKey?: string | null;
}) {
  if (!items.length) return null;
  const total = items.reduce((sum, a) => sum + (a.size || 0), 0);
  return (
    <div className="flex flex-col gap-2 px-5 pt-2 pb-1">
      <div className="flex flex-wrap gap-2">
        <AnimatePresence initial={false}>
          {items.map((a) => {
            const uploading = a.kind === 'upload' && a.status === 'uploading';
            const failed = a.kind === 'upload' && a.status === 'error';
            const pk = a.kind === 'forward' ? `m:${a.messageId}:${a.attachmentId}` : `l:${a.key}`;
            return (
              <motion.div
                key={a.key}
                layout="position"
                initial={{ opacity: 0, scale: 0.94, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className={cn(
                  'group relative flex h-9 max-w-[260px] items-center gap-2 overflow-hidden rounded-[11px] bg-fill pl-2.5 pr-1 text-[0.8125rem] ring-1 ring-transparent transition-colors',
                  failed && 'bg-danger/8 ring-danger/30',
                  activePreviewKey === pk && 'ring-accent/50 bg-accent-soft',
                )}
                title={failed ? a.error : a.filename}
              >
                {uploading ? <LoaderCircle className="size-4 shrink-0 animate-spin text-accent-text" /> : failed ? <TriangleAlert className="size-4 shrink-0 text-danger" /> : <FileGlyph contentType={a.contentType} filename={a.filename} />}
                <span className="min-w-0 truncate font-medium text-fg">{a.filename}</span>
                <span className="shrink-0 text-xs text-fg-3">
                  {uploading ? `${Math.round((a.kind === 'upload' ? a.progress : 1) * 100)}%` : failed ? 'Failed' : a.size ? formatBytes(a.size) : a.kind === 'forward' ? 'Forwarded' : ''}
                </span>
                <span className="flex shrink-0 items-center">
                  {failed && a.kind === 'upload' && a.file && (
                    <IconButton label="Retry upload" size="sm" onClick={() => onRetry(a.key)} className="size-6 [&_svg]:size-3.5">
                      <RotateCcw />
                    </IconButton>
                  )}
                  {!uploading && !failed && canPreview(a) && (
                    <IconButton label={`View ${a.filename}`} size="sm" onClick={() => onView(a)} className="size-6 [&_svg]:size-3.5">
                      <Eye />
                    </IconButton>
                  )}
                  <IconButton label={`Remove ${a.filename}`} size="sm" onClick={() => onRemove(a.key)} className="size-6 [&_svg]:size-3.5">
                    <X />
                  </IconButton>
                </span>
                {uploading && a.kind === 'upload' && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-fill-active">
                    <span className="block h-full bg-accent transition-[width] duration-200" style={{ width: `${Math.max(4, a.progress * 100)}%` }} />
                  </span>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      {total > TOTAL_WARN_BYTES && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-warning">
          <TriangleAlert className="size-3.5" strokeWidth={2} />
          Attachments total {formatBytes(total)} — many mail servers reject messages over 25 MB.
        </p>
      )}
    </div>
  );
}

/** Attachments of the message being replied to — view them side-by-side while drafting. */
export function RelatedAttachmentsStrip({
  messageId,
  attachments,
  onView,
  activePreviewKey,
}: {
  messageId: string;
  attachments: AttachmentMeta[];
  onView: (a: AttachmentMeta) => void;
  activePreviewKey?: string | null;
}) {
  if (!attachments.length) return null;
  return (
    <div className="flex items-center gap-2 overflow-x-auto px-5 py-1.5 [scrollbar-width:none]">
      <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-fg-3">
        <Paperclip className="size-3.5" strokeWidth={1.9} />
        In original
      </span>
      {attachments.map((a) => {
        const active = activePreviewKey === `m:${messageId}:${a.id}`;
        return (
          <button
            key={a.id}
            type="button"
            onClick={() => onView(a)}
            title={`View ${a.filename} while you write`}
            className={cn(
              'inline-flex h-7 max-w-[220px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors',
              active ? 'bg-accent-soft text-accent-text' : 'bg-fill text-fg hover:bg-fill-hover',
            )}
          >
            <FileGlyph contentType={a.contentType} filename={a.filename} className="size-3.5" />
            <span className="truncate">{a.filename}</span>
            <Eye className={cn('size-3.5 shrink-0', active ? 'text-accent-text' : 'text-fg-3')} strokeWidth={1.9} />
          </button>
        );
      })}
    </div>
  );
}

const PROVIDER_LABEL: Record<CloudFile['provider'], string> = {
  google_drive: 'Google Drive',
  onedrive: 'OneDrive',
  dropbox: 'Dropbox',
};

/** "Attach from cloud" — Google Drive / OneDrive / Dropbox via the integrations API. */
export function CloudAttachButton({ onAttached }: { onAttached: (file: UploadedFile) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const { data: integrations, isLoading, isError } = useIntegrations(open);
  const connected: CloudFile['provider'][] = [];
  if (integrations?.google.connected) connected.push('google_drive');
  if (integrations?.microsoft.connected) connected.push('onedrive');
  if (integrations?.dropbox.connected) connected.push('dropbox');
  const [provider, setProvider] = useState<CloudFile['provider'] | null>(null);
  const current = provider && connected.includes(provider) ? provider : (connected[0] ?? null);
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const files = useCloudFiles(open ? current : null, dq);
  const [attaching, setAttaching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openSettings = useSettingsModal((s) => s.openSettings);

  const attach = async (f: CloudFile) => {
    setAttaching(f.id);
    setError(null);
    try {
      const uploaded = await post<UploadedFile>('/cloud/attach', { provider: f.provider, fileId: f.id });
      onAttached(uploaded);
      setOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAttaching(null);
    }
  };

  return (
    <>
      <IconButton ref={anchor} label="Attach from cloud storage" size="md" active={open} onClick={() => setOpen((o) => !o)}>
        <Cloud strokeWidth={1.9} />
      </IconButton>
      <Floating open={open} onClose={() => setOpen(false)} anchorRef={anchor} side="top" width={360} className="p-3" preserveSelection={false}>
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-fg">Attach from cloud</span>
            {connected.length > 1 && current && (
              <SegmentedControl
                size="sm"
                value={current}
                onChange={(v) => setProvider(v)}
                options={connected.map((p) => ({ value: p, label: PROVIDER_LABEL[p].split(' ')[0] }))}
              />
            )}
          </div>
          {isLoading ? (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          ) : isError || connected.length === 0 ? (
            <div className="flex flex-col items-start gap-2 rounded-xl bg-fill px-3 py-3">
              <p className="flex items-center gap-2 text-sm font-medium text-fg">
                <HardDrive className="size-4 text-fg-2" strokeWidth={1.9} />
                {isError ? 'Cloud storage is unavailable' : 'No cloud storage connected'}
              </p>
              <p className="text-[0.8125rem] leading-snug text-fg-2">Connect Google Drive, OneDrive or Dropbox to attach files straight from your cloud.</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setOpen(false);
                  openSettings('integrations');
                }}
              >
                Open integrations
              </Button>
            </div>
          ) : (
            <>
              <Input leftIcon={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${current ? PROVIDER_LABEL[current] : ''}`} autoFocus />
              <div className="scroll-area -mx-1 flex max-h-72 flex-col">
                {files.isLoading ? (
                  <div className="flex justify-center py-6">
                    <Spinner />
                  </div>
                ) : files.isError ? (
                  <p className="px-2 py-4 text-center text-[0.8125rem] text-danger">{errorMessage(files.error)}</p>
                ) : !files.data?.length ? (
                  <p className="px-2 py-6 text-center text-[0.8125rem] text-fg-2">{dq ? 'No files match your search.' : 'No files found.'}</p>
                ) : (
                  files.data.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      disabled={!!attaching}
                      onClick={() => void attach(f)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-fill-hover disabled:opacity-60"
                    >
                      {attaching === f.id ? <LoaderCircle className="size-4 shrink-0 animate-spin text-accent-text" /> : <FileGlyph contentType={f.mimeType} filename={f.name} />}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium text-fg">{f.name}</span>
                        <span className="text-xs text-fg-3">
                          {f.size ? formatBytes(f.size) : '—'} · {timeAgo(f.modifiedAt)}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
              {error && <p className="text-xs font-medium text-danger">{error}</p>}
            </>
          )}
        </div>
      </Floating>
    </>
  );
}
