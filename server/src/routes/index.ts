import { brokerageRouter } from './brokerage';
import { Router } from 'express';
import { requireAuth } from '../auth/sessions';
import { sseHandler } from '../realtime/hub';
import { authRouter } from './auth';
import { settingsRouter } from './settings';
import { accountsRouter } from './accounts';
import { foldersRouter } from './folders';
import { messagesRouter } from './messages';
import { threadsRouter } from './threads';
import { statusRouter } from './status';
import { sendRouter } from './send';
import { uploadsRouter } from './uploads';
import { draftsRouter } from './drafts';
import { signaturesRouter } from './signatures';
import { filtersRouter } from './filters';
import { contactsRouter } from './contacts';
import { securityRouter } from './security';
import { searchRouter } from './search';
import { labelsRouter } from './labels';
import { aiRouter } from './ai';
import { attachmentsRouter } from './attachments';
import { usersRouter } from './users';
import { dashboardRouter } from './dashboard';
import { notificationsRouter } from './notifications';
import { pushRouter } from './push';
import { integrationsRouter, oauthCallbackRouter } from './integrations';
import { calendarFeedRouter, calendarRouter } from './calendar';
import { cloudRouter } from './cloud';
import { dataRouter } from './data';
import { organizeRouter } from './organize';

/** Lead-owned. Mount table is fixed — agents implement the routers, they don't edit this file. */
export const api = Router();

api.use('/auth', authRouter);

// Everything below requires a session. Routers may add requireAdmin themselves.
api.get('/events', requireAuth, sseHandler);
api.use('/settings', requireAuth, settingsRouter);
api.use('/accounts', requireAuth, accountsRouter);
api.use('/folders', requireAuth, foldersRouter);
api.use('/messages', requireAuth, messagesRouter);
api.use('/threads', requireAuth, threadsRouter);
api.use('/status', requireAuth, statusRouter);
api.use('/send', requireAuth, sendRouter);
api.use('/uploads', requireAuth, uploadsRouter);
api.use('/drafts', requireAuth, draftsRouter);
api.use('/signatures', requireAuth, signaturesRouter);
api.use('/filters', requireAuth, filtersRouter);
api.use('/contacts', requireAuth, contactsRouter);
api.use('/security', requireAuth, securityRouter);
api.use('/search', requireAuth, searchRouter);
api.use('/labels', requireAuth, labelsRouter);
api.use('/ai', requireAuth, aiRouter);
api.use('/attachments', requireAuth, attachmentsRouter);
api.use('/users', requireAuth, usersRouter);
api.use('/dashboard', requireAuth, dashboardRouter);
api.use('/notifications', requireAuth, notificationsRouter);
api.use('/push', requireAuth, pushRouter);
api.use('/integrations', requireAuth, oauthCallbackRouter);
api.use('/integrations', requireAuth, integrationsRouter);
// Calendar apps subscribe to this without a session: the secret token in the link is the credential
api.use('/calendar/feed', calendarFeedRouter);
api.use('/calendar', requireAuth, calendarRouter);
api.use('/brokerage', requireAuth, brokerageRouter);
api.use('/cloud', requireAuth, cloudRouter);
api.use('/data', requireAuth, dataRouter);
api.use('/organize', requireAuth, organizeRouter);
