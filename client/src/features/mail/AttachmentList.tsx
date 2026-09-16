import { Download, Eye } from 'lucide-react';
import type { AttachmentMeta, MessageDetail } from '@shared/types';
import { attachmentUrl } from '@/lib/api';
import { cn, formatBytes } from '@/lib/utils';
import { FileTypeIcon, fileKind, fileKindLabel } from './icons';

export interface AttachmentRef {
  message: MessageDetail;
  attachment: AttachmentMeta;
}

/** Attachments that deserve a chip (inline images referenced by the body are hidden). */
export function visibleAttachments(message: MessageDetail, inlineIds?: Set<string>): AttachmentMeta[] {
  return message.attachments.filter((a) => !(a.inline && a.contentId && (inlineIds ? inlineIds.has(a.id) : message.html?.includes(`cid:${a.contentId.replace(/^<|>$/g, '')}`))));
}

export function AttachmentList({
  message,
  attachments,
  activeId,
  onOpen,
}: {
  message: MessageDetail;
  attachments: AttachmentMeta[];
  activeId?: string | null;
  onOpen: (ref: AttachmentRef) => void;
}) {
  if (!attachments.length) return null;
  const total = attachments.reduce((s, a) => s + a.size, 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 px-1 text-xs text-fg-3">
        <span className="font-medium text-fg-2">
          {attachments.length} attachment{attachments.length === 1 ? '' : 's'}
        </span>
        <span aria-hidden>·</span>
        <span>{formatBytes(total)}</span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
        {attachments.map((a) => {
          const active = activeId === a.id;
          const image = fileKind(a.contentType, a.filename) === 'image';
          return (
            <div
              key={a.id}
              className={cn(
                'group relative flex items-center gap-3 rounded-[14px] border bg-glass-strong px-2.5 py-2 transition-[border-color,box-shadow,background] duration-150',
                active ? 'border-accent shadow-[0_0_0_3px_var(--accent-soft)]' : 'border-separator hover:border-input-border hover:bg-fill-hover',
              )}
            >
              <button type="button" onClick={() => onOpen({ message, attachment: a })} className="absolute inset-0 rounded-[14px]" aria-label={`Preview ${a.filename}`} />
              {image ? (
                <span className="pointer-events-none relative size-10 shrink-0 overflow-hidden rounded-[10px] bg-fill-active">
                  <img src={attachmentUrl(message.id, a.id)} alt="" loading="lazy" className="size-full object-cover" />
                </span>
              ) : (
                <FileTypeIcon contentType={a.contentType} filename={a.filename} size={40} />
              )}
              <span className="pointer-events-none relative min-w-0 flex-1">
                <span className="block truncate text-[0.8125rem] leading-5 font-medium text-fg" title={a.filename}>
                  {a.filename || 'Untitled'}
                </span>
                <span className="block text-xs text-fg-3">
                  {fileKindLabel(a.contentType, a.filename)} · {formatBytes(a.size)}
                </span>
              </span>
              <span className="relative flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <span className="flex size-7 items-center justify-center rounded-lg text-fg-2" aria-hidden>
                  <Eye className="size-4" />
                </span>
                <a
                  href={attachmentUrl(message.id, a.id, 'attachment')}
                  download={a.filename}
                  onClick={(e) => e.stopPropagation()}
                  className="flex size-7 items-center justify-center rounded-lg text-fg-2 hover:bg-fill-active hover:text-fg"
                  aria-label={`Download ${a.filename}`}
                  title="Download"
                >
                  <Download className="size-4" />
                </a>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
