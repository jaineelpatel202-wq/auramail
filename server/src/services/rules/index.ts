/**
 * OWNER: Agent B (outbound & rules). Keep these exports & signatures — the mail engine calls them during sync.
 */
import type { FilterAction, MailCategory, SpecialUse } from '@shared/types';
import { db, placeholders } from '../../db';
import { tryDecryptJson } from '../../crypto/cipher';
import { decodeMeta, getFolderRow, type StoredBody, type StoredMeta } from '../store';
import { getSettings } from '../settings';
import { contactSentCount, getOwnAddresses } from '../contacts';
import { activeFilters, evaluateFilter, recordMatches, type MatchTarget } from './filters';
import { categorize } from './categorize';
import { SPAM_THRESHOLDS, setSpamFlags, spamScore, trainMessages } from './spam';
import { bodyText } from './text';

export {
  listFilters,
  getFilter,
  createFilter,
  updateFilter,
  deleteFilter,
  reorderFilters,
  testFilter,
  runFilter,
  evaluateFilter,
  regexProblem,
} from './filters';
export { categorize } from './categorize';
export { listDiverts, clearDiverts, divertMessage, isDivertedCopy } from './divert';
export { heuristicScore, spamScore } from './spam';

export interface IncomingMail {
  userId: string;
  accountId: string;
  folderId: string;
  specialUse: SpecialUse | null;
  meta: StoredMeta;
  text: string;
  html: string | null;
  /** true when the sender is one of the user's own accounts */
  isOutgoing: boolean;
}

export interface Classification {
  category: MailCategory;
  isSpam: boolean;
  spamScore: number;
  /** Automated filter actions to execute (mail engine performs move/flag/read on IMAP) */
  actions: FilterAction[];
  matchedFilterIds: string[];
  suppressNotification: boolean;
  /** Divert (auto-forward) targets from matching filters' `forward` actions */
  diverts?: { to: string; filterId: string; filterName: string }[];
}

const SUPPRESSING: FilterAction['type'][] = ['no_notify', 'trash', 'mark_spam', 'mark_read'];

/** Mail from the user's own accounts, or from people the user has written to, is never flagged as spam. */
function isTrustedSender(userId: string, address: string): boolean {
  const email = address.trim().toLowerCase();
  if (!email) return false;
  if (getOwnAddresses(userId).has(email)) return true;
  return contactSentCount(userId, email) > 0;
}

/**
 * Classify a newly synced message: automated filters (priority order, stopProcessing), category, spam.
 * Never throws — falls back to a neutral classification on unexpected errors.
 */
export async function classifyIncoming(mail: IncomingMail): Promise<Classification> {
  const result: Classification = {
    category: 'primary',
    isSpam: false,
    spamScore: 0,
    actions: [],
    matchedFilterIds: [],
    suppressNotification: false,
  };
  try {
    const { userId, meta } = mail;
    const special = mail.specialUse;
    let body: string | null = null;
    const getBody = () => (body ??= bodyText(mail.text, mail.html) || meta.snippet || '');
    const outgoingContext = mail.isOutgoing || special === 'sent' || special === 'drafts';

    /* 1. Automated filters */
    if (!outgoingContext && special !== 'trash') {
      const target: MatchTarget = {
        from: meta.from ?? { name: '', address: '' },
        to: meta.to ?? [],
        cc: meta.cc ?? [],
        bcc: meta.bcc ?? [],
        subject: meta.subject ?? '',
        body: getBody,
        hasAttachment: (meta.attachments ?? []).some((a) => !a.inline),
      };
      for (const filter of activeFilters(userId)) {
        if (filter.accountId && filter.accountId !== mail.accountId) continue;
        let matched = false;
        try {
          matched = evaluateFilter(filter, target);
        } catch (err) {
          console.warn(`[rules] filter ${filter.id} failed`, (err as Error).message);
        }
        if (!matched) continue;
        result.matchedFilterIds.push(filter.id);
        for (const action of filter.actions) {
          if (action.type === 'move') {
            if (result.actions.some((a) => a.type === 'move')) continue;
            const folder = getFolderRow(userId, action.folderId);
            // Move targets must exist, hold messages and live in the same account as the message.
            if (!folder || !folder.selectable || folder.account_id !== mail.accountId || folder.id === mail.folderId) continue;
          } else if (action.type === 'forward') {
            // Several filters may divert to different addresses; never the same address twice.
            const to = action.to.trim();
            result.diverts ??= [];
            if (!result.diverts.some((d) => d.to.toLowerCase() === to.toLowerCase())) {
              result.diverts.push({ to, filterId: filter.id, filterName: filter.name });
            }
            continue;
          } else if (result.actions.some((a) => a.type === action.type)) {
            continue;
          }
          result.actions.push(action);
        }
        if (filter.stopProcessing) break;
      }
      if (result.matchedFilterIds.length) recordMatches(result.matchedFilterIds);
    }

    /* 2. Category */
    const forced = result.actions.find((a): a is Extract<FilterAction, { type: 'categorize' }> => a.type === 'categorize');
    result.category =
      forced?.category ??
      categorize({ meta, body: getBody(), accountEmails: [...getOwnAddresses(userId)] });

    /* 3. Spam */
    if (!outgoingContext) {
      const settings = getSettings(userId);
      const threshold = SPAM_THRESHOLDS[settings.spam.sensitivity] ?? 0.7;
      const trusted = isTrustedSender(userId, meta.from?.address ?? '');
      const explicit = result.actions.some((a) => a.type === 'mark_spam');
      const scored = spamScore(userId, meta, getBody(), mail.html);
      result.spamScore = trusted && !explicit ? Math.min(scored.score, 0.2) : scored.score;
      if (explicit) {
        result.isSpam = true;
        result.spamScore = Math.max(result.spamScore, 0.99);
      } else if (special === 'junk') {
        // Already filed as junk by the server
        result.isSpam = true;
        result.spamScore = Math.max(result.spamScore, threshold);
      } else if (settings.spam.enabled && !trusted && scored.score >= threshold) {
        result.isSpam = true;
      }
    }

    result.suppressNotification = result.isSpam || result.actions.some((a) => SUPPRESSING.includes(a.type));
    return result;
  } catch (err) {
    console.error('[rules] classifyIncoming failed', err);
    return result;
  }
}

/** Feedback from "Mark as spam / Not spam" so the classifier learns. Also updates is_spam locally. */
export async function trainSpam(userId: string, messageIds: string[], isSpam: boolean): Promise<void> {
  const ids = [...new Set(messageIds)];
  if (ids.length === 0) return;
  const rows: { id: string; meta_enc: string; body_enc: string | null }[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    rows.push(
      ...db
        .prepare<string[], { id: string; meta_enc: string; body_enc: string | null }>(
          `SELECT id, meta_enc, body_enc FROM messages WHERE user_id = ? AND id IN (${placeholders(chunk.length)})`,
        )
        .all(userId, ...chunk),
    );
  }
  try {
    trainMessages(userId, rows, isSpam, (row) => {
      const meta = decodeMeta(userId, row);
      const b = tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null });
      return { meta, body: bodyText(b.text, b.html) || meta.snippet || '' };
    });
  } catch (err) {
    console.error('[rules] spam training failed', err);
  }
  setSpamFlags(
    userId,
    rows.map((r) => r.id),
    isSpam,
  );
}
