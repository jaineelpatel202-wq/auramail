import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, type ZodType } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const forbidden = (msg = 'Forbidden') => new HttpError(403, msg);

/** Wrap an async handler; thrown errors go to the error middleware. Express 5 also does this, kept for clarity. */
export function route(fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** Parse & validate with zod, throwing a 400 with readable issues. */
export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`);
    throw badRequest(issues[0] ?? 'Invalid request', issues);
  }
  return result.data;
}

/** Query-string helpers */
export const qBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');
export const qInt = (def: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(def);

export function errorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  const e = err as { type?: string; status?: number; message?: string };
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Payload too large' });
    return;
  }
  if (e?.type === 'entity.parse.failed') {
    // Don't log it: the parser error carries the raw request body (which may be a password).
    res.status(400).json({ error: 'Invalid JSON body' });
    return;
  }
  console.error('[error]', err);
  // Only messages we wrote ourselves (HttpError, i.e. 4xx) are safe to show: anything else may name internals.
  const status = e?.status && e.status >= 400 && e.status < 500 ? e.status : 500;
  res.status(status).json({ error: status < 500 ? (e?.message ?? 'Request failed') : 'Internal server error' });
}

export function now(): number {
  return Date.now();
}
