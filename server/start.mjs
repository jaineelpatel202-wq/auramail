// Production entry for hosts that need a plain JavaScript entry file (e.g. Hostinger Node.js web apps).
// Runs the server bundle from `npm run build` (dist/index.mjs), so nothing is compiled at runtime.
import os from 'node:os';
import path from 'node:path';

process.setSourceMapsEnabled(true);
process.env.NODE_ENV ??= 'production';
// Deploys replace the app folder, so keep the encrypted database and master key outside it.
process.env.AURAMAIL_DATA_DIR ??= path.join(os.homedir(), 'auramail-data');
// The host's proxy connects to the port it assigns in PORT.
process.env.HOST ??= '0.0.0.0';

// No top-level await: some hosts load the entry file with require(), which rejects it.
import('./dist/index.mjs').catch((err) => {
  console.error(err);
  process.exit(1);
});
