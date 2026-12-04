/**
 * Validation for the Outlook-style settings lists (templates, quick steps, contact groups, blocked senders,
 * automatic replies). The client sends whole lists; anything malformed is dropped rather than stored.
 */
import sanitizeHtml from 'sanitize-html';
import type { Address, AutoReplySettings, ContactGroup, MailCategory, MailTemplate, QuickStep, QuickStepAction, UserSettings } from '@shared/types';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const CATEGORIES: MailCategory[] = ['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums'];

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const id = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : null);

/** Same allowance as signatures: formatting, links, images, tables — no scripts or handlers. */
export function cleanBodyHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'span', 'font', 'u', 's', 'center', 'h1', 'h2']),
    allowedAttributes: { '*': ['style', 'align', 'width', 'height', 'color', 'bgcolor'], a: ['href', 'name', 'target'], img: ['src', 'alt', 'width', 'height', 'style'], font: ['face', 'size', 'color'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel', 'data', 'cid'],
  });
}

function address(v: unknown): Address | null {
  const o = obj(v);
  const a = str(o.address, 320).trim();
  if (!EMAIL.test(a)) return null;
  return { name: str(o.name, 300).trim(), address: a };
}

export function sanitizeTemplates(v: unknown): MailTemplate[] {
  const out: MailTemplate[] = [];
  for (const raw of arr(v, 200)) {
    const o = obj(raw);
    const tid = id(o.id);
    const name = str(o.name, 120).trim();
    if (!tid || !name) continue;
    out.push({ id: tid, name, subject: str(o.subject, 500), html: cleanBodyHtml(str(o.html, 200_000)) });
  }
  return out;
}

function quickAction(v: unknown): QuickStepAction | null {
  const o = obj(v);
  switch (o.type) {
    case 'read':
    case 'unread':
    case 'flag':
    case 'unflag':
    case 'archive':
    case 'trash':
    case 'pin':
    case 'spam':
    case 'reply':
    case 'replyAll':
      return { type: o.type };
    case 'move': {
      const folderId = id(o.folderId);
      return folderId ? { type: 'move', folderId } : null;
    }
    case 'categorize':
      return CATEGORIES.includes(o.category as MailCategory) ? { type: 'categorize', category: o.category as MailCategory } : null;
    case 'label': {
      const labelId = id(o.labelId);
      return labelId ? { type: 'label', labelId } : null;
    }
    case 'snooze': {
      const hours = Number(o.hours);
      return Number.isFinite(hours) && hours > 0 ? { type: 'snooze', hours: Math.min(24 * 365, hours) } : null;
    }
    case 'forward': {
      const to = str(o.to, 320).trim();
      return EMAIL.test(to) ? { type: 'forward', to } : null;
    }
    default:
      return null;
  }
}

export function sanitizeQuickSteps(v: unknown): QuickStep[] {
  const out: QuickStep[] = [];
  for (const raw of arr(v, 50)) {
    const o = obj(raw);
    const qid = id(o.id);
    const name = str(o.name, 80).trim();
    const actions = arr(o.actions, 10).map(quickAction).filter((a): a is QuickStepAction => !!a);
    if (qid && name && actions.length) out.push({ id: qid, name, actions });
  }
  return out;
}

export function sanitizeContactGroups(v: unknown): ContactGroup[] {
  const out: ContactGroup[] = [];
  for (const raw of arr(v, 200)) {
    const o = obj(raw);
    const gid = id(o.id);
    const name = str(o.name, 120).trim();
    if (!gid || !name) continue;
    const seen = new Set<string>();
    const members: Address[] = [];
    for (const m of arr(o.members, 500)) {
      const a = address(m);
      if (!a || seen.has(a.address.toLowerCase())) continue;
      seen.add(a.address.toLowerCase());
      members.push(a);
    }
    out.push({ id: gid, name, members });
  }
  return out;
}

/** "someone@x.com" or "@x.com" (a whole domain), lower-cased and de-duplicated. */
export function normalizeBlockEntry(v: unknown): string | null {
  const s = str(v, 320).trim().toLowerCase().replace(/^\*@/, '@');
  if (/^@[a-z0-9.-]+\.[a-z0-9-]+$/.test(s)) return s;
  return EMAIL.test(s) ? s : null;
}

export function sanitizeBlocked(v: unknown): string[] {
  return [...new Set(arr(v, 5000).map(normalizeBlockEntry).filter((x): x is string => !!x))];
}

export function sanitizeAutoReply(v: unknown, fallback: AutoReplySettings): AutoReplySettings {
  const o = obj(v);
  const time = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);
  return {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : fallback.enabled,
    scheduled: typeof o.scheduled === 'boolean' ? o.scheduled : fallback.scheduled,
    startAt: time(o.startAt),
    endAt: time(o.endAt),
    subject: str(o.subject ?? fallback.subject, 300),
    html: cleanBodyHtml(str(o.html ?? fallback.html, 100_000)),
    accountIds: arr(o.accountIds, 100).map(id).filter((x): x is string => !!x),
    contactsOnly: typeof o.contactsOnly === 'boolean' ? o.contactsOnly : fallback.contactsOnly,
  };
}

/** Run on every read and write of settings. */
export function sanitizeOrganizeSettings(s: UserSettings, defaults: UserSettings) {
  s.templates = sanitizeTemplates(s.templates);
  s.quickSteps = sanitizeQuickSteps(s.quickSteps);
  s.contactGroups = sanitizeContactGroups(s.contactGroups);
  s.blockedSenders = sanitizeBlocked(s.blockedSenders);
  s.autoReply = sanitizeAutoReply(s.autoReply, defaults.autoReply);
  const report = str(s.phishingReportAddress, 320).trim();
  s.phishingReportAddress = report === '' || EMAIL.test(report) ? report : defaults.phishingReportAddress;
  if (!['right', 'bottom', 'off'].includes(s.reading.readingPane)) s.reading.readingPane = 'right';
  if (typeof s.reading.focusedInbox !== 'boolean') s.reading.focusedInbox = false;
}
