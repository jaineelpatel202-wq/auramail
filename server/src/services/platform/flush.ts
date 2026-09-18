/**
 * OWNER: Agent D (platform). "Flush my data" — lets a user wipe (parts of) their data and start configuring from scratch.
 *
 *  everything    linked accounts (→ folders, messages, refs, attachment cache, outbox, account signatures/filters),
 *                drafts, all filters & signatures, contacts, notifications, AI cache/profiles/conversations, spam model,
 *                search index, uploads, encrypted blobs, settings (reset to defaults), custom labels.
 *                Kept: the login itself, push subscriptions, calendar/cloud integrations, OpenPGP keys.
 *  mail          folders + messages for every account (account configs stay; the mail engine resyncs from scratch).
 *                Labels stay and re-attach to the resynced emails (they are keyed by Message-ID).
 *  ai            AI cache, learned writing profiles, Ask-AI conversations
 *  contacts      contact book
 *  notifications notification history
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FlushScope } from '@shared/types';
import { config } from '../../config';
import { db, tx } from '../../db';
import { deleteUserBlobs } from '../../crypto/blobs';
import { bus } from '../../lib/bus';
import { publish } from '../../realtime/hub';
import { deleteAccount } from '../accounts';
import { forgetSettings, getSettings } from '../settings';

const UPLOAD_BLOB_KINDS = new Set(['upload', 'uploads']);
const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

function accountIds(userId: string): string[] {
  return db
    .prepare<[string], { id: string }>('SELECT id FROM accounts WHERE user_id = ?')
    .all(userId)
    .map((r) => r.id);
}

/** Remove cached mail blobs (attachments etc.) but keep composer uploads. */
function deleteMailBlobs(userId: string) {
  const dir = path.join(config.blobDir, safe(userId));
  let kinds: string[] = [];
  try {
    kinds = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const kind of kinds) if (!UPLOAD_BLOB_KINDS.has(kind)) deleteUserBlobs(userId, kind);
}

const run = (sql: string, userId: string) => db.prepare(sql).run(userId);

export function flushUserData(userId: string, scope: FlushScope) {
  switch (scope) {
    case 'everything': {
      const ids = accountIds(userId);
      // Clear the blind index first so the per-message delete trigger has nothing left to do during the cascade.
      run('DELETE FROM search_index WHERE user_id = ?', userId);
      for (const id of ids) {
        try {
          deleteAccount(userId, id); // emits account:removed (mail engine disconnects)
        } catch (err) {
          console.error('[flush] could not delete account', id, err);
        }
      }
      tx(() => {
        run('DELETE FROM accounts WHERE user_id = ?', userId);
        run('DELETE FROM messages WHERE user_id = ?', userId);
        run('DELETE FROM outbox WHERE user_id = ?', userId);
        run('DELETE FROM drafts WHERE user_id = ?', userId);
        run('DELETE FROM filters WHERE user_id = ?', userId);
        run('DELETE FROM signatures WHERE user_id = ?', userId);
        run('DELETE FROM contacts WHERE user_id = ?', userId);
        run('DELETE FROM notifications WHERE user_id = ?', userId);
        run('DELETE FROM ai_cache WHERE user_id = ?', userId);
        run('DELETE FROM ai_profiles WHERE user_id = ?', userId);
        run('DELETE FROM ai_conversations WHERE user_id = ?', userId);
        run('DELETE FROM ai_memory WHERE user_id = ?', userId);
        run('DELETE FROM ai_vectors WHERE user_id = ?', userId);
        run('DELETE FROM spam_models WHERE user_id = ?', userId);
        run('DELETE FROM attachment_cache WHERE user_id = ?', userId);
        run('DELETE FROM uploads WHERE user_id = ?', userId);
        run('DELETE FROM search_index WHERE user_id = ?', userId);
        run('DELETE FROM user_settings WHERE user_id = ?', userId);
        run('DELETE FROM labels WHERE user_id = ?', userId);
        run('DELETE FROM diverts WHERE user_id = ?', userId);
      });
      deleteUserBlobs(userId);
      forgetSettings(userId);
      publish(userId, { type: 'settings:updated', settings: getSettings(userId) });
      break;
    }
    case 'mail': {
      tx(() => {
        run('DELETE FROM search_index WHERE user_id = ?', userId);
        run('DELETE FROM folders WHERE user_id = ?', userId); // cascades messages, refs, attachment cache
        run('DELETE FROM messages WHERE user_id = ?', userId);
        run('DELETE FROM attachment_cache WHERE user_id = ?', userId);
        run('UPDATE accounts SET last_sync_at = NULL WHERE user_id = ?', userId);
        run('DELETE FROM diverts WHERE user_id = ?', userId);
        // Lessons, pending AI drafts and reply vectors quote mail; your own AuraAI notes are kept
        run("DELETE FROM ai_memory WHERE user_id = ? AND kind != 'note'", userId);
        run('DELETE FROM ai_vectors WHERE user_id = ?', userId);
      });
      deleteMailBlobs(userId);
      break;
    }
    case 'ai':
      tx(() => {
        run('DELETE FROM ai_cache WHERE user_id = ?', userId);
        run('DELETE FROM ai_profiles WHERE user_id = ?', userId);
        run('DELETE FROM ai_conversations WHERE user_id = ?', userId);
        run('DELETE FROM ai_memory WHERE user_id = ?', userId);
        run('DELETE FROM ai_vectors WHERE user_id = ?', userId);
      });
      break;
    case 'contacts':
      run('DELETE FROM contacts WHERE user_id = ?', userId);
      break;
    case 'notifications':
      run('DELETE FROM notifications WHERE user_id = ?', userId);
      break;
  }

  bus.emit('data:flushed', { userId, scope });
  publish(userId, { type: 'accounts:updated' });
  publish(userId, { type: 'mail:updated' });
}
