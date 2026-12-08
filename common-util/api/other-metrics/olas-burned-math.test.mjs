#!/usr/bin/env node
/**
 * Unit tests for the "OLAS burned" scan. Uses Node's built-in test runner with
 * type-stripping to load the .ts module directly. Run with `yarn olas-burned-math:test`.
 *
 * The total is built incrementally from `Burned` events, so a range skipped or counted
 * twice, or a run that starts from the wrong place, changes the published number with no
 * error. Those boundaries are pinned here; the live node cannot be reached from CI.
 */

/* eslint-disable no-undef -- standalone test module: uses JS built-in globals */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  OLAS_BURN_CHECKPOINT,
  OLAS_BURN_CHECKPOINT_BLOCK,
  OLAS_BURN_CHECKPOINT_TOTAL_WEI,
  addBurnAmounts,
  burnScanStart,
  formatOlasBurnedWei,
  narrowerBurnScanChunk,
  nextBurnScanRange,
  scanBurnRanges,
} from './olas-burned-math.ts';

const CHECKPOINT_TOTAL = '39144179410255177518760';

/**
 * A stand-in for the node: records every range asked for, refuses ranges wider than
 * `maxBlocks`, and returns the amounts of the burns (keyed by block) inside the range.
 */
const recordingReader = (burnsByBlock = {}, maxBlocks = Infinity) => {
  const calls = [];
  const reader = async (fromBlock, toBlock) => {
    calls.push([fromBlock, toBlock]);
    if (toBlock - fromBlock + 1 > maxBlocks) throw new Error('block range too large');
    return Object.entries(burnsByBlock)
      .filter(([block]) => Number(block) >= fromBlock && Number(block) <= toBlock)
      .flatMap(([, amounts]) => amounts);
  };
  return { reader, calls };
};

test('the checkpoint is the verified state after the first burn', () => {
  assert.equal(OLAS_BURN_CHECKPOINT_TOTAL_WEI, BigInt(CHECKPOINT_TOTAL));
  assert.deepEqual(OLAS_BURN_CHECKPOINT, {
    totalWei: CHECKPOINT_TOTAL,
    scannedToBlock: 26585383,
  });
});

test('with no previous value the run starts at the checkpoint and scans from the next block', () => {
  for (const value of [undefined, null]) {
    const start = burnScanStart({ read: true, value });
    assert.deepEqual(start, OLAS_BURN_CHECKPOINT);
    const first = nextBurnScanRange(start.scannedToBlock, OLAS_BURN_CHECKPOINT_BLOCK + 10, 2000);
    assert.equal(first.fromBlock, OLAS_BURN_CHECKPOINT_BLOCK + 1);
  }
});

test('an unreadable previous snapshot stops the run instead of restarting at the checkpoint', () => {
  assert.equal(burnScanStart({ read: false }), null);
});

test('a valid previous value is resumed from its own cursor', () => {
  const previous = { totalWei: '50000000000000000000000', scannedToBlock: 26600000 };
  const start = burnScanStart({ read: true, value: previous });
  assert.deepEqual(start, previous);
  assert.equal(nextBurnScanRange(start.scannedToBlock, 26600500, 2000).fromBlock, 26600001);
});

test('a previous value below the checkpoint, or malformed, is ignored', () => {
  const below = [
    { totalWei: (OLAS_BURN_CHECKPOINT_TOTAL_WEI - 1n).toString(), scannedToBlock: 26600000 },
    { totalWei: '50000000000000000000000', scannedToBlock: OLAS_BURN_CHECKPOINT_BLOCK - 1 },
  ];
  const malformed = [
    'not an object',
    {},
    { totalWei: 39144, scannedToBlock: 26600000 },
    { totalWei: '39144.17', scannedToBlock: 26600000 },
    { totalWei: '50000000000000000000000', scannedToBlock: '26600000' },
    { totalWei: '50000000000000000000000', scannedToBlock: 26600000.5 },
  ];
  for (const value of [...below, ...malformed]) {
    assert.deepEqual(
      burnScanStart({ read: true, value }),
      OLAS_BURN_CHECKPOINT,
      JSON.stringify(value)
    );
  }
});

test('nothing to scan when the finalized block is not past the cursor', async () => {
  assert.equal(nextBurnScanRange(1000, 1000, 2000), null);
  assert.equal(nextBurnScanRange(1000, 999, 2000), null);

  const { reader, calls } = recordingReader();
  const start = { totalWei: '7', scannedToBlock: 1000 };
  assert.deepEqual(await scanBurnRanges({ start, targetBlock: 1000, readAmounts: reader }), start);
  assert.deepEqual(calls, []);
});

test('ranges are inclusive and consecutive, with no gap or overlap, ending on a partial range', async () => {
  const { reader, calls } = recordingReader({ 3500: [5n] });
  const result = await scanBurnRanges({
    start: { totalWei: '10', scannedToBlock: 1000 },
    targetBlock: 5500,
    readAmounts: reader,
  });
  assert.deepEqual(calls, [
    [1001, 3000],
    [3001, 5000],
    [5001, 5500],
  ]);
  assert.deepEqual(result, { totalWei: '15', scannedToBlock: 5500 });
  assert.deepEqual(nextBurnScanRange(1000, 1001, 2000), { fromBlock: 1001, toBlock: 1001 });
});

