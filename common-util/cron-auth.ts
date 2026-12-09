import { createHash, timingSafeEqual } from 'crypto';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * Refresh routes only run for Vercel cron calls. When `CRON_SECRET` is set in the
 * project, Vercel sends `Authorization: Bearer <CRON_SECRET>` with every cron request.
 * Manual runs (backfills, preview checks) send the same header.
 *
 * With `CRON_SECRET` unset the routes refuse every call, except under `next dev`
 * (`NODE_ENV === 'development'`) so local runs keep working without it.
 */

type CronAuthInput = {
  method: string | undefined;
  authorization: string | string[] | undefined;
  secret: string | undefined;
  nodeEnv: string | undefined;
};

type CronAuthResult = { ok: true } | { ok: false; status: 401 | 405; message: string };

// Hash both sides first so the comparison takes the same time whatever their lengths.
const safeEqual = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export const checkCronAuth = ({
  method,
  authorization,
  secret,
  nodeEnv,
}: CronAuthInput): CronAuthResult => {
  if (method !== 'GET') {
    return { ok: false, status: 405, message: 'Method not allowed' };
  }

  if (!secret) {
    return nodeEnv === 'development'
      ? { ok: true }
      : { ok: false, status: 401, message: 'Unauthorized' };
  }

  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  if (typeof header !== 'string' || !safeEqual(header, `Bearer ${secret}`)) {
    return { ok: false, status: 401, message: 'Unauthorized' };
  }

  return { ok: true };
};

/**
 * Call first in every `pages/api/refresh-metrics/*` handler:
 * `if (!requireCronAuth(req, res)) return;`
 * Returns false after sending the 405/401 response.
 */
export const requireCronAuth = (req: NextApiRequest, res: NextApiResponse): boolean => {
  const result = checkCronAuth({
    method: req.method,
    authorization: req.headers.authorization,
    secret: process.env.CRON_SECRET,
    nodeEnv: process.env.NODE_ENV,
  });

  if (result.ok === false) {
    res.status(result.status).json({ message: result.message });
    return false;
  }
  return true;
};
