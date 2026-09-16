import type { DeepPartial, UserSettings } from '@shared/types';
import { db } from '../db';
import { decryptJson, encryptJson } from '../crypto/cipher';
import { publish } from '../realtime/hub';

export const DEFAULT_SETTINGS: UserSettings = {
  appearance: {
    mode: 'light',
    accent: 'blue',
    backdrop: 'aurora',
    glass: 'standard',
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
    calendarSuggestions: true,
  },
  ai: {
    provider: 'local',
    ollamaUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'llama3.2:3b',
    compatibleUrl: 'http://127.0.0.1:1234/v1',
    compatibleModel: '',
    compatibleApiKey: '',
    tone: 'professional',
    learnFromSent: true,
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
};

const cache = new Map<string, UserSettings>();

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
    if (isObject(b)) out[key] = mergeKnown(b, p);
    else if (p === null || typeof p === typeof b || b === null) out[key] = p;
  }
  return out as T;
}

export function getSettings(userId: string): UserSettings {
  const cached = cache.get(userId);
  if (cached) return cached;
  const row = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM user_settings WHERE user_id = ?').get(userId);
  const stored = row ? decryptJson<DeepPartial<UserSettings>>(userId, row.data_enc) : {};
  const settings = mergeKnown(structuredClone(DEFAULT_SETTINGS), stored);
  cache.set(userId, settings);
  return settings;
}

export function updateSettings(userId: string, patch: DeepPartial<UserSettings>): UserSettings {
  const next = mergeKnown(getSettings(userId), patch);
  next.sending.undoSendSeconds = Math.max(0, Math.min(60, Math.round(next.sending.undoSendSeconds)));
  next.reading.markAsReadDelaySeconds = Math.max(0, Math.min(30, next.reading.markAsReadDelaySeconds));
  next.sync.initialDays = Math.max(1, Math.min(3650, Math.round(next.sync.initialDays)));
  next.sync.pollMinutes = Math.max(1, Math.min(120, Math.round(next.sync.pollMinutes)));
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
