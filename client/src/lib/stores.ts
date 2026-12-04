import { create } from 'zustand';
import type { Address, ComposeMode, SendRequest, SearchScope, UnifiedMailbox } from '@shared/types';

/* ───────── Settings modal ("Account" menu → Settings) ───────── */

export type SettingsSection =
  | 'profile'
  | 'accounts'
  | 'signatures'
  | 'filters'
  | 'appearance'
  | 'reading'
  | 'sending'
  | 'notifications'
  | 'ai'
  | 'spam'
  | 'integrations'
  | 'security'
  | 'users'
  | 'data'
  | 'autoreply'
  | 'templates'
  | 'quicksteps'
  | 'groups'
  | 'blocked';

interface SettingsModalState {
  open: boolean;
  section: SettingsSection;
  /** Optional deep-link payload, e.g. { accountId } to focus a linked account */
  params: Record<string, string>;
  openSettings: (section?: SettingsSection, params?: Record<string, string>) => void;
  closeSettings: () => void;
  setSection: (section: SettingsSection) => void;
}

export const useSettingsModal = create<SettingsModalState>((set) => ({
  open: false,
  section: 'profile',
  params: {},
  openSettings: (section = 'profile', params = {}) => set({ open: true, section, params }),
  closeSettings: () => set({ open: false, params: {} }),
  setSection: (section) => set({ section, params: {} }),
}));

/* ───────── Composer ───────── */

export interface ComposerInit {
  mode: ComposeMode;
  /** Message being replied to / forwarded */
  relatedMessageId?: string;
  accountId?: string;
  to?: Address[];
  cc?: Address[];
  bcc?: Address[];
  subject?: string;
  html?: string;
  draftId?: string;
  /** Full request to restore (e.g. after "Undo send") */
  restore?: SendRequest;
  /** Open with this attachment previewed side-by-side (draft while viewing the file) */
  viewAttachment?: { messageId: string; attachmentId: string };
  /** Prefill body with an AI draft immediately */
  aiInstruction?: string;
  /** "Continue editing" a draft stored on the mail server: it is removed from Drafts once this message is sent */
  replacesMessageId?: string;
  /** Files already attached to that server draft (re-attached from the stored message) */
  attachments?: { messageId: string; attachmentId: string; filename: string; size: number; contentType: string }[];
}

export interface ComposerWindow {
  /**
   * Where it has been dragged to, relative to where it would otherwise sit.
   *
   * Composers dock bottom-right and stack. Once one has been moved it stops taking part in that stacking and
   * stays where it was put, because a window that slides back to the corner when another opens is worse than
   * one that never moved.
   */
  offset?: { x: number; y: number };
  id: string;
  init: ComposerInit;
  minimized: boolean;
  maximized: boolean;
}

interface ComposerState {
  windows: ComposerWindow[];
  openComposer: (init: ComposerInit) => string;
  closeComposer: (id: string) => void;
  toggleMinimize: (id: string) => void;
  /** Drag a composer around the window; undefined puts it back in the corner. */
  moveWindow: (id: string, offset: { x: number; y: number } | undefined) => void;
  toggleMaximize: (id: string) => void;
}

export const useComposer = create<ComposerState>((set) => ({
  windows: [],
  openComposer: (init) => {
    const id = Math.random().toString(36).slice(2, 10);
    set((s) => ({
      // Max 3 open composers; newest is focused & expanded.
      windows: [...s.windows.map((w) => ({ ...w, minimized: true })), { id, init, minimized: false, maximized: false }].slice(-3),
    }));
    return id;
  },
  closeComposer: (id) => set((s) => ({ windows: s.windows.filter((w) => w.id !== id) })),
  toggleMinimize: (id) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, minimized: !w.minimized } : w)) })),
  moveWindow: (id, offset) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, offset } : w)) })),
  toggleMaximize: (id) =>
    set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, maximized: !w.maximized, minimized: false } : w)) })),
}));

/* ───────── Current mail context (used by the global search scope picker) ───────── */

interface MailContextState {
  accountId: string | null;
  folderId: string | null;
  mailbox: UnifiedMailbox | null;
  searchScope: SearchScope;
  setContext: (ctx: { accountId: string | null; folderId: string | null; mailbox: UnifiedMailbox | null }) => void;
  setSearchScope: (scope: SearchScope) => void;
}

export const useMailContext = create<MailContextState>((set) => ({
  accountId: null,
  folderId: null,
  mailbox: 'inbox',
  searchScope: 'all',
  setContext: (ctx) => set(ctx),
  setSearchScope: (searchScope) => set({ searchScope }),
}));
