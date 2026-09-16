export type AttachmentItem =
  | {
      key: string;
      kind: 'upload';
      status: 'uploading' | 'done' | 'error';
      progress: number;
      filename: string;
      size: number;
      contentType: string;
      uploadId?: string;
      /** Local file (for client-side preview and retry) — absent for cloud/restored uploads. */
      file?: File;
      error?: string;
      source?: 'local' | 'cloud' | 'restored';
    }
  | {
      key: string;
      kind: 'forward';
      messageId: string;
      attachmentId: string;
      filename: string;
      size: number;
      contentType: string;
    };

export type PreviewTarget =
  | { type: 'message'; messageId: string; attachmentId: string; filename?: string; contentType?: string; size?: number }
  | { type: 'local'; key: string; file: File; filename: string; contentType: string; size: number };

export function previewKey(t: PreviewTarget | null): string | null {
  if (!t) return null;
  return t.type === 'message' ? `m:${t.messageId}:${t.attachmentId}` : `l:${t.key}`;
}
