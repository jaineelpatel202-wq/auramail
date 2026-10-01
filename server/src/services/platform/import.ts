/**
 * Bring a mailbox's settings across from an AuraMail export.
 *
 * Deliberately NOT a database copy. Mail, folders and the read and flagged state all live on the IMAP server and
 * come back on their own the moment an account is added — copying them would be carrying something that is
 * already there, and carrying it in a format only this version of this app can read.
 *
 * What does not come back is the part somebody made by hand: the rules they wrote, the labels they named and
 * coloured, the signatures they worded, the preferences they set. Lose those and the app is technically intact
 * and personally wrong. That is what this imports, from the same zip the export already writes.
 *
 * Contacts and the calendar are skipped on purpose: both are rebuilt from mail as it syncs, and importing them
 * would duplicate every entry the sync is about to recreate.
 */
import { createFilter } from '../rules/filters';
import { createLabel, listLabels } from '../labels';
import { createSignature, listSignatures } from '../outbound/signatures';
import { updateSettings } from '../settings';

export interface ImportSummary {
  settings: boolean;
  labels: { added: number; skipped: number };
  filters: { added: number; failed: number };
  signatures: { added: number; skipped: number };
  notes: string[];
}

/** One file out of the export zip, already parsed. Missing files are simply absent. */
export interface ImportPayload {
  settings?: unknown;
  labels?: unknown[];
  filters?: unknown[];
  signatures?: unknown[];
}

export function importSettings(userId: string, payload: ImportPayload): ImportSummary {
  const summary: ImportSummary = {
    settings: false,
    labels: { added: 0, skipped: 0 },
    filters: { added: 0, failed: 0 },
    signatures: { added: 0, skipped: 0 },
    notes: [],
  };

  if (payload.settings && typeof payload.settings === 'object') {
    // updateSettings validates and clamps; anything it does not recognise is dropped rather than stored.
    updateSettings(userId, payload.settings as never);
    summary.settings = true;
  }

  /*
   * Labels and signatures are matched by name, not by id.
   *
   * The ids in an export belong to the instance that wrote it. Importing twice, or importing into a mailbox
   * that already has a label called Invoices, must not end with two of them — somebody would then file mail
   * under one and search under the other.
   */
  if (Array.isArray(payload.labels)) {
    const existing = new Set(listLabels(userId).map((l) => l.name.toLowerCase()));
    for (const raw of payload.labels) {
      const l = raw as { name?: unknown; color?: unknown };
      if (typeof l?.name !== 'string' || !l.name.trim()) continue;
      if (existing.has(l.name.trim().toLowerCase())) {
        summary.labels.skipped++;
        continue;
      }
      try {
        createLabel(userId, { name: l.name.trim(), color: typeof l.color === 'string' ? l.color : 'slate' } as never);
        existing.add(l.name.trim().toLowerCase());
        summary.labels.added++;
      } catch {
        summary.labels.skipped++;
      }
    }
  }

  if (Array.isArray(payload.signatures)) {
    const existing = new Set(listSignatures(userId).map((s) => s.name.toLowerCase()));
    for (const raw of payload.signatures) {
      const s = raw as { name?: unknown };
      if (typeof s?.name !== 'string' || !s.name.trim()) continue;
      if (existing.has(s.name.trim().toLowerCase())) {
        summary.signatures.skipped++;
        continue;
      }
      try {
        createSignature(userId, raw as never);
        existing.add(s.name.trim().toLowerCase());
        summary.signatures.added++;
      } catch {
        summary.signatures.skipped++;
      }
    }
  }

  /*
   * Rules come in disabled, every one of them.
   *
   * A rule that files, forwards or deletes starts acting on real mail the moment it exists, and the accounts it
   * referred to on the old instance have different ids here — so a condition that said "only this mailbox" may
   * no longer mean what it meant. Arriving switched off means they are read before they run, which is the one
   * chance anybody gets to notice that.
   */
  if (Array.isArray(payload.filters)) {
    for (const raw of payload.filters) {
      try {
        createFilter(userId, { ...(raw as object), enabled: false } as never);
        summary.filters.added++;
      } catch {
        summary.filters.failed++;
      }
    }
    if (summary.filters.added) {
      summary.notes.push(
        `${summary.filters.added} rule${summary.filters.added === 1 ? '' : 's'} imported switched off. Check each one — the accounts and folders they named belong to the mailbox they came from — then turn them on.`,
      );
    }
  }

  return summary;
}
