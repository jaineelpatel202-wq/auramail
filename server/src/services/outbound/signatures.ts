/**
 * OWNER: Agent B. Email signatures — multiple per user, optionally bound to one account.
 * HTML is sanitized but permissive enough for pasted signature code (tables, inline styles, images, fonts, links).
 */
import sanitizeHtml from 'sanitize-html';
import type { Signature, SignatureInput } from '@shared/types';
import { db, tx } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { getAccount } from '../accounts';

interface SignatureRow {
  id: string;
  user_id: string;
  account_id: string | null;
  data_enc: string;
  is_default_new: number;
  is_default_reply: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

const COMMON_ATTRS = [
  'style', 'class', 'align', 'valign', 'width', 'height', 'bgcolor', 'background', 'color', 'border', 'dir', 'lang', 'title', 'role',
];

const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml);base64,[a-z0-9+/=\s]+$/i;
const DANGEROUS_STYLE = /expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding|@import/gi;

export const SIGNATURE_SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    'img', 'font', 'center', 'span', 'div', 'u', 's', 'strike', 'sub', 'sup', 'small', 'big', 'hr', 'br',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'picture', 'source',
  ],
  allowedAttributes: {
    '*': COMMON_ATTRS,
    a: [...COMMON_ATTRS, 'href', 'name', 'target', 'rel'],
    img: [...COMMON_ATTRS, 'src', 'alt', 'hspace', 'vspace', 'srcset'],
    source: ['srcset', 'media', 'type'],
    font: [...COMMON_ATTRS, 'face', 'size'],
    table: [...COMMON_ATTRS, 'cellpadding', 'cellspacing', 'summary', 'frame', 'rules'],
    td: [...COMMON_ATTRS, 'colspan', 'rowspan', 'nowrap', 'scope', 'headers'],
    th: [...COMMON_ATTRS, 'colspan', 'rowspan', 'nowrap', 'scope', 'headers'],
    col: [...COMMON_ATTRS, 'span'],
    colgroup: [...COMMON_ATTRS, 'span'],
    ol: [...COMMON_ATTRS, 'start', 'type'],
    ul: [...COMMON_ATTRS, 'type'],
    li: [...COMMON_ATTRS, 'value'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel', 'sms'],
  allowedSchemesByTag: { img: ['http', 'https', 'data', 'cid'], source: ['http', 'https'] },
  allowedSchemesAppliedToAttributes: ['href', 'src', 'cite', 'srcset'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  transformTags: {
    '*': (tagName, attribs) => {
      if (attribs.style) {
        const style = attribs.style.replace(DANGEROUS_STYLE, '');
        if (style.trim()) attribs.style = style;
        else delete attribs.style;
      }
      return { tagName, attribs };
    },
    a: (tagName, attribs) => {
      if (attribs.target) attribs.rel = 'noopener noreferrer';
      return { tagName, attribs };
    },
    img: (tagName, attribs) => {
      if (attribs.src && /^data:/i.test(attribs.src) && !SAFE_DATA_IMAGE.test(attribs.src)) delete attribs.src;
      return { tagName, attribs };
    },
  },
};

export function sanitizeSignatureHtml(html: string): string {
  return sanitizeHtml(html, SIGNATURE_SANITIZE);
}

function toSignature(userId: string, row: SignatureRow): Signature {
  const data = tryDecryptJson<{ name: string; html: string }>(userId, row.data_enc, { name: '(unreadable)', html: '' });
  return {
    id: row.id,
    accountId: row.account_id,
    name: data.name,
    html: data.html,
    isDefaultNew: !!row.is_default_new,
    isDefaultReply: !!row.is_default_reply,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getRow(userId: string, id: string) {
  return db.prepare<[string, string], SignatureRow>('SELECT * FROM signatures WHERE id = ? AND user_id = ?').get(id, userId);
}

function checkAccount(userId: string, accountId: string | null | undefined): string | null {
  if (!accountId) return null;
  if (!getAccount(userId, accountId)) throw new HttpError(404, 'Account not found');
  return accountId;
}

export function listSignatures(userId: string): Signature[] {
  return db
    .prepare<[string], SignatureRow>('SELECT * FROM signatures WHERE user_id = ? ORDER BY sort_order, created_at')
    .all(userId)
    .map((r) => toSignature(userId, r));
}

/** Clear the given default flags on every other signature in the same account scope (null = all-accounts scope). */
function clearOtherDefaults(userId: string, id: string, accountId: string | null, flags: { isNew: boolean; isReply: boolean }) {
  if (flags.isNew) {
    db.prepare('UPDATE signatures SET is_default_new = 0 WHERE user_id = ? AND account_id IS ? AND id != ?').run(userId, accountId, id);
  }
  if (flags.isReply) {
    db.prepare('UPDATE signatures SET is_default_reply = 0 WHERE user_id = ? AND account_id IS ? AND id != ?').run(userId, accountId, id);
  }
}

export function createSignature(userId: string, input: SignatureInput): Signature {
  const accountId = checkAccount(userId, input.accountId);
  const id = newId();
  const ts = Date.now();
  const order = (db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM signatures WHERE user_id = ?').get(userId) as { n: number }).n;
  tx(() => {
    db.prepare(
      `INSERT INTO signatures (id, user_id, account_id, data_enc, is_default_new, is_default_reply, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      userId,
      accountId,
      encryptJson(userId, { name: input.name.trim(), html: sanitizeSignatureHtml(input.html) }),
      input.isDefaultNew ? 1 : 0,
      input.isDefaultReply ? 1 : 0,
      order,
      ts,
      ts,
    );
    clearOtherDefaults(userId, id, accountId, { isNew: !!input.isDefaultNew, isReply: !!input.isDefaultReply });
  });
  return toSignature(userId, getRow(userId, id)!);
}

export function updateSignature(userId: string, id: string, patch: Partial<SignatureInput>): Signature {
  const row = getRow(userId, id);
  if (!row) throw new HttpError(404, 'Signature not found');
  const current = toSignature(userId, row);
  const accountId = patch.accountId === undefined ? row.account_id : checkAccount(userId, patch.accountId);
  const isDefaultNew = patch.isDefaultNew ?? current.isDefaultNew;
  const isDefaultReply = patch.isDefaultReply ?? current.isDefaultReply;
  const name = patch.name?.trim() || current.name;
  const html = patch.html === undefined ? current.html : sanitizeSignatureHtml(patch.html);
  tx(() => {
    db.prepare(
      `UPDATE signatures SET account_id = ?, data_enc = ?, is_default_new = ?, is_default_reply = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    ).run(accountId, encryptJson(userId, { name, html }), isDefaultNew ? 1 : 0, isDefaultReply ? 1 : 0, Date.now(), id, userId);
    clearOtherDefaults(userId, id, accountId, { isNew: isDefaultNew, isReply: isDefaultReply });
  });
  return toSignature(userId, getRow(userId, id)!);
}

export function deleteSignature(userId: string, id: string) {
  const r = db.prepare('DELETE FROM signatures WHERE id = ? AND user_id = ?').run(id, userId);
  if (r.changes === 0) throw new HttpError(404, 'Signature not found');
}
