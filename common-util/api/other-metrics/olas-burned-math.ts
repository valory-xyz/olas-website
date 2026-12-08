/**
 * Pure helpers behind the "OLAS burned" total, kept free of runtime imports so
 * `node --test` can load this file directly. Run with `yarn olas-burned-math:test`.
 *
 * The total counts every burn executed by the protocol's Burner contract on Ethereum
 * (`0x51eb65012ca5cEB07320c497F4151aC207FEa4E0`). It is built incrementally: a verified
 * checkpoint, plus the `amount` of every `Burned(uint256 amount)` event in the blocks
 * after the last block already scanned. The total and that block travel together in the
 * `other` snapshot, so each run continues where the previous one stopped. The node limit
 * this design lives with is described in `./olas-burned.ts`.
 */

const WEI_PER_OLAS = 10n ** 18n;

/** One run's result: the cumulative total and the last block it covers, inclusive. */
export type OlasBurnedValue = { totalWei: string; scannedToBlock: number };

/**
 * Verified state of the Burner after block 26585383: one burn ever, 39,144.1794 OLAS,
 * tx 0x9661e4cb9ee38aec001f6a99ceb5993b3fc9b86f334e0dea76ec64534528d212. A run with no
 * usable previous value starts here.
 */
export const OLAS_BURN_CHECKPOINT_BLOCK = 26585383;
export const OLAS_BURN_CHECKPOINT_TOTAL_WEI = 39144179410255177518760n;

export const OLAS_BURN_CHECKPOINT: OlasBurnedValue = {
  totalWei: OLAS_BURN_CHECKPOINT_TOTAL_WEI.toString(),
  scannedToBlock: OLAS_BURN_CHECKPOINT_BLOCK,
};

/** Blocks per `eth_getLogs` call a run starts with, inclusive of both ends. */
export const BURN_SCAN_CHUNK_BLOCKS = 2000;
/**
 * Smallest range a run narrows down to. Nodes cap the block range of `eth_getLogs` at
 * very different sizes, and the cap of the configured node is not known to this code, so
 * a refused range is retried at half the size down to this floor.
 */
export const BURN_SCAN_MIN_CHUNK_BLOCKS = 10;
/**
 * Upper bound on the ranges one run asks for, refused ones included. The transport may
 * retry a request, so the node can see more requests than this. At the floor, 200 ranges
 * cover 2,000 blocks, a little more than Ethereum produces between two runs (about 1,800
 * in six hours).
 */
export const BURN_SCAN_MAX_CALLS = 200;

/** Source name in the metric status, shown under "Affected Sources" when it lags. */
export const OLAS_BURNED_SOURCE = 'olasBurned:ethereum';

const isWeiString = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+$/.test(value);

/**
 * Whether a stored value can be resumed from: well-formed, and at or past the checkpoint
 * in both the total and the block. Anything else is ignored rather than trusted.
 */
export const isResumableBurnValue = (value: unknown): value is OlasBurnedValue => {
  if (typeof value !== 'object' || value === null) return false;
  const { totalWei, scannedToBlock } = value as Partial<OlasBurnedValue>;
  return (
    isWeiString(totalWei) &&
    BigInt(totalWei) >= OLAS_BURN_CHECKPOINT_TOTAL_WEI &&
    Number.isSafeInteger(scannedToBlock) &&
    scannedToBlock >= OLAS_BURN_CHECKPOINT_BLOCK
  );
};

/**
 * The previous `other` snapshot as the run saw it: `read: false` when reading it failed,
 * otherwise the stored value for this metric (undefined when the snapshot or the key does
 * not exist yet).
 */
export type PreviousBurnRead = { read: false } | { read: true; value: unknown };

/**
 * Where a run starts, or null when it must not run at all.
 *
 * A failed read is not the same as "no previous value": starting from the checkpoint
 * then would publish a total below one already published, on a node that cannot serve
 * the blocks in between. Only a snapshot that was read and holds no usable value (the
 * first run after deployment) starts from the checkpoint.
 */
export const burnScanStart = (previous: PreviousBurnRead): OlasBurnedValue | null => {
  if (!previous.read) return null;
  return isResumableBurnValue(previous.value)
    ? { totalWei: previous.value.totalWei, scannedToBlock: previous.value.scannedToBlock }
    : OLAS_BURN_CHECKPOINT;
};

export type BlockRange = { fromBlock: number; toBlock: number };

/**
 * The next inclusive range to read: it starts right after the cursor, holds at most
 * `chunkBlocks` blocks and never passes `targetBlock`. Null when the target is not past
 * the cursor.
 */
