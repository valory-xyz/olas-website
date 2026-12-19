#!/usr/bin/env node
/**
 * Unit tests for the `/api/olas/[endpoint]` allowlist. Uses Node's built-in test runner
 * with type-stripping to load the .ts module directly. Run with `yarn olas-api:test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveOlasApiEndpoint } from './olas-api.ts';

test('resolveOlasApiEndpoint: accepts each listed endpoint', () => {
  assert.equal(resolveOlasApiEndpoint('total_supply'), 'total_supply');
  assert.equal(resolveOlasApiEndpoint('circulating_supply'), 'circulating_supply');
});

test('resolveOlasApiEndpoint: rejects an endpoint that is not listed', () => {
  assert.equal(resolveOlasApiEndpoint('unknown'), null);
  assert.equal(resolveOlasApiEndpoint('total_supply/extra'), null);
  assert.equal(resolveOlasApiEndpoint(''), null);
});

test('resolveOlasApiEndpoint: rejects a missing or non-string value', () => {
  assert.equal(resolveOlasApiEndpoint(undefined), null);
  assert.equal(resolveOlasApiEndpoint(['total_supply']), null);
});
