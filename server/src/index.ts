import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { createLocalSession } from './auth/localSession';
import './db';
import { api } from './routes';
import { csrfGuard, loadSession, purgeExpiredSessions } from './auth/sessions';
import { errorMiddleware } from './lib/http';
import { securityHeaders } from './lib/securityHeaders';
import { startMailEngine, stopMailEngine } from './services/mail/engine';
import { resumePendingFlagWrites } from './services/mail/operations';
import { startOutbound } from './services/outbound';
import { startContacts } from './services/contacts';
import { startSearch } from './services/search';
import { startAI } from './services/ai';
import { startCalendar } from './services/calendar/events';
import { startNotifications } from './services/notifications';
import { startOrganize } from './services/organize';
import { startConversationRegrouping } from './services/mail/grouping';

const app = express();
app.disable('x-powered-by');
// One hop: the reverse proxy in front of us. 'loopback' would trust an X-Forwarded-For sent by anything that can
// reach the listener directly, which lets a login flood rotate its apparent IP past the per-IP lockout.
app.set('trust proxy', 1);

app.use(securityHeaders());
app.use(cookieParser());
// Only the routes that carry a composed message (inline images are base64 in the HTML) need a large body. Everything
// else — including anything reachable before the session is loaded — is capped low, so an unauthenticated client
// can't make the server buffer and parse 30 MB per request.
const bigBody = express.json({ limit: '30mb' });
app.use('/api', loadSession, csrfGuard);
for (const p of ['/api/send', '/api/drafts', '/api/ai', '/api/signatures']) app.use(p, bigBody);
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
  startCalendar();
  await startOutbound();
  startOrganize();

  const server = app.listen(config.port, config.host, () => {
    console.log(`[auramail] API listening on http://${config.host}:${config.port} (${config.env})`);
    if (config.isProd && !config.localMode && /^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(config.publicUrl)) {
      console.warn(
        `[auramail] PUBLIC_URL is ${config.publicUrl}. Set it to this site's https:// address: Google/Microsoft sign-in, ` +
          'passkeys and notification links all use it.',
      );
    }
    if (!config.localMode) return;
    /*
     * Started by AuraMail.app on this Mac: hand the app a session and let it open straight into the mailbox.
     *
     * Printed on stdout as one line the parent reads and the log keeps, because the parent already has the pipe
     * and anything else — a file, a socket, an endpoint that gives a session to whoever asks — is a worse place
     * to put a credential. A fresh install has no user yet and says so, and the app shows its setup screen.
     */
    /*
     * Stop when the app that started us does.
     *
     * The engine holds IMAP connections and the port the next launch needs, so an orphan is not harmless. The
     * app cannot do this from outside: it would have to remember our pid, and the system reuses pids, so a
     * watcher that outlived its target could eventually kill a stranger. Watching our OWN parent cannot make
     * that mistake — ppid becomes 1 when it goes, whatever else is happening on the machine.
     */
    const parent = process.ppid;
    setInterval(() => {
      if (process.ppid !== parent) {
        console.log('[auramail] the app that started this engine has gone; stopping');
        process.exit(0);
      }
    }, 2000).unref();

    const local = createLocalSession();
    if (local) console.log(`[auramail] local-session ${JSON.stringify(local)}`);
    else console.log('[auramail] local-session none — no account set up yet');
  });
  server.requestTimeout = 0; // SSE

  try {
    resumePendingFlagWrites();
  } catch (err) {
    console.error('[mail] could not resume pending flag changes', err);
  }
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
