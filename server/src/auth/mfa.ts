/**
 * Second factors: passkeys, authenticator codes, and recovery codes for the day both are gone.
 *
 * None of the cryptography here is ours. Passkeys go through @simplewebauthn/server, which is the reference
 * relying-party implementation for WebAuthn/FIDO2; authenticator codes go through otpauth, which implements
 * RFC 6238. This file is the plumbing between those and AuraMail's session and storage model — deciding what is
 * stored, how it is looked up, and what counts as a valid answer.
 *
 * The per-user encryption key is never involved in any of this. A factor is about proving who is at the keyboard;
 * losing every factor must not lose a mailbox.
 */
import crypto from 'node:crypto';
import * as OTPAuth from 'otpauth';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { config } from '../config';
import { db } from '../db';
import { decryptInstance, encryptInstance, instanceHash } from '../crypto/cipher';
import { HttpError } from '../lib/http';
import { newId } from '../lib/ids';

export type FactorKind = 'passkey' | 'totp';

export interface Factor {
  id: string;
  kind: FactorKind;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
}

interface PasskeyData {
  label: string;
  publicKey: string; // base64url
  counter: number;
  transports?: string[];
}

interface TotpData {
  label: string;
  secret: string; // base32
}

interface MfaRow {
  id: string;
  user_id: string;
  kind: FactorKind;
  credential_hash: string | null;
  data_enc: string;
  last_step: number | null;
  created_at: number;
  last_used_at: number | null;
}

const CHALLENGE_TTL_MS = 5 * 60_000;
/** One step either side, so a clock a little out of true still works. */
const TOTP_WINDOW = 1;
const RECOVERY_CODE_COUNT = 10;

/* ───────────────────────── relying party ───────────────────────── */

/**
 * A passkey is bound to a hostname and refuses to work anywhere else, with no server-side error — the browser
 * simply declines. So the name comes from PUBLIC_URL, and a misconfigured one is worth saying out loud.
 */
export function relyingParty(): { id: string; origin: string; name: string } {
  let origin: URL;
  try {
    origin = new URL(config.publicUrl);
  } catch {
    throw new HttpError(500, 'PUBLIC_URL is not a valid URL, so passkeys cannot be set up');
  }
  return { id: origin.hostname, origin: origin.origin, name: 'AuraMail' };
}

/** Passkeys need a secure context; a browser will refuse over plain http other than on localhost. */
export function passkeysAvailable(): boolean {
  try {
    const { origin, id } = relyingParty();
    return origin.startsWith('https://') || id === 'localhost' || id === '127.0.0.1';
  } catch {
    return false;
  }
}

/* ───────────────────────── factors ───────────────────────── */

function rows(userId: string): MfaRow[] {
  return db.prepare<[string], MfaRow>('SELECT * FROM user_mfa WHERE user_id = ? ORDER BY created_at').all(userId);
}

const label = (r: MfaRow): string => {
  try {
    return (decryptInstance(r.data_enc) as PasskeyData | TotpData).label || (r.kind === 'totp' ? 'Authenticator app' : 'Passkey');
  } catch {
    return r.kind === 'totp' ? 'Authenticator app' : 'Passkey';
  }
};