test('a refused range is asked for again at half the size, and the smaller size is kept', async () => {
  // A node that serves at most 600 blocks per call.
  const { reader, calls } = recordingReader({ 1200: [3n], 2900: [4n] }, 600);
  const result = await scanBurnRanges({
    start: { totalWei: '0', scannedToBlock: 1000 },
    targetBlock: 3000,
    readAmounts: reader,
  });
  assert.deepEqual(calls, [
    [1001, 3000], // 2,000 blocks: refused
    [1001, 2000], // 1,000 blocks: refused
    [1001, 1500],
    [1501, 2000],
    [2001, 2500],
    [2501, 3000],
  ]);
  // Every block is covered once, so each burn is counted once.
  assert.deepEqual(result, { totalWei: '7', scannedToBlock: 3000 });
});

test('the size halves down to the floor, and a failure at the floor ends the run with its progress', async () => {
  assert.equal(narrowerBurnScanChunk(2000, 10), 1000);
  assert.equal(narrowerBurnScanChunk(15, 10), 10);
  assert.equal(narrowerBurnScanChunk(10, 10), null);
  assert.equal(narrowerBurnScanChunk(3, 10), null);

  const sizes = [];
  const result = await scanBurnRanges({
    start: { totalWei: '9', scannedToBlock: 1000 },
    targetBlock: 9000,
    readAmounts: async (from, to) => {
      sizes.push(to - from + 1);
      throw new Error('node down');
    },
  });
  assert.deepEqual(sizes, [2000, 1000, 500, 250, 125, 62, 31, 15, 10]);
  assert.deepEqual(result, { totalWei: '9', scannedToBlock: 1000 });
});

test('a failure after some progress keeps the ranges already counted', async () => {
  const calls = [];
  const result = await scanBurnRanges({
    start: { totalWei: '0', scannedToBlock: 0 },
    targetBlock: 100,
    chunkBlocks: 10,
    minChunkBlocks: 10,
    readAmounts: async (from, to) => {
      calls.push([from, to]);
      if (from > 20) throw new Error('refused');
      return [1n];
    },
  });
  assert.deepEqual(calls, [
    [1, 10],
    [11, 20],
    [21, 30],
  ]);
  assert.deepEqual(result, { totalWei: '2', scannedToBlock: 20 });
});

test('progress is reported after every range read, so a cut-off run keeps what it counted', async () => {
  const reported = [];
  const { reader } = recordingReader({ 1500: [3n], 3500: [4n] });
  const result = await scanBurnRanges({
    start: { totalWei: '1', scannedToBlock: 1000 },
    targetBlock: 5000,
    readAmounts: reader,
    onProgress: (value) => reported.push(value),
  });
  assert.deepEqual(reported, [
    { totalWei: '4', scannedToBlock: 3000 },
    { totalWei: '8', scannedToBlock: 5000 },
  ]);
  assert.deepEqual(result, reported.at(-1));

  const afterFailure = [];
  await scanBurnRanges({
    start: { totalWei: '0', scannedToBlock: 0 },
    targetBlock: 10,
    readAmounts: async () => {
      throw new Error('refused');
    },
    onProgress: (value) => afterFailure.push(value),
  });
  assert.deepEqual(afterFailure, []);
});

test('the range limit and the stop signal bound one run', async () => {
  const limited = recordingReader();
  const byCalls = await scanBurnRanges({
    start: { totalWei: '0', scannedToBlock: 0 },
    targetBlock: 1_000_000,
    readAmounts: limited.reader,
    maxCalls: 3,
  });
  assert.deepEqual(limited.calls, [
    [1, 2000],
    [2001, 4000],
    [4001, 6000],
  ]);
  assert.equal(byCalls.scannedToBlock, 6000);

  const stopped = recordingReader();
  const byStop = await scanBurnRanges({
    start: { totalWei: '0', scannedToBlock: 0 },
    targetBlock: 1_000_000,
    readAmounts: stopped.reader,
    shouldStop: () => stopped.calls.length >= 2,
  });
  assert.equal(stopped.calls.length, 2);
  assert.equal(byStop.scannedToBlock, 4000);
});

test('at a 10-block cap the range limit still covers the blocks of one six-hour interval', async () => {
  const { reader, calls } = recordingReader({}, 10);
  const result = await scanBurnRanges({
    start: { totalWei: '0', scannedToBlock: 0 },
    targetBlock: 1800,
    readAmounts: reader,
  });
  assert.equal(result.scannedToBlock, 1800);
  assert.ok(calls.length <= 200, `${calls.length} calls`);
});

test('amounts are summed exactly in BigInt, where a float would lose the last wei', () => {
  const sum = addBurnAmounts(OLAS_BURN_CHECKPOINT_TOTAL_WEI, [1n, 2n ** 80n + 1n]);
  assert.equal(sum, OLAS_BURN_CHECKPOINT_TOTAL_WEI + 2n ** 80n + 2n);
  assert.equal(addBurnAmounts(5n, []), 5n);
});

test('an amount viem could not decode fails the range instead of counting as zero', async () => {
  assert.throws(() => addBurnAmounts(0n, [1n, undefined]));
  assert.throws(() => addBurnAmounts(0n, [1]));

  const result = await scanBurnRanges({
    start: { totalWei: '4', scannedToBlock: 0 },
    targetBlock: 10,
    readAmounts: async () => [1n, undefined],
  });
  assert.deepEqual(result, { totalWei: '4', scannedToBlock: 0 });
});

test('the published figure is whole OLAS with separators, and nothing for no value', () => {
  assert.equal(formatOlasBurnedWei(CHECKPOINT_TOTAL), '39,144');
  assert.equal(formatOlasBurnedWei(null), null);
  assert.equal(formatOlasBurnedWei('0'), null);
});
