// Loads the .ts module directly through Node's type-stripping, so it needs no build step.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getOlasApiUrl } from './olas-api.ts';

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