export function listFactors(userId: string): Factor[] {
  return rows(userId).map((r) => ({ id: r.id, kind: r.kind, label: label(r), createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

export function hasFactor(userId: string): boolean {
  return !!db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM user_mfa WHERE user_id = ?').get(userId)?.n;
}

/**
 * Does this user have to pass a second factor?
 *
 * Sticky: set the first time a factor is confirmed and never cleared. Clearing someone's factors — which an
 * administrator can do to rescue them — must not quietly turn the requirement off, or the rescue becomes the
 * takeover.
 */
export function mfaRequired(userId: string): boolean {
  const row = db.prepare<[string], { mfa_enforced: number }>('SELECT mfa_enforced FROM users WHERE id = ?').get(userId);
  return !!row?.mfa_enforced;
}

export function deleteFactor(userId: string, id: string): void {
  const r = db.prepare<[string, string], MfaRow>('SELECT * FROM user_mfa WHERE id = ? AND user_id = ?').get(id, userId);
  if (!r) throw new HttpError(404, 'No such sign-in method');
  db.prepare('DELETE FROM user_mfa WHERE id = ? AND user_id = ?').run(id, userId);
}

/* ───────────────────────── challenges ───────────────────────── */

function putChallenge(sessionId: string, userId: string, purpose: 'register' | 'authenticate', challenge: string) {
  db.prepare('DELETE FROM mfa_challenges WHERE session_id = ? OR expires_at < ?').run(sessionId, Date.now());
  db.prepare('INSERT INTO mfa_challenges (id, session_id, user_id, purpose, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId(),
    sessionId,
    userId,
    purpose,
    challenge,
    Date.now() + CHALLENGE_TTL_MS,
  );
}

/** Takes the challenge and burns it, so a replay finds nothing. */
function takeChallenge(sessionId: string, userId: string, purpose: 'register' | 'authenticate'): string {
  const row = db
    .prepare<[string, string, string, number], { id: string; challenge: string }>(
      'SELECT id, challenge FROM mfa_challenges WHERE session_id = ? AND user_id = ? AND purpose = ? AND expires_at > ?',
    )
    .get(sessionId, userId, purpose, Date.now());
  if (!row) throw new HttpError(400, 'That took too long — start again');
  db.prepare('DELETE FROM mfa_challenges WHERE id = ?').run(row.id);
  return row.challenge;
}

export function forgetChallenges(sessionId: string) {
  db.prepare('DELETE FROM mfa_challenges WHERE session_id = ?').run(sessionId);
}

/* ───────────────────────── passkeys ───────────────────────── */

export async function passkeyRegistrationOptions(userId: string, userName: string, sessionId: string) {
  const rp = relyingParty();
  const existing = rows(userId).filter((r) => r.kind === 'passkey');
  const options = await generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName,
    userDisplayName: userName,
    attestationType: 'none',
    // Don't offer to enrol a key this account already has.
    excludeCredentials: existing.map((r) => ({ id: (decryptInstance(r.data_enc) as PasskeyData & { id?: string }).id ?? '' })).filter((c) => c.id),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  putChallenge(sessionId, userId, 'register', options.challenge);
  return options;
}

export async function passkeyRegister(userId: string, sessionId: string, response: RegistrationResponseJSON, name: string): Promise<Factor> {
  const rp = relyingParty();
  const expectedChallenge = takeChallenge(sessionId, userId, 'register');
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.id,
    requireUserVerification: false,
  });
  if (!verification.verified || !verification.registrationInfo) throw new HttpError(400, 'That passkey could not be verified');
  const { credential } = verification.registrationInfo;
  const data: PasskeyData & { id: string } = {
    id: credential.id,
    label: name.trim().slice(0, 60) || 'Passkey',
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    ...(credential.transports ? { transports: credential.transports } : {}),
  };
  const id = newId();
  const now = Date.now();
  db.prepare('INSERT INTO user_mfa (id, user_id, kind, credential_hash, data_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    userId,
    'passkey',
    instanceHash(credential.id),
    encryptInstance(data),
    now,
  );
  return { id, kind: 'passkey', label: data.label, createdAt: now, lastUsedAt: null };
}

export async function passkeyAuthenticationOptions(userId: string, sessionId: string) {
  const rp = relyingParty();
  const keys = rows(userId).filter((r) => r.kind === 'passkey');
  if (!keys.length) throw new HttpError(400, 'No passkey is set up for this account');
  const options = await generateAuthenticationOptions({
    rpID: rp.id,
    userVerification: 'preferred',
    allowCredentials: keys.map((r) => {
      const d = decryptInstance(r.data_enc) as PasskeyData & { id: string };
      return { id: d.id, ...(d.transports ? { transports: d.transports as never } : {}) };
    }),
  });
  putChallenge(sessionId, userId, 'authenticate', options.challenge);
  return options;
}

export async function passkeyVerify(userId: string, sessionId: string, response: AuthenticationResponseJSON): Promise<boolean> {
  const rp = relyingParty();
  const expectedChallenge = takeChallenge(sessionId, userId, 'authenticate');
  const row = db
    .prepare<[string, string], MfaRow>('SELECT * FROM user_mfa WHERE user_id = ? AND credential_hash = ?')
    .get(userId, instanceHash(response.id));
  if (!row) return false;
  const data = decryptInstance(row.data_enc) as PasskeyData & { id: string };
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.id,
    requireUserVerification: false,
    credential: {
      id: data.id,
      publicKey: new Uint8Array(Buffer.from(data.publicKey, 'base64url')),
      counter: data.counter,
      ...(data.transports ? { transports: data.transports as never } : {}),
    },
  });
  if (!verification.verified) return false;
  // The signature counter going backwards is how a cloned authenticator shows up.
  const next = verification.authenticationInfo.newCounter;
  if (data.counter > 0 && next <= data.counter) return false;
  db.prepare('UPDATE user_mfa SET data_enc = ?, last_used_at = ? WHERE id = ?').run(encryptInstance({ ...data, counter: next }), Date.now(), row.id);
  return true;
}

