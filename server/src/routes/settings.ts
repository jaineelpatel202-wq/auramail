import { Router } from 'express';
import type { DeepPartial, UserSettings } from '@shared/types';
import { z } from 'zod';
import { CURRENT_RELEASE, RELEASES, type WhatsNewResponse } from '@shared/whatsNew';
import { HttpError, parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { assertSettingsPatchAllowed, getSettings, updateSettings } from '../services/settings';

export const settingsRouter = Router();

settingsRouter.get(
  '/',
  route((req, res) => {
    res.json(getSettings(uid(req)));
  }),
);

settingsRouter.put(
  '/',
  route((req, res) => {
    const patch = (req.body ?? {}) as DeepPartial<UserSettings>;
    assertSettingsPatchAllowed(req.user!, patch);
    res.json(updateSettings(uid(req), patch));
  }),
);

/** The newest release's features, and whether this user has acknowledged them ("I understand"). */
settingsRouter.get(
  '/whats-new',
  route((req, res) => {
    const seen = getSettings(uid(req)).whatsNew.acknowledged;
    res.json({ release: CURRENT_RELEASE, acknowledged: !CURRENT_RELEASE || seen === CURRENT_RELEASE.id } satisfies WhatsNewResponse);
  }),
);

settingsRouter.post(
  '/whats-new/ack',
  route((req, res) => {
    const body = parse(z.object({ id: z.string().min(1).max(100) }), req.body);
    if (!RELEASES.some((r) => r.id === body.id)) throw new HttpError(400, 'Unknown release');
    updateSettings(uid(req), { whatsNew: { acknowledged: body.id, acknowledgedAt: Date.now() } });
    res.json({ release: CURRENT_RELEASE, acknowledged: !CURRENT_RELEASE || body.id === CURRENT_RELEASE.id } satisfies WhatsNewResponse);
  }),
);
