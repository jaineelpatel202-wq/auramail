import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config';
import { decryptBuffer, encryptBuffer } from './cipher';

/** Encrypted file storage under data/blobs/<userId>/<kind>/<id>.bin (attachments cache, uploads). */

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

export function blobPath(userId: string, kind: string, id: string): string {
  return path.join(config.blobDir, safe(userId), safe(kind), safe(id) + '.bin');
}

export function writeBlob(userId: string, kind: string, id: string, data: Buffer): string {
  const file = blobPath(userId, kind, id);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, encryptBuffer(userId, data), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return file;
}

export function readBlob(userId: string, kind: string, id: string): Buffer | null {
  const file = blobPath(userId, kind, id);
  if (!fs.existsSync(file)) return null;
  return decryptBuffer(userId, fs.readFileSync(file));
}

export function deleteBlob(userId: string, kind: string, id: string) {
  fs.rmSync(blobPath(userId, kind, id), { force: true });
}

export function deleteUserBlobs(userId: string, kind?: string) {
  const dir = kind ? path.join(config.blobDir, safe(userId), safe(kind)) : path.join(config.blobDir, safe(userId));
  fs.rmSync(dir, { recursive: true, force: true });
}