export const nextBurnScanRange = (
  scannedToBlock: number,
  targetBlock: number,
  chunkBlocks: number
): BlockRange | null => {
  const fromBlock = scannedToBlock + 1;
  if (fromBlock > targetBlock) return null;
  return { fromBlock, toBlock: Math.min(fromBlock + chunkBlocks - 1, targetBlock) };
};

/**
 * The range size to retry with after a read of `failedBlocks` blocks failed: half of it,
 * never below `minChunkBlocks`. Null when the failed read was already at the floor, which
 * ends the run.
 */
export const narrowerBurnScanChunk = (
  failedBlocks: number,
  minChunkBlocks: number = BURN_SCAN_MIN_CHUNK_BLOCKS
): number | null =>
  failedBlocks <= minChunkBlocks ? null : Math.max(minChunkBlocks, Math.floor(failedBlocks / 2));

/**
 * Adds one range's `Burned` amounts to the total. Throws on an amount that is not a
 * bigint (a log viem could not decode), so the caller fails that range instead of
 * counting the burn as zero.
 */
export const addBurnAmounts = (totalWei: bigint, amounts: ReadonlyArray<unknown>): bigint =>
  amounts.reduce<bigint>((sum, amount) => {
    if (typeof amount !== 'bigint' || amount < 0n) {
      throw new Error(`Burned event with an unreadable amount: ${String(amount)}`);
    }
    return sum + amount;
  }, totalWei);

type BurnScanParams = {
  start: OlasBurnedValue;
  /** Last block to cover, inclusive. */
  targetBlock: number;
  /** Reads the `Burned` amounts of one inclusive range; throws when the node refuses it. */
  readAmounts: (fromBlock: number, toBlock: number) => Promise<ReadonlyArray<unknown>>;
  /** Checked before every read; true stops the scan with the progress made so far. */
  shouldStop?: () => boolean;
  /** Called for every failed read with the size the next one will use, or null at the floor. */
  onRangeError?: (range: BlockRange, error: unknown, nextChunkBlocks: number | null) => void;
  /** Called after every successful read with the total and cursor reached so far. */
  onProgress?: (value: OlasBurnedValue) => void;
  chunkBlocks?: number;
  minChunkBlocks?: number;
  maxCalls?: number;
};

/**
 * Walks from `start` towards `targetBlock` one range at a time. A successful read adds
 * its amounts and moves the cursor to the end of the range. A failed read moves nothing:
 * the same blocks are asked for again in a range half the size, and the smaller size is
 * kept for the rest of the run. The scan ends at the target, at the call limit, when
 * `shouldStop` says so, or when a read at the smallest size fails. It never throws; the
 * returned pair is always a total that matches its cursor.
 */
export const scanBurnRanges = async ({
  start,
  targetBlock,
  readAmounts,
  shouldStop = () => false,
  onRangeError = () => {},
  onProgress = () => {},
  chunkBlocks = BURN_SCAN_CHUNK_BLOCKS,
  minChunkBlocks = BURN_SCAN_MIN_CHUNK_BLOCKS,
  maxCalls = BURN_SCAN_MAX_CALLS,
}: BurnScanParams): Promise<OlasBurnedValue> => {
  let totalWei = BigInt(start.totalWei);
  let { scannedToBlock } = start;
  let size = chunkBlocks;

  for (let calls = 0; calls < maxCalls && !shouldStop(); calls += 1) {
    const range = nextBurnScanRange(scannedToBlock, targetBlock, size);
    if (!range) break;
    try {
      totalWei = addBurnAmounts(totalWei, await readAmounts(range.fromBlock, range.toBlock));
      scannedToBlock = range.toBlock;
      onProgress({ totalWei: totalWei.toString(), scannedToBlock });
    } catch (error) {
      const narrower = narrowerBurnScanChunk(range.toBlock - range.fromBlock + 1, minChunkBlocks);
      onRangeError(range, error, narrower);
      if (narrower === null) break;
      size = narrower;
    }
  }

  return { totalWei: totalWei.toString(), scannedToBlock };
};

/**
 * The published total as whole OLAS with thousands separators, rounded down:
 * `39,144` for the first burn. The homepage tile and its machine-readable sentence both
 * print this, so the two always show the same figure. Null when there is nothing to
 * show: an absent or malformed value, or a zero total, which would contradict the burn
 * that has already happened.
 */
export const formatOlasBurnedWei = (wei: string | null | undefined): string | null => {
  if (!isWeiString(wei)) return null;
  const wholeOlas = BigInt(wei) / WEI_PER_OLAS;
  return wholeOlas > 0n ? wholeOlas.toLocaleString('en-US') : null;
};
