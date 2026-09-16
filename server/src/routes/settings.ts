import { Router } from 'express';
import type { DeepPartial, UserSettings } from '@shared/types';
import { route } from '../lib/http';
import { uid } from '../auth/sessions';
import { getSettings, updateSettings } from '../services/settings';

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
    res.json(updateSettings(uid(req), (req.body ?? {}) as DeepPartial<UserSettings>));
  }),
);
