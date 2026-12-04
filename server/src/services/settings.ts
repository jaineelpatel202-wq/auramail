import { BRANDS, type DeepPartial, type FavoriteItem, type UnifiedMailbox, type User, type UserSettings } from '@shared/types';
import { db } from '../db';
import { decryptJson, encryptJson } from '../crypto/cipher';
import { HttpError } from '../lib/http';
import { publish } from '../realtime/hub';
import { isValidTimeZone } from './calendar/ics';
import { sanitizeOrganizeSettings } from './organize/sanitize';

export const DEFAULT_SETTINGS: UserSettings = {
  appearance: {
    brand: 'halo',
    mode: 'light',
    accent: 'blue',
    backdrop: 'aurora',
    glass: 'standard',
    surface: 'glass',
    density: 'comfortable',
    fontSize: 'medium',
    reduceMotion: false,
    emailBodyTheme: 'paper',
  },
  reading: {
    markAsReadOnOpen: false,
    markAsReadDelaySeconds: 0,
    conversationView: true,
    showFollowUpTags: true,
    blockRemoteImages: false,
    openMode: 'split',
    readingPane: 'right',
    focusedInbox: false,
    threadOrder: 'newest',
  },
  sidebar: {
    favorites: (['inbox', 'flagged', 'drafts', 'sent', 'junk', 'archive', 'trash'] as const).map((mailbox) => ({ kind: 'mailbox', mailbox })),
    favoritesCollapsed: false,
  },
  sending: {
    undoSendSeconds: 10,
    defaultAccountId: null,
    defaultReply: 'reply',
    encryptByDefault: false,
  },
  notifications: {
    enabled: true,
    push: true,
    sound: false,
    inboxOnly: true,
    showPreview: true,
    showWhileOpen: true,
    calendarSuggestions: true,
  },
  ai: {
    provider: 'local',
    gemmaModel: 'gemma3-1b',
    ollamaUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'llama3.2:3b',
    compatibleUrl: 'http://127.0.0.1:1234/v1',
    compatibleModel: '',
    compatibleApiKey: '',
    tone: 'professional',
    learnFromSent: true,
    semanticMemory: true,
    auraMemory: true,
    auraLessons: true,
    smartSuggestions: true,
    writingAssist: true,
    cacheResponses: true,
    includeAttachments: true,
  },
  spam: {
    enabled: true,
    sensitivity: 'medium',
    moveToJunk: true,
  },
  sync: {
    initialDays: 90,
    pollMinutes: 5,
  },
  // Empty until a browser tells us; readTimeZone() falls back to the server's own zone meanwhile. It has to be
  // present here at all because mergeKnown only copies keys it finds in these defaults.
  timeZone: '',
  calendar: {
    autoAddAppointments: true,
  },
  whatsNew: {
    acknowledged: '',
    acknowledgedAt: null,
  },
  autoReply: {
    enabled: false,
    scheduled: false,
    startAt: null,
    endAt: null,
    subject: 'Out of office',
    html: '<p>Thank you for your email. I am currently out of the office and will reply when I return.</p>',
    accountIds: [],
    contactsOnly: false,
  },
  templates: [],
  quickSteps: [],
  contactGroups: [],
  blockedSenders: [],
  // The UK's National Cyber Security Centre Suspicious Email Reporting Service.
  phishingReportAddress: 'report@phishing.gov.uk',
};

const cache = new Map<string, UserSettings>();

const MAILBOXES: UnifiedMailbox[] = ['inbox', 'sent', 'drafts', 'flagged', 'unread', 'junk', 'archive', 'trash', 'all', 'snoozed'];
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Keep only well-formed, de-duplicated favourites (the client sends the whole list). */
function sanitizeFavorites(value: unknown): FavoriteItem[] {
  if (!Array.isArray(value)) return DEFAULT_SETTINGS.sidebar.favorites;
  const seen = new Set<string>();
  const out: FavoriteItem[] = [];
  for (const v of value.slice(0, 100)) {
    const item = v as Partial<Record<string, unknown>>;
    let fav: FavoriteItem | null = null;
    if (item?.kind === 'mailbox' && MAILBOXES.includes(item.mailbox as UnifiedMailbox)) fav = { kind: 'mailbox', mailbox: item.mailbox as UnifiedMailbox };
    else if (item?.kind === 'folder' && typeof item.folderId === 'string' && ID.test(item.folderId)) fav = { kind: 'folder', folderId: item.folderId };
    else if (item?.kind === 'label' && typeof item.labelId === 'string' && ID.test(item.labelId)) fav = { kind: 'label', labelId: item.labelId };
    if (!fav) continue;
    const key = JSON.stringify(fav);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fav);
  }
  return out;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep merge that only accepts keys present in the base shape (unknown keys are dropped). */
