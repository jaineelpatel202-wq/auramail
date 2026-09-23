import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import './db';
import { api } from './routes';
import { csrfGuard, loadSession, purgeExpiredSessions } from './auth/sessions';
import { errorMiddleware } from './lib/http';
import { securityHeaders } from './lib/securityHeaders';
import { startMailEngine, stopMailEngine } from './services/mail/engine';
import { startOutbound } from './services/outbound';
import { startContacts } from './services/contacts';
import { startSearch } from './services/search';
import { startAI } from './services/ai';
import { startNotifications } from './services/notifications';
import { startConversationRegrouping } from './services/mail/grouping';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');

app.use(securityHeaders());
app.use(cookieParser());
// Only the routes that carry a composed message (inline images are base64 in the HTML) need a large body. Everything
// else — including anything reachable before the session is loaded — is capped low, so an unauthenticated client
// can't make the server buffer and parse 30 MB per request.
const bigBody = express.json({ limit: '30mb' });
app.use('/api', loadSession, csrfGuard);
for (const p of ['/api/send', '/api/drafts', '/api/ai']) app.use(p, bigBody);
app.use(express.json({ limit: '1mb' }));
app.use('/api', api);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

if (fs.existsSync(config.clientDist)) {
  app.use(express.static(config.clientDist, { index: false, maxAge: '1h' }));
  app.get('/{*splat}', (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
}

app.use(errorMiddleware);

async function main() {
  // Subscribers first so nothing emitted during mail-engine boot is missed.
  await startSearch();
  await startContacts();
  await startNotifications();
  await startAI();
  await startOutbound();

  const server = app.listen(config.port, config.host, () => {
    console.log(`[auramail] API listening on http://${config.host}:${config.port} (${config.env})`);
  });
  server.requestTimeout = 0; // SSE

  startMailEngine().catch((err) => console.error('[mail] engine failed to start', err));
  startConversationRegrouping();
  setInterval(purgeExpiredSessions, 60 * 60_000).unref();

  const shutdown = async () => {
    console.log('[auramail] shutting down');
    server.close();
    await stopMailEngine().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
