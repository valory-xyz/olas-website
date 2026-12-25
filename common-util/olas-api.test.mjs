// Loads the .ts module directly through Node's type-stripping, so it needs no build step.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getOlasApiUrl, handleOlasApiRequest } from './olas-api.ts';

const BASE_URL = 'https://api.example.test';

test('getOlasApiUrl: builds the upstream URL for each listed endpoint', () => {
  assert.equal(getOlasApiUrl(BASE_URL, 'total_supply'), `${BASE_URL}/total_supply`);
  assert.equal(getOlasApiUrl(BASE_URL, 'circulating_supply'), `${BASE_URL}/circulating_supply`);
});

test('getOlasApiUrl: returns null for an endpoint that is not listed', () => {
  assert.equal(getOlasApiUrl(BASE_URL, 'unknown'), null);
  assert.equal(getOlasApiUrl(BASE_URL, 'total_supply/extra'), null);
  assert.equal(getOlasApiUrl(BASE_URL, ''), null);
});

test('getOlasApiUrl: returns null for a missing or non-string value', () => {
  assert.equal(getOlasApiUrl(BASE_URL, undefined), null);
  assert.equal(getOlasApiUrl(BASE_URL, ['total_supply']), null);
});

const fakeFetch = (payload) => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    return { json: async () => payload };
  };
  return { fetch, calls };
};

test('handleOlasApiRequest: returns 404 for an unlisted endpoint without calling fetch', async () => {
  const { fetch, calls } = fakeFetch({ data: 1 });

  const response = await handleOlasApiRequest({ baseUrl: BASE_URL, endpoint: 'unknown', fetch });

  assert.deepEqual(response, { status: 404, body: { error: 'Not found' } });
  assert.deepEqual(calls, []);
});

test('handleOlasApiRequest: forwards a listed endpoint to the upstream URL', async () => {
  const { fetch, calls } = fakeFetch({ data: '1000', other: 'x' });

  const response = await handleOlasApiRequest({
    baseUrl: BASE_URL,
    endpoint: 'total_supply',
    fetch,
  });

  assert.deepEqual(response, { status: 200, body: { data: '1000' } });
  assert.deepEqual(calls, [`${BASE_URL}/total_supply`]);
});

test('handleOlasApiRequest: returns 500 when the upstream request fails', async () => {
  const fetch = async () => {
    throw new Error('network down');
  };

  const response = await handleOlasApiRequest({
    baseUrl: BASE_URL,
    endpoint: 'circulating_supply',
    fetch,
  });

  assert.deepEqual(response, { status: 500, body: { error: 'Internal server error' } });
});
