import { CHAIN_CONFIG, VOTE_WEIGHTING_ADDRESS } from 'common-util/constants';
import { minIntervalMs, pacedRead } from 'common-util/rpc-pace';
import { Abi, AbiEvent, createPublicClient, http } from 'viem';
import { mainnet } from 'viem/chains';
import olasAbi from '../data/ABIs/Olas.json';
import tokenomicsAbi from '../data/ABIs/Tokenomics.json';
import voteWeightingAbi from '../data/ABIs/VoteWeighting.json';

// Contract reads only run server-side (snapshot builders / cron), so the
// server-only ETHEREUM_RPC env var is preferred; the public node is a fallback.
const ETHEREUM_RPC = process.env.ETHEREUM_RPC || 'https://ethereum-rpc.publicnode.com';

export const olasAddress: `0x${string}` = '0x0001A500A6B18995B03f44bb040A5fFc28E45CB0';
export const tokenomicsAddress: `0x${string}` = '0xc096362fa6f4A4B1a9ea68b1043416f3381ce300';
export const burnerAddress: `0x${string}` = '0x51eb65012ca5cEB07320c497F4151aC207FEa4E0';
export const voteWeightingAddress = VOTE_WEIGHTING_ADDRESS as `0x${string}`;

const ethereumClient = createPublicClient({
  chain: mainnet,
  transport: http(ETHEREUM_RPC, { retryDelay: minIntervalMs('ethereum') }),
});

/**
 * viem's overloaded `readContract` generic mis-resolves under this repo's
 * tsconfig (it collapses the EIP-7702 `CallParameters` union and demands a
 * required `authorizationList`). We never rely on viem's arg/return inference
 * here — the ABIs are validated against the live contracts and results are cast
 * to the shapes the callers expect — so we call through a narrowed signature.
 */
export type ReadContractParams = {
  address: `0x${string}`;
  abi: Abi;
  functionName: string;
  args?: unknown[];
};
export type ReadContractFn = (params: ReadContractParams) => Promise<unknown>;

const narrowReadContract = (client: { readContract: unknown }): ReadContractFn =>
  client.readContract as ReadContractFn;

// Mainnet reads are paced and retried like every other chain's: the tokenomics,
// supply and govern builders all fan out with `Promise.all`, so this endpoint sees
// the same bursts Base does.
const rawEthereumRead = narrowReadContract(ethereumClient);
const readContract: ReadContractFn = (params) =>
  pacedRead('ethereum', () => rawEthereumRead(params), `ethereum:${params.functionName}`);

// The Burner's `Burned(uint256 amount)` event. `amount` is not indexed: it is the log data.
const BURNED_EVENT = {
  type: 'event',
  name: 'Burned',
  inputs: [{ name: 'amount', type: 'uint256', indexed: false }],
} as const satisfies AbiEvent;

// Same narrowing as `readContract` above: only the parameters used here, and the decoded
// `args` read as unknown so the caller checks them instead of trusting the inference.
type GetLogsFn = (params: {
  address: `0x${string}`;
  event: AbiEvent;
  fromBlock: bigint;
  toBlock: bigint;
}) => Promise<Array<{ args?: Record<string, unknown> }>>;

const rawEthereumGetLogs = ethereumClient.getLogs as unknown as GetLogsFn;

/**
 * The `amount` of every `Burned` event the Burner contract emitted in blocks
 * `fromBlock … toBlock`, both inclusive. One paced `eth_getLogs` call; a node that
 * refuses the range throws. Non-strict on purpose: a log viem cannot decode comes back
 * with an undefined amount, so the caller can fail the range instead of dropping a burn.
 */
export const getBurnerBurnedAmounts = async (
  fromBlock: number,
  toBlock: number
): Promise<unknown[]> => {
  const logs = await pacedRead(
    'ethereum',
    () =>
      rawEthereumGetLogs({
        address: burnerAddress,
        event: BURNED_EVENT,
        fromBlock: BigInt(fromBlock),
        toBlock: BigInt(toBlock),
      }),
    'ethereum:getLogs:Burned'
  );
  return logs.map((log) => log.args?.amount);
};