function mergeKnown<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) return (patch === undefined ? base : (patch as T));
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(base)) {
    if (!(key in patch)) continue;
    const b = (base as Record<string, unknown>)[key];
    const p = patch[key];
    // A section must stay a section: an array or scalar in its place is ignored, not merged (and never throws).
    if (isObject(b)) {
      if (isObject(p)) out[key] = mergeKnown(b, p);
    } else if (p === null || typeof p === typeof b || b === null) out[key] = p;
  }
  return out as T;
}

export function getSettings(userId: string): UserSettings {
  const cached = cache.get(userId);
  if (cached) return cached;
  const row = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM user_settings WHERE user_id = ?').get(userId);
  const stored = row ? decryptJson<DeepPartial<UserSettings>>(userId, row.data_enc) : {};
  const settings = mergeKnown(structuredClone(DEFAULT_SETTINGS), stored);
  settings.sidebar.favorites = sanitizeFavorites(settings.sidebar.favorites);
  sanitizeOrganizeSettings(settings, DEFAULT_SETTINGS);
  cache.set(userId, settings);
  return settings;
}

/**
 * AI server addresses make this server send requests into its own network, so only administrators may change them
 * (other users can still pick the engine and model).
 */
export function assertSettingsPatchAllowed(user: Pick<User, 'id' | 'role'>, patch: DeepPartial<UserSettings>) {
  if (user.role === 'admin' || !patch?.ai) return;
  const current = getSettings(user.id).ai;
  for (const key of ['ollamaUrl', 'compatibleUrl'] as const) {
    if (patch.ai[key] !== undefined && patch.ai[key] !== current[key]) {
      throw new HttpError(403, 'Only an administrator can change AI server addresses');
    }
  }
}

export function updateSettings(userId: string, patch: DeepPartial<UserSettings>): UserSettings {
  const next = mergeKnown(getSettings(userId), patch);
  next.sending.undoSendSeconds = Math.max(0, Math.min(60, Math.round(next.sending.undoSendSeconds)));
  next.reading.markAsReadDelaySeconds = Math.max(0, Math.min(30, next.reading.markAsReadDelaySeconds));
  if (next.reading.openMode !== 'fullscreen') next.reading.openMode = 'split';
  if (next.reading.threadOrder !== 'oldest') next.reading.threadOrder = 'newest';
  if (next.appearance.surface !== 'solid') next.appearance.surface = 'glass';
  if (!BRANDS.includes(next.appearance.brand)) next.appearance.brand = DEFAULT_SETTINGS.appearance.brand;
  next.sidebar.favorites = sanitizeFavorites(next.sidebar.favorites);
  sanitizeOrganizeSettings(next, DEFAULT_SETTINGS);
  next.sync.initialDays = Math.max(1, Math.min(3650, Math.round(next.sync.initialDays)));
  next.sync.pollMinutes = Math.max(1, Math.min(120, Math.round(next.sync.pollMinutes)));
  // An unrecognised zone name would make every time in the app wrong in a way nobody could explain, so a bad
  // one is dropped rather than stored.
  if (typeof next.timeZone !== 'string' || (next.timeZone !== '' && !isValidTimeZone(next.timeZone))) next.timeZone = '';
  if (!(['local', 'gemma', 'ollama', 'openai_compatible'] as string[]).includes(next.ai.provider)) next.ai.provider = 'local';
  if (!(['gemma3-1b', 'gemma4-e2b'] as string[]).includes(next.ai.gemmaModel)) next.ai.gemmaModel = 'gemma3-1b';
  db.prepare(
    `INSERT INTO user_settings (user_id, data_enc, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
  ).run(userId, encryptJson(userId, next), Date.now());
  cache.set(userId, next);
  publish(userId, { type: 'settings:updated', settings: next });
  return next;
}

export function forgetSettings(userId: string) {
  cache.delete(userId);
}

/**
 * The zone to read a time written in an email as.
 *
 * A browser sets `timeZone` on first load. Until then the server's own zone is the best guess available — which
 * is right when someone runs AuraMail on their own machine, and wrong by whatever the offset is when they run
 * it on a host in another country. That is why the browser overwrites it.
 */
export function readTimeZone(userId: string): string {
  const tz = getSettings(userId).timeZone;
  if (tz && isValidTimeZone(tz)) return tz;
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
