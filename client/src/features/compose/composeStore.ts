import { create } from 'zustand';
import type { OutboxItem, SendRequest, SendResponse, UploadedFile } from '@shared/types';

export interface TrackedSend {
  outboxId: string;
  request: SendRequest;
  response: SendResponse;
  /** Client clock when the send response arrived — countdown is based on this (immune to clock skew). */
  receivedAt: number;
}

interface ComposeLocalState {
  sends: Record<string, TrackedSend>;
  /** Latest outbox status per id (may arrive before the POST /send response resolves). */
  statuses: Record<string, OutboxItem>;
  /** Metadata for uploads made in this session, so restored drafts show real file names. */
  uploads: Record<string, UploadedFile>;
  /** Windows with changes that are not yet saved as a draft. */
  unsaved: Record<string, boolean>;
  trackSend: (send: TrackedSend) => void;
  updateStatus: (item: OutboxItem) => void;
  rememberUpload: (file: UploadedFile) => void;
  setUnsaved: (windowId: string, unsaved: boolean) => void;
}

export const useComposeLocal = create<ComposeLocalState>((set) => ({
  sends: {},
  statuses: {},
  uploads: {},
  unsaved: {},
  trackSend: (send) => set((s) => ({ sends: { ...s.sends, [send.outboxId]: send } })),
  updateStatus: (item) => set((s) => ({ statuses: { ...s.statuses, [item.id]: item } })),
  rememberUpload: (file) => set((s) => ({ uploads: { ...s.uploads, [file.id]: file } })),
  setUnsaved: (windowId, unsaved) =>
    set((s) => {
      if (!!s.unsaved[windowId] === unsaved) return s;
      const next = { ...s.unsaved };
      if (unsaved) next[windowId] = true;
      else delete next[windowId];
      return { unsaved: next };
    }),
}));

/** Local File objects for uploads (by uploadId) so previews still work after Undo send restores a draft. */
export const localUploadFiles = new Map<string, File>();

/* Navigation bridge: the undo-send toast renders inside <Toaster>, outside the router. */
let navigateFn: ((to: string) => void) | null = null;
export function setComposeNavigate(fn: ((to: string) => void) | null) {
  navigateFn = fn;
}
export function composeNavigate(to: string) {
  if (navigateFn) navigateFn(to);
  else window.location.assign(to);
}
