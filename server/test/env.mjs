// Loaded before every test file (see the "test" script): a throwaway encrypted database per test process.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.AURAMAIL_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'auramail-test-'));
process.env.AURAMAIL_MASTER_KEY = crypto.randomBytes(32).toString('base64');
process.on('exit', () => fs.rmSync(process.env.AURAMAIL_DATA_DIR, { recursive: true, force: true }));
