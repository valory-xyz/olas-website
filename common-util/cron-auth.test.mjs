#!/usr/bin/env node
/**
 * Unit tests for the refresh-metrics cron guard. Uses Node's built-in test runner with
 * type-stripping to load the .ts module directly — no new devDependencies, no build step.
 * Run with `yarn cron-auth:test`.
 *
 * Refresh routes only run for Vercel cron calls: Vercel sends
 * `Authorization: Bearer <CRON_SECRET>` with each cron request, manual runs send the same
 * header, and with no secret configured the routes refuse outside `next dev`.
 */

/* eslint-disable no-undef -- standalone test module: uses JS built-in globals */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkCronAuth, requireCronAuth } from './cron-auth.ts';

const SECRET = 'test-cron-secret';
const base = { method: 'GET', secret: SECRET, nodeEnv: 'production' };

test('no Authorization header is refused with 401', () => {
  assert.deepEqual(checkCronAuth({ ...base, authorization: undefined }), {
    ok: false,
    status: 401,
    message: 'Unauthorized',
  });
});

test('a wrong bearer is refused with 401, whatever its length', () => {
  for (const authorization of [
    'Bearer wrong',
    `Bearer ${SECRET}x`,
    `Bearer ${SECRET.slice(0, -1)}`,
    SECRET,
    `bearer ${SECRET}`,
    '',
  ]) {
    const result = checkCronAuth({ ...base, authorization });
    assert.equal(result.ok, false, authorization);
    assert.equal(result.ok === false && result.status, 401, authorization);
  }
});

test('the right bearer is allowed', () => {
  assert.deepEqual(checkCronAuth({ ...base, authorization: `Bearer ${SECRET}` }), {
    ok: true,
  });
});

test('a repeated header is judged by its first value', () => {
  assert.equal(checkCronAuth({ ...base, authorization: [`Bearer ${SECRET}`] }).ok, true);
  assert.equal(checkCronAuth({ ...base, authorization: ['Bearer wrong'] }).ok, false);
});

test('with CRON_SECRET unset, every non-dev environment refuses', () => {
  for (const nodeEnv of ['production', 'test', undefined]) {
    for (const secret of [undefined, '']) {
      const result = checkCronAuth({
        method: 'GET',
        authorization: 'Bearer ',
        secret,
        nodeEnv,
      });
      assert.equal(result.ok === false && result.status, 401, `${nodeEnv}/${secret}`);
    }
  }
});

test('with CRON_SECRET unset, next dev runs without a header', () => {
  assert.deepEqual(
    checkCronAuth({
      method: 'GET',
      authorization: undefined,
      secret: undefined,
      nodeEnv: 'development',
    }),
    { ok: true }
  );
});

test('with CRON_SECRET set, next dev still needs the header', () => {
  assert.equal(
    checkCronAuth({ ...base, nodeEnv: 'development', authorization: undefined }).ok,
    false
  );
});

test('non-GET methods get 405, even with the right bearer', () => {
  for (const method of ['POST', 'PUT', 'DELETE', undefined]) {
    assert.deepEqual(checkCronAuth({ ...base, method, authorization: `Bearer ${SECRET}` }), {
      ok: false,
      status: 405,
      message: 'Method not allowed',
    });
  }
});

const fakeRes = () => {
  const res = { statusCode: null, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    return res;
  };
  return res;
};

const withEnv = (env, fn) => {
  const saved = { CRON_SECRET: process.env.CRON_SECRET, NODE_ENV: process.env.NODE_ENV };
  Object.assign(process.env, env);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

test('requireCronAuth sends 401 and returns false on a wrong bearer', () => {
  withEnv({ CRON_SECRET: SECRET, NODE_ENV: 'production' }, () => {
    const res = fakeRes();
    const ok = requireCronAuth(
      { method: 'GET', headers: { authorization: 'Bearer nope' }, query: {} },
      res
    );
    assert.equal(ok, false);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { message: 'Unauthorized' });
  });
});

test('requireCronAuth lets the right bearer through without responding', () => {
  withEnv({ CRON_SECRET: SECRET, NODE_ENV: 'production' }, () => {
    const res = fakeRes();
    const ok = requireCronAuth(
      { method: 'GET', headers: { authorization: `Bearer ${SECRET}` }, query: { agent: 'x' } },
      res
    );
    assert.equal(ok, true);
    assert.equal(res.statusCode, null);
  });
});

test('requireCronAuth refuses when CRON_SECRET is unset outside next dev', () => {
  withEnv({ CRON_SECRET: undefined, NODE_ENV: 'production' }, () => {
    const res = fakeRes();
    assert.equal(requireCronAuth({ method: 'GET', headers: {}, query: {} }, res), false);
    assert.equal(res.statusCode, 401);
  });
});

// Every refresh route must run the guard before anything else, so a refused call never
// reaches a fetch or a Blob write.
test('every refresh-metrics handler calls requireCronAuth first', () => {
  const dir = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'pages',
    'api',
    'refresh-metrics'
  );
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 8, `expected the refresh handlers, found ${files.length}`);
  for (const file of files) {
    const src = readFileSync(join(dir, file), 'utf8');
    assert.match(
      src,
      /export default async function handler\(req: NextApiRequest, res: NextApiResponse\) \{\s*if \(!requireCronAuth\(req, res\)\) return;/,
      file
    );
  }
});