/* ───────────────────────── authenticator codes ───────────────────────── */

export function totpBegin(userId: string, accountLabel: string): { secret: string; uri: string } {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({ issuer: 'AuraMail', label: accountLabel, algorithm: 'SHA1', digits: 6, period: 30, secret });
  return { secret: secret.base32, uri: totp.toString() };
}

/** Confirm the app is set up by checking a code from it, then store the secret. */
export function totpConfirm(userId: string, secretBase32: string, code: string, name: string): Factor {
  const totp = new OTPAuth.TOTP({ issuer: 'AuraMail', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secretBase32) });
  const delta = totp.validate({ token: code.replace(/\s+/g, ''), window: TOTP_WINDOW });
  if (delta === null) throw new HttpError(400, 'That code is not right — check the app and try the next one');
  const id = newId();
  const now = Date.now();
  const data: TotpData = { label: name.trim().slice(0, 60) || 'Authenticator app', secret: secretBase32 };
  db.prepare('INSERT INTO user_mfa (id, user_id, kind, credential_hash, data_enc, last_step, created_at, last_used_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)').run(
    id,
    userId,
    'totp',
    encryptInstance(data),
    Math.floor(now / 30_000) + delta,
    now,
    now,
  );
  return { id, kind: 'totp', label: data.label, createdAt: now, lastUsedAt: now };
}

/**
 * Check a code from the authenticator app.
 *
 * A code is good for thirty seconds, which is thirty seconds in which someone reading over a shoulder could use
 * it too. The step that was accepted is written back in a compare-and-swap, so the same code cannot be spent
 * twice even if two requests arrive at once.
 */
export function totpVerify(userId: string, code: string): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const row of rows(userId).filter((r) => r.kind === 'totp')) {
    const data = decryptInstance(row.data_enc) as TotpData;
    const totp = new OTPAuth.TOTP({ issuer: 'AuraMail', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(data.secret) });
    const delta = totp.validate({ token: clean, window: TOTP_WINDOW });
    if (delta === null) continue;
    const step = Math.floor(Date.now() / 30_000) + delta;
    const swapped = db
      .prepare('UPDATE user_mfa SET last_step = ?, last_used_at = ? WHERE id = ? AND (last_step IS NULL OR last_step < ?)')
      .run(step, Date.now(), row.id, step);
    if (swapped.changes === 0) return false; // already spent
    return true;
  }
  return false;
}

/* ───────────────────────── recovery codes ───────────────────────── */

/** Replaces any existing set: the old codes stop working the moment new ones are shown. */
export function regenerateRecoveryCodes(userId: string): string[] {
  db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?').run(userId);
  const codes: string[] = [];
  const now = Date.now();
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    // Crockford-ish: no letters that can be misread for digits when someone copies these onto paper.
    const raw = crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).toUpperCase().replace(/[OIL]/g, 'X');
    const code = `${raw.slice(0, 5)}-${raw.slice(5)}`;
    codes.push(code);
    db.prepare('INSERT INTO mfa_recovery_codes (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)').run(newId(), userId, instanceHash(code), now);
  }
  return codes;
}

