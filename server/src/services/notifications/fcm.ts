/**
 * Native-app push via Firebase Cloud Messaging (HTTP v1).
 *
 * Privacy: messages are data-only pings (`{ type, notificationId, threadId }`) — no sender, subject or body ever passes
 * through Google. The app wakes up, fetches the notification from this server over its own session and shows it.
 *
 * Credentials: a Firebase service-account JSON, from FCM_SERVICE_ACCOUNT_FILE / FCM_SERVICE_ACCOUNT_JSON (env wins) or
 * uploaded by an admin from the app (stored encrypted with the instance key in app_config).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { db } from '../../db';
import { encryptJson, instanceHash, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError, badRequest } from '../../lib/http';
import { deleteAppConfig, getAppConfig, setAppConfig } from '../platform/appConfig';

const CONFIG_KEY = 'fcm_service_account';
/** Always Google's token endpoint — never the `token_uri` from an uploaded file (that would be an SSRF vector). */
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const MAX_DEVICES_PER_USER = 20;

interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FcmStatus {
  configured: boolean;
  projectId: string | null;
  source: 'environment' | 'app' | null;
  /** The Android app's Firebase client config (google-services.json) has been uploaded. */
  clientConfigured: boolean;
}

/* ───────────── Configuration ───────────── */

export function parseServiceAccount(raw: string): ServiceAccount {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw badRequest('That is not valid JSON. Paste the whole service-account key file from Firebase.');
  }
  const str = (k: string) => (typeof json[k] === 'string' ? (json[k] as string).trim() : '');
  if (str('type') !== 'service_account') throw badRequest('This is not a service-account key (expected "type": "service_account").');
  const projectId = str('project_id');
  const clientEmail = str('client_email');
  const privateKey = str('private_key');
  if (!/^[a-z0-9-]{4,64}$/.test(projectId)) throw badRequest('The key file has no valid project_id.');
  if (!/^[^\s@]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/i.test(clientEmail)) throw badRequest('The key file has no valid client_email.');
  try {
    const key = crypto.createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== 'rsa') throw new Error('not RSA');
  } catch {
    throw badRequest('The key file has no valid RSA private_key.');
  }
  return { projectId, clientEmail, privateKey };
}

let envAccount: ServiceAccount | null | undefined;

function fromEnvironment(): ServiceAccount | null {
  if (envAccount !== undefined) return envAccount;
  envAccount = null;
  try {
    const file = process.env.FCM_SERVICE_ACCOUNT_FILE;
    const raw = file ? fs.readFileSync(file, 'utf8') : process.env.FCM_SERVICE_ACCOUNT_JSON;
    if (raw) envAccount = parseServiceAccount(raw);
  } catch (err) {
    console.error('[fcm] service account from environment is invalid:', (err as Error).message);
  }
  return envAccount;
}

function account(): { account: ServiceAccount; source: FcmStatus['source'] } | null {
  const env = fromEnvironment();
  if (env) return { account: env, source: 'environment' };
  const stored = getAppConfig<ServiceAccount>(CONFIG_KEY);
  return stored?.privateKey ? { account: stored, source: 'app' } : null;
}

export function getFcmStatus(): FcmStatus {
  const a = account();
  return { configured: !!a, projectId: a?.account.projectId ?? null, source: a?.source ?? null, clientConfigured: !!getFcmClientConfig() };
}

export function setFcmServiceAccount(raw: string): FcmStatus {
  if (fromEnvironment()) throw new HttpError(409, 'Firebase is configured by the server environment and cannot be changed here.');
  setAppConfig(CONFIG_KEY, parseServiceAccount(raw));
  cachedToken = null;
  return getFcmStatus();
}

export function clearFcmServiceAccount() {
  if (fromEnvironment()) throw new HttpError(409, 'Firebase is configured by the server environment and cannot be removed here.');
  deleteAppConfig(CONFIG_KEY);
  cachedToken = null;
}

/* ───────────── Android client config (google-services.json) ───────────── */

/*
 * The Android app initialises Firebase from this instead of a google-services.json baked into the APK, so the config
 * lives with the server (uploaded by an admin) rather than in the repository. These are client identifiers that a
 * signed-in app is given; the service-account key above is the secret and is never sent to clients.
 */
const CLIENT_KEY = 'fcm_client_config';

export interface FcmClientApp {
  packageName: string;
  appId: string;
  apiKey: string;
}

export interface FcmClientConfig {
  projectId: string;
  senderId: string;
  apps: FcmClientApp[];
}

export function parseClientConfig(raw: string): FcmClientConfig {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw badRequest('That is not valid JSON. Upload the google-services.json file from Firebase.');
  }
  const info = (json.project_info ?? {}) as Record<string, unknown>;
  const projectId = typeof info.project_id === 'string' ? info.project_id.trim() : '';
  const senderId = typeof info.project_number === 'string' ? info.project_number.trim() : '';
  if (!/^[a-z0-9-]{4,64}$/.test(projectId) || !/^\d{6,20}$/.test(senderId)) throw badRequest('This is not a google-services.json file (no project_info).');
  const apps: FcmClientApp[] = [];
  for (const c of Array.isArray(json.client) ? (json.client as Record<string, any>[]) : []) {
    const packageName = String(c?.client_info?.android_client_info?.package_name ?? '').trim();
    const appId = String(c?.client_info?.mobilesdk_app_id ?? '').trim();
    const apiKey = String(c?.api_key?.[0]?.current_key ?? '').trim();
    if (/^[a-zA-Z][\w.]{2,150}$/.test(packageName) && /^1:\d+:android:[0-9a-f]+$/.test(appId) && /^[\w-]{20,100}$/.test(apiKey)) apps.push({ packageName, appId, apiKey });
  }
  if (!apps.length) throw badRequest('The file has no Android app in it. Register the Android app in Firebase first.');
  return { projectId, senderId, apps };
}

