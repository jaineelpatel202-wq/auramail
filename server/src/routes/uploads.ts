import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { config } from '../config';
import { HttpError, badRequest, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { deleteUpload, saveUpload } from '../services/outbound';

/** OWNER: Agent B — composer attachments (encrypted at rest, purged after 7 days). */
export const uploadsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5, parts: 6 },
  defParamCharset: 'utf8',
});

function single(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, `File is too large (max ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB)`));
      return next(badRequest(`Upload failed: ${err.message}`));
    }
    next(err);
  });
}

uploadsRouter.post(
  '/',
  single,
  route((req, res) => {
    const file = req.file;
    if (!file) throw badRequest('No file received (multipart field "file")');
    res.status(201).json(saveUpload(uid(req), file));
  }),
);

uploadsRouter.delete(
  '/:id',
  route((req, res) => {
    deleteUpload(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);