/** Number of the latest finalized Ethereum block, which can no longer be reorganised. */
export const getFinalizedEthereumBlockNumber = async (): Promise<number> => {
  const block = await pacedRead(
    'ethereum',
    () => ethereumClient.getBlock({ blockTag: 'finalized' }),
    'ethereum:getBlock:finalized'
  );
  return Number(block.number);
};

// Per-chain read-contract functions built from CHAIN_CONFIG RPCs (server-only).
// Note: unlike the Ethereum reader above, there is no public-RPC fallback — a
// missing env var returns null and the caller fails that chain's metric.
const readersByChain: Record<string, ReadContractFn> = {};

export const getChainReader = (chain: string): ReadContractFn | null => {
  if (readersByChain[chain]) return readersByChain[chain];
  const rpcUrl = CHAIN_CONFIG[chain]?.rpc;
  if (!rpcUrl) {
    console.error(`[web3] no RPC configured for chain: ${chain}`);
    return null;
  }

  // Deliberately NOT `batch: true`. Batching would save HTTP round-trips, but Base's
  // proxyd answers a rate-limited batch with a single JSON-RPC error object instead of
  // an array: viem's batch scheduler hands every item `undefined`, the destructure
  // throws a code-less error, and what reaches the retry below is `UnknownRpcError`
  // (-1) — the `-32016` is gone, so the read fails and POL freezes. That is the exact
  // failure this file is meant to survive. Measured on viem 2.52.2 with a mock fetch:
  // batched = 4 requests and unrecognised, unbatched = recognised on the first
  // response (see `common-util/rpc-retry.test.mjs`).
  //
  // `pacedRead`'s retry only fires on rate limits viem's own transport retry does not
  // recognise, so the two layers never stack on the same error, and one unbatched read
  // retries as one request rather than re-sending a whole batch.
  //
  // viem's `retryCount` stays at its default of 3, because `rpc-retry` deliberately
  // declines the classes viem owns (429, -32005, -32603, code-less bodies) — zeroing it
  // would leave those retried by nobody. Its `retryDelay` is raised from 150ms to the
  // chain's gap: those retries happen inside a single paced call, so at the default a
  // throttled read could still put four requests on the wire inside a second, which is
  // the burst shape `paceRpc` exists to remove.
  const client = createPublicClient({
    transport: http(rpcUrl, { retryDelay: minIntervalMs(chain) }),
  });
  const read = narrowReadContract(client);

  readersByChain[chain] = (params) =>
    pacedRead(chain, () => read(params), `${chain}:${params.functionName}`);
  return readersByChain[chain];
};

/**
 * Read-only call against the OLAS token contract on Ethereum mainnet.
 * Returns the decoded result exactly as viem decodes it (uint256 -> bigint).
 */
export const readOlasContract = <T = any>(functionName: string, args: unknown[] = []): Promise<T> =>
  readContract({
    address: olasAddress,
    abi: olasAbi as unknown as Abi,
    functionName,
    args,
  }) as Promise<T>;

/**
 * Read-only call against the Tokenomics contract on Ethereum mainnet.
 * Note on decoded shapes (verified against the live contract):
 * - functions with a single named-tuple output (e.g. `mapEpochTokenomics`) decode
 *   to an OBJECT keyed by the struct field names (use `.maxBondFraction`, not `['6']`).
 * - functions with multiple outputs (e.g. `mapEpochStakingPoints`) decode to an ARRAY
 *   (use positional indices, e.g. `[3]`).
 */
export const readTokenomicsContract = <T = any>(
  functionName: string,
  args: unknown[] = []
): Promise<T> =>
  readContract({
    address: tokenomicsAddress,
    abi: tokenomicsAbi as unknown as Abi,
    functionName,
    args,
  }) as Promise<T>;

export type StakingNominee = { account: `0x${string}`; chainId: bigint };

/**
 * All staking-contract nominees registered in the VoteWeighting contract on Ethereum —
 * the set of programs Olas officially keeps for voting (and thus keeps funding).
 * `account` is the staking instance address left-padded to bytes32; `chainId` is the
 * chain it lives on. Includes the zero placeholder (index 0) and the 0x...dEaD
 * retainer — callers filter those out.
 */
export const getAllStakingNominees = (): Promise<StakingNominee[]> =>
  readContract({
    address: voteWeightingAddress,
    abi: voteWeightingAbi as unknown as Abi,
    functionName: 'getAllNominees',
  }) as Promise<StakingNominee[]>;
