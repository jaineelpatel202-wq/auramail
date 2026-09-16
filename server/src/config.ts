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

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT ?? 4100),
  host: process.env.HOST ?? '127.0.0.1',
  /** Public URL of the web app (used for OAuth redirects & push notification links) */
  publicUrl: process.env.PUBLIC_URL ?? (process.env.NODE_ENV === 'production' ? 'http://localhost:4100' : 'http://localhost:5173'),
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
