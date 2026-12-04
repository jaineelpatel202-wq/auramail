import {
  AlarmClock,
  Archive,
  File,
  FileArchive,
  FileCode,
  FileImage,
  FilePen,
  FileSpreadsheet,
  FileText,
  Flag,
  Folder,
  Inbox,
  MailOpen,
  Mails,
  Music,
  Presentation,
  Send,
  ShieldAlert,
  Trash2,
  Video,
  type LucideIcon,
} from 'lucide-react';
import type { SpecialUse, UnifiedMailbox } from '@shared/types';
import { cn } from '@/lib/utils';

export const MAILBOX_ICONS: Record<UnifiedMailbox | SpecialUse | 'folder', LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: FilePen,
  flagged: Flag,
  unread: MailOpen,
  junk: ShieldAlert,
  archive: Archive,
  trash: Trash2,
  all: Mails,
  snoozed: AlarmClock,
  folder: Folder,
};

export function MailboxIcon({ kind, className, strokeWidth = 1.9 }: { kind: UnifiedMailbox | SpecialUse | 'folder' | null | undefined; className?: string; strokeWidth?: number }) {
  const Icon = MAILBOX_ICONS[kind ?? 'folder'] ?? Folder;
  return <Icon className={className} strokeWidth={strokeWidth} />;
}

export type FileKind = 'image' | 'pdf' | 'sheet' | 'doc' | 'slides' | 'text' | 'code' | 'archive' | 'audio' | 'video' | 'other';

export function fileKind(contentType: string, filename: string): FileKind {
  const ct = (contentType || '').toLowerCase();
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (ct.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'avif'].includes(ext)) return 'image';
  if (ct === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (ct.includes('spreadsheet') || ct.includes('excel') || ct === 'text/csv' || ['xlsx', 'xls', 'csv', 'tsv', 'ods', 'numbers'].includes(ext)) return 'sheet';
  if (ct.includes('presentation') || ct.includes('powerpoint') || ['pptx', 'ppt', 'key', 'odp'].includes(ext)) return 'slides';
  if (ct.includes('wordprocessing') || ct.includes('msword') || ['docx', 'doc', 'odt', 'rtf', 'pages'].includes(ext)) return 'doc';
  if (ct.includes('zip') || ct.includes('compressed') || ct.includes('tar') || ['zip', 'rar', '7z', 'gz', 'tgz', 'tar'].includes(ext)) return 'archive';
  if (ct.startsWith('audio/')) return 'audio';
  if (ct.startsWith('video/')) return 'video';
  if (['json', 'xml', 'html', 'htm', 'js', 'ts', 'css', 'yml', 'yaml', 'sql', 'py', 'sh'].includes(ext) || ct.includes('json') || ct.includes('xml')) return 'code';
  if (ct.startsWith('text/') || ['txt', 'md', 'log', 'ics', 'vcf', 'eml'].includes(ext)) return 'text';
  return 'other';
}

const KIND_META: Record<FileKind, { icon: LucideIcon; tile: string; label: string }> = {
  image: { icon: FileImage, tile: 'bg-violet-500/14 text-violet-700 dark:text-violet-300', label: 'Image' },
  pdf: { icon: FileText, tile: 'bg-rose-500/14 text-rose-700 dark:text-rose-300', label: 'PDF' },
  sheet: { icon: FileSpreadsheet, tile: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', label: 'Spreadsheet' },
  doc: { icon: FileText, tile: 'bg-blue-500/14 text-blue-700 dark:text-blue-300', label: 'Document' },
  slides: { icon: Presentation, tile: 'bg-orange-500/15 text-orange-700 dark:text-orange-300', label: 'Slides' },
  text: { icon: FileText, tile: 'bg-fill-active text-fg-2', label: 'Text' },
  code: { icon: FileCode, tile: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300', label: 'Code' },
  archive: { icon: FileArchive, tile: 'bg-amber-500/18 text-amber-800 dark:text-amber-300', label: 'Archive' },
  audio: { icon: Music, tile: 'bg-pink-500/14 text-pink-700 dark:text-pink-300', label: 'Audio' },
  video: { icon: Video, tile: 'bg-indigo-500/14 text-indigo-700 dark:text-indigo-300', label: 'Video' },
  other: { icon: File, tile: 'bg-fill-active text-fg-2', label: 'File' },
};

export function fileKindLabel(contentType: string, filename: string): string {
  const ext = filename.includes('.') ? filename.split('.').pop()!.toUpperCase() : '';
  return ext && ext.length <= 5 ? ext : KIND_META[fileKind(contentType, filename)].label;
}

export function FileTypeIcon({ contentType, filename, size = 36, className }: { contentType: string; filename: string; size?: number; className?: string }) {
  const meta = KIND_META[fileKind(contentType, filename)];
  const Icon = meta.icon;
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-[10px]', meta.tile, className)} style={{ width: size, height: size }} aria-hidden>
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.9} />
    </span>
  );
}
