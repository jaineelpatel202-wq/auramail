import crypto from 'node:crypto';

/** Sortable-ish random id: 8 hex chars of time + 16 random */
export function newId(): string {
  return Date.now().toString(36).padStart(9, '0') + crypto.randomBytes(8).toString('hex');
}