export function recoveryCodesLeft(userId: string): number {
  return db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL').get(userId)?.n ?? 0;
}

/** Single use: the code is marked spent in the same statement that accepts it. */
export function recoveryVerify(userId: string, code: string): boolean {
  const normalised = code.trim().toUpperCase().replace(/\s+/g, '');
  const withDash = normalised.includes('-') ? normalised : `${normalised.slice(0, 5)}-${normalised.slice(5)}`;
  const spent = db
    .prepare('UPDATE mfa_recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
    .run(Date.now(), userId, instanceHash(withDash));
  return spent.changes > 0;
}

/* ───────────────────────── audit ───────────────────────── */

export function auditAuth(event: string, opts: { userId?: string | null; actorId?: string | null; detail?: string; ip?: string | null }) {
  db.prepare('INSERT INTO auth_audit (id, user_id, actor_id, event, detail, ip, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    newId(),
    opts.userId ?? null,
    opts.actorId ?? null,
    event,
    opts.detail ?? null,
    opts.ip ?? null,
    Date.now(),
  );
}

export function markMfaEnforced(userId: string) {
  db.prepare('UPDATE users SET mfa_enforced = 1 WHERE id = ?').run(userId);
}

/** Remove every factor for a user (administrator rescue). Returns how many went. */
export function clearFactors(userId: string): number {
  const n = db.prepare('DELETE FROM user_mfa WHERE user_id = ?').run(userId).changes;
  db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM mfa_challenges WHERE user_id = ?').run(userId);
  return n;
}

/** Cooling-off after an administrator clears someone's factors, before their password may also be set. */
const MFA_RESET_COOLDOWN_MS = 24 * 3_600_000;

/** A human phrase when this user's factors were reset recently, or null. */
export function recentMfaReset(userId: string): string | null {
  const row = db
    .prepare<[string, number], { at: number }>("SELECT at FROM auth_audit WHERE user_id = ? AND event = 'admin.mfa-reset' AND at > ? ORDER BY at DESC LIMIT 1")
    .get(userId, Date.now() - MFA_RESET_COOLDOWN_MS);
  if (!row) return null;
  const hours = Math.max(1, Math.round((Date.now() - row.at) / 3_600_000));
  return hours < 2 ? 'less than an hour ago' : `${hours} hours ago`;
}

export interface AuthLogEntry {
  event: string;
  detail: string | null;
  ip: string | null;
  actorId: string | null;
  at: number;
}

export function authLog(userId: string, limit = 100): AuthLogEntry[] {
  return db
    .prepare<[string, number], { event: string; detail: string | null; ip: string | null; actor_id: string | null; at: number }>(
      'SELECT event, detail, ip, actor_id, at FROM auth_audit WHERE user_id = ? ORDER BY at DESC LIMIT ?',
    )
    .all(userId, limit)
    .map((r) => ({ event: r.event, detail: r.detail, ip: r.ip, actorId: r.actor_id, at: r.at }));
}

/**
 * What finishing an enrolment should do: hand over recovery codes, sign them in, or both.
 *
 * It lives here, apart from the route, because the bug it replaces was a silent lockout and silent lockouts
 * need a test. The route used to ask a single question — "is this their first ever factor?" — and do nothing
 * when the answer was no. Since `mfa_enforced` is never cleared, not even by an administrator's rescue, the
 * answer after a rescue was always no, and the person enrolling a replacement phone was never signed in.
 *
 * @param signedIn whether the person already has a full session (enrolling from Settings), as opposed to
 *   being held at the sign-in screen waiting for this factor.
 */
export function enrolmentPlan(userId: string, signedIn: boolean): { issueCodes: boolean; signIn: boolean } {
  return {
    // Only when they hold none. Regenerating on top of codes they already have would void those silently.
    issueCodes: recoveryCodesLeft(userId) === 0,
    // Any enrolment that happened mid-login finishes that login, first factor or fifth.
    signIn: !signedIn,
  };
}
