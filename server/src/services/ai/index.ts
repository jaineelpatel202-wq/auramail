/** OWNER: Agent C (AI, search, attachments). Keep these exports & signatures. */
import type { CalendarEventDraft } from '@shared/types';
import { bus } from '../../lib/bus';
import { db } from '../../db';
import { clearCache } from './cache';
import { extractCalendarEventImpl, forgetEvents } from './event';
import { forgetStyle, queueOutgoing } from './style';
import { forgetUserAttachmentCaches } from '../attachments';
import { learnFromSent } from './aura/memory';
import { forgetVectors } from './aura/vectors';
import type { MessageRow } from '../store';

export { generateDraft } from './draft';
export { runReplyCommand, REPLY_COMMANDS } from './commands';
export { getSuggestions, rememberSuggestionUsed } from './suggestions';
export { rewrite, checkWriting, summarize } from './writingTools';
export { ask, listConversations, getConversation, deleteConversation } from './ask';
export { getAIStatus } from './providers';
export { styleCard } from './style';
export { clearCache } from './cache';
export { detectEvent } from './event';
export { addNote, deleteMemory, forgetAura, listLessons, listNotes, auraStats } from './aura/memory';
export { gemmaStatus } from './providers';

let started = false;

export async function startAI(): Promise<void> {
  if (started) return;
  started = true;

  // Learn from sent mail incrementally
  bus.on('message:stored', ({ userId, messageId, isOutgoing }) => {
    if (!isOutgoing) return;
    queueOutgoing(userId, messageId);
    // AuraAI: an AI draft that was sent becomes a lesson
    try {
      const row = db
        .prepare<[string, string], Pick<MessageRow, 'id' | 'account_id' | 'in_reply_to_hash' | 'meta_enc' | 'body_enc' | 'is_draft'>>(
          'SELECT id, account_id, in_reply_to_hash, meta_enc, body_enc, is_draft FROM messages WHERE id = ? AND user_id = ?',
        )
        .get(messageId, userId);
      if (row && !row.is_draft) learnFromSent(userId, row);
    } catch (err) {
      console.warn('[ai] lesson capture failed:', (err as Error).message);
    }
  });

  bus.on('user:deleted', ({ userId }) => {
    forgetStyle(userId);
    forgetVectors(userId);
    forgetEvents(userId);
    forgetUserAttachmentCaches(userId);
    db.prepare('DELETE FROM ai_cache WHERE user_id = ?').run(userId);
  });

  bus.on('data:flushed', ({ userId, scope }) => {
    if (scope === 'ai' || scope === 'everything') {
      clearCache(userId);
      db.prepare('DELETE FROM ai_profiles WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM ai_conversations WHERE user_id = ?').run(userId);
      db.prepare('UPDATE attachment_cache SET text_enc = NULL WHERE user_id = ?').run(userId);
    }
    if (scope === 'mail' || scope === 'everything' || scope === 'ai') {
      forgetStyle(userId);
      forgetVectors(userId);
      forgetEvents(userId);
      forgetUserAttachmentCaches(userId);
    }
    if (scope === 'mail') clearCache(userId); // cached answers/drafts reference deleted mail
  });
}

/** Detect a meeting/deadline in a message (chrono-node + heuristics, no LLM). null when nothing found. */
export async function extractCalendarEvent(userId: string, messageId: string): Promise<CalendarEventDraft | null> {
  try {
    return await extractCalendarEventImpl(userId, messageId);
  } catch (err) {
    console.error('[ai] extractCalendarEvent failed', (err as Error).message);
    return null;
  }
}