export function getFcmClientConfig(): FcmClientConfig | null {
  return getAppConfig<FcmClientConfig>(CLIENT_KEY);
}

export function setFcmClientConfig(raw: string): FcmStatus {
  setAppConfig(CLIENT_KEY, parseClientConfig(raw));
  return getFcmStatus();
}

export function clearFcmClientConfig() {
  deleteAppConfig(CLIENT_KEY);
}

/** The Firebase options for one Android package (falls back to the first app in the file). */
export function fcmClientOptions(packageName: string | undefined): { projectId: string; senderId: string; appId: string; apiKey: string } | null {
  const cfg = getFcmClientConfig();
  if (!cfg) return null;
  const app = cfg.apps.find((a) => a.packageName === packageName) ?? cfg.apps[0];
  return { projectId: cfg.projectId, senderId: cfg.senderId, appId: app.appId, apiKey: app.apiKey };
}

/* ───────────── Devices ───────────── */

interface DeviceRow {
  id: string;
  user_id: string;
  data_enc: string;
}

interface DeviceData {
  token: string;
  platform: 'android';
  name: string;
}

const TOKEN_RE = /^[A-Za-z0-9_:\-.]{20,4096}$/;

export function registerDevice(userId: string, sessionId: string | null, input: { token: string; platform: 'android'; name?: string }) {
  if (!TOKEN_RE.test(input.token)) throw badRequest('Invalid device token');
  const hash = instanceHash(`fcm:${input.token}`);
  const data: DeviceData = { token: input.token, platform: input.platform, name: (input.name ?? '').replace(/[\x00-\x1f]/g, '').slice(0, 100) };
  const ts = Date.now();
  // A token belongs to exactly one signed-in user: re-registering moves it (phone signed into another account).
  db.prepare('DELETE FROM push_devices WHERE token_hash = ?').run(hash);
  db.prepare('INSERT INTO push_devices (id, user_id, token_hash, session_id, data_enc, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, NULL)').run(
    newId(),
    userId,
    hash,
    sessionId,
    encryptJson(userId, data),
    ts,
  );
  // Cap devices per user (drop the oldest).
  db.prepare(
    `DELETE FROM push_devices WHERE user_id = ? AND id NOT IN (SELECT id FROM push_devices WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`,
  ).run(userId, userId, MAX_DEVICES_PER_USER);
}

export function unregisterDevice(userId: string, token: string): boolean {
  return db.prepare('DELETE FROM push_devices WHERE user_id = ? AND token_hash = ?').run(userId, instanceHash(`fcm:${token}`)).changes > 0;
}

export function removeAllDevices(userId: string) {
  db.prepare('DELETE FROM push_devices WHERE user_id = ?').run(userId);
}

export function countDevices(userId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?').get(userId) as { n: number }).n;
}

/* ───────────── Delivery ───────────── */

let cachedToken: { value: string; expiresAt: number; clientEmail: string } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.clientEmail === sa.clientEmail && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.privateKey).toString('base64url');
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Firebase authentication failed: ${body.error_description ?? res.status}`);
  cachedToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000, clientEmail: sa.clientEmail };
  return body.access_token;
}

/** Data values must be strings; keep them to ids and enums only. */
export type FcmData = { type: 'mail' | 'send_failed' | 'test' } & Record<string, string>;

/** Send a data-only ping to every device of the user. Returns how many were delivered; removes dead tokens. */
export async function sendFcmToUser(userId: string, data: FcmData): Promise<number> {
  const cfg = account();
  if (!cfg) return 0;
  // Devices whose session expired or was revoked (sign-out, password change, admin disable) never get pings.
  db.prepare('DELETE FROM push_devices WHERE user_id = ? AND (session_id IS NULL OR session_id NOT IN (SELECT id FROM sessions))').run(userId);
  const rows = db.prepare<[string], DeviceRow>('SELECT id, user_id, data_enc FROM push_devices WHERE user_id = ?').all(userId);
  if (rows.length === 0) return 0;
  let token: string;
  try {
    token = await accessToken(cfg.account);
  } catch (err) {
    console.error('[fcm]', (err as Error).message);
    return 0;
  }
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.account.projectId)}/messages:send`;
  let sent = 0;
  await Promise.all(
    rows.map(async (row) => {
      const device = tryDecryptJson<DeviceData | null>(userId, row.data_enc, null);
      if (!device?.token) {
        db.prepare('DELETE FROM push_devices WHERE id = ?').run(row.id);
        return;
      }
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: device.token, data, android: { priority: 'HIGH', ttl: '21600s' } } }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          sent++;
          db.prepare('UPDATE push_devices SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id);
          return;
        }
        const text = await res.text().catch(() => '');
        // Token no longer valid (app uninstalled / data cleared): forget the device.
        if (res.status === 404 || /UNREGISTERED|registration-token-not-registered/.test(text)) {
          db.prepare('DELETE FROM push_devices WHERE id = ?').run(row.id);
        } else {
          console.warn('[fcm] delivery failed', res.status, text.slice(0, 200));
        }
      } catch (err) {
        console.warn('[fcm] delivery failed', (err as Error).message);
      }
    }),
  );
  return sent;
}
