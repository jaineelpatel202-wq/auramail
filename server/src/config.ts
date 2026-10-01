import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

try {
  const envFile = path.join(PROJECT_ROOT, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
} catch {
  /* optional */
}

const dataDir = path.resolve(process.env.AURAMAIL_DATA_DIR ?? path.join(SERVER_ROOT, 'data'));

/**
 * Running inside AuraMail.app on someone's own Mac, rather than hosted for other people.
 *
 * In this mode the machine in front of you is the only client there will ever be: the app starts this process,
 * talks to it over the loopback interface, and nothing else can reach it. That makes a sign-in screen theatre —
 * the person already unlocked the Mac — so the app opens straight into the mailbox and the session is created
 * at launch. Everything else about the server is unchanged, including every check that stops a request from
 * one user touching another's mail: those are what make it correct, not what make it hosted.
 */
export const localMode = process.env.AURAMAIL_LOCAL === '1';

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  localMode,
  /** Loopback only in local mode, whatever HOST says — this process must never be reachable off the machine. */
  port: Number(process.env.PORT ?? (localMode ? 8765 : 4100)),
  host: localMode ? '127.0.0.1' : (process.env.HOST ?? '127.0.0.1'),
  /** Public URL of the web app (used for OAuth redirects & push notification links) */
  publicUrl: process.env.PUBLIC_URL ?? (process.env.NODE_ENV === 'production' ? 'http://localhost:4100' : 'http://localhost:5173'),
  /**
   * Cookies get Secure, and HSTS is sent, whenever this is true. Production defaults to on — self-hosting behind a
   * TLS-terminating proxy is the norm, and PUBLIC_URL (whose job is OAuth redirects) is a poor signal for it.
   * Set AURAMAIL_INSECURE_COOKIES=1 only to run production over plain HTTP, e.g. on a private LAN.
   */
  secureTransport: process.env.NODE_ENV === 'production' && process.env.AURAMAIL_INSECURE_COOKIES !== '1',
  dataDir,
  dbFile: path.join(dataDir, 'auramail.db'),
  blobDir: path.join(dataDir, 'blobs'),
  masterKeyFile: path.join(dataDir, 'master.key'),
  clientDist: path.join(PROJECT_ROOT, 'client', 'dist'),
  sessionCookie: 'am_session',
  sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
  maxUploadBytes: 25 * 1024 * 1024,
};

fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(config.blobDir, { recursive: true, mode: 0o700 });
