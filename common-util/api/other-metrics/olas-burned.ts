/**
 * Cumulative OLAS burned by the Burner contract on Ethereum, read from the contract's
 * `Burned` events.
 *
 * Each run starts from the previous `other` snapshot's `{ totalWei, scannedToBlock }`
 * (or the verified checkpoint in `./olas-burned-math.ts` on the first run), scans the
 * blocks after `scannedToBlock` up to the latest finalized block one range at a time,
 * and stores the new pair. Finalized blocks cannot be reorganised, so a counted burn
 * never disappears, and the published total is always a verified lower bound.
 *
 * Nodes cap the block range of one `eth_getLogs` call at very different sizes. A run
 * starts with ranges of 2,000 blocks and, when the node refuses one, asks for the same
 * blocks again in ranges half the size, down to 10 blocks.
 *
 * Health:
 * - reached the finalized block (or nothing new to scan): healthy.
 * - stopped short (a range of the smallest size failed, the range limit or the time
 *   budget was hit, the finalized block could not be read, or the node reported a
 *   finalized block below the stored cursor): the progress so far, flagged as lagging.
 * - previous snapshot unreadable, or an unexpected error: null with a fetch error, so the
 *   snapshot merge keeps the last published value.
 *
 * Operational limit: the public fallback node in `common-util/web3.ts` serves
 * `eth_getLogs` only for roughly the last 10,000 blocks, about a day and a half. If the
 * scan falls further behind than the node serves, every range from the stored cursor is
 * refused, and each run keeps publishing the last total flagged as lagging until the
 * checkpoint constants are moved forward or `ETHEREUM_RPC` points at a node with history.
 */
import type { OtherMetricsData } from 'common-util/api/other-metrics';
import {
  createStaleStatus,
  getFetchErrorAndCreateStaleStatus,
} from 'common-util/graphql/metric-utils';
import { MetricWithStatus } from 'common-util/graphql/types';
import { loadSnapshot } from 'common-util/snapshot-storage';
import { getBurnerBurnedAmounts, getFinalizedEthereumBlockNumber } from 'common-util/web3';
import {
  OLAS_BURNED_SOURCE,
  OlasBurnedValue,
  PreviousBurnRead,
  burnScanStart,
  scanBurnRanges,
} from './olas-burned-math';

/**
 * Hard limit for the whole fetch, previous-snapshot read and scan together. The `other`
 * snapshot saves nothing until every metric has resolved, so this metric must not hold
 * the other ones past the function's time limit.
 */
export const OLAS_BURNED_FETCH_BUDGET_MS = 60_000;
/**
 * The scan starts no new range after this long. Shorter than the hard limit, so a range
 * still in flight at this point has time to answer before the fetch is cut off.
 */
export const OLAS_BURNED_SCAN_BUDGET_MS = 45_000;

const healthyStatus = () =>
  createStaleStatus({ indexingErrors: [], fetchErrors: [], laggingSubgraphs: [] });

const laggingOlasBurnedStatus = () =>
  createStaleStatus({
    indexingErrors: [],
    fetchErrors: [],
    laggingSubgraphs: [OLAS_BURNED_SOURCE],
  });

const failedStatus = (reason: string) =>
  getFetchErrorAndCreateStaleStatus(`${OLAS_BURNED_SOURCE}:${reason}`);

// `loadSnapshot`, not `getSnapshot`: the latter returns null for a failed read and for a
// snapshot that does not exist yet alike, and only the second may start from the checkpoint.
const readPrevious = async (): Promise<PreviousBurnRead> => {
  const result = await loadSnapshot({ category: 'other' });
  if (result.outcome === 'error') {
    console.error(`${OLAS_BURNED_SOURCE}: previous snapshot unreadable (${result.error})`);
    return { read: false };
  }
  if (result.outcome === 'absent') return { read: true, value: undefined };
  return {
    read: true,
    value: (result.snapshot.data as Partial<OtherMetricsData> | undefined)?.olasBurned?.value,
  };
};

/**
 * Scans from `start` to the latest finalized block. Starts no new range once `deadline`
 * (a `Date.now()` value) has passed. Never throws and never returns null: the worst case
 * is `start` itself, flagged as lagging.
 */
export const scanOlasBurns = async (
  start: OlasBurnedValue,
  deadline: number,
  onProgress: (value: OlasBurnedValue) => void = () => {}
): Promise<MetricWithStatus<OlasBurnedValue>> => {
  let finalized: number;
  try {
    finalized = await getFinalizedEthereumBlockNumber();
  } catch (error) {
    console.error(`${OLAS_BURNED_SOURCE}: finalized block unreadable`, error);
    return { value: start, status: laggingOlasBurnedStatus() };
  }

  const value = await scanBurnRanges({
    start,
    targetBlock: finalized,
    readAmounts: getBurnerBurnedAmounts,
    shouldStop: () => Date.now() >= deadline,
    onProgress,
    onRangeError: ({ fromBlock, toBlock }, error, nextChunkBlocks) =>
      console.error(
        `${OLAS_BURNED_SOURCE}: blocks ${fromBlock}-${toBlock} failed; ${
          nextChunkBlocks ? `retrying in ranges of ${nextChunkBlocks} blocks` : 'stopping this run'
        }`,
        error
      ),
  });

  // A finalized block below the stored cursor means this node is behind the one that
  // served the previous run: nothing new was checked, so the value is not confirmed fresh.
  if (value.scannedToBlock < finalized || finalized < start.scannedToBlock) {
    console.error(
      `${OLAS_BURNED_SOURCE}: scanned to block ${value.scannedToBlock} of finalized ${finalized}; publishing as lagging`
    );
    return { value, status: laggingOlasBurnedStatus() };
  }
  return { value, status: healthyStatus() };
};

const runOlasBurnedFetch = async (
  deadline: number,
  onProgress: (value: OlasBurnedValue) => void
): Promise<MetricWithStatus<OlasBurnedValue | null>> => {
  try {
    const start = burnScanStart(await readPrevious());
    if (!start) return { value: null, status: failedStatus('previousSnapshot') };
    onProgress(start);
    return await scanOlasBurns(start, deadline, onProgress);
  } catch (error) {
    console.error(`${OLAS_BURNED_SOURCE}: fetch failed`, error);
    return { value: null, status: failedStatus('unexpected') };
  }
};

export const fetchOlasBurned = async (): Promise<MetricWithStatus<OlasBurnedValue | null>> => {
  const deadline = Date.now() + OLAS_BURNED_SCAN_BUDGET_MS;
  // The start state, then the total and cursor after every range read so far.
  let reached: OlasBurnedValue | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A single hung call (Blob read, finalized block, one range) must not outlive the
  // hard limit; the scan's own deadline check only runs between ranges. The ranges
  // already read are kept: without that, a scan that is always cut off would read the
  // same blocks on every run and never move.
  const timedOut = new Promise<MetricWithStatus<OlasBurnedValue | null>>((resolve) => {
    timer = setTimeout(() => {
      console.error(`${OLAS_BURNED_SOURCE}: no result within ${OLAS_BURNED_FETCH_BUDGET_MS} ms`);
      resolve(
        reached
          ? { value: reached, status: laggingOlasBurnedStatus() }
          : { value: null, status: failedStatus('timeout') }
      );
    }, OLAS_BURNED_FETCH_BUDGET_MS);
  });

  try {
    return await Promise.race([
      runOlasBurnedFetch(deadline, (value) => {
        reached = value;
      }),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
  }
};
