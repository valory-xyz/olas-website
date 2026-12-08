import { GraphQLClient } from 'graphql-request';

import {
  CONNECT_AGENT_ID,
  CONNECT_CHAINS,
  CONNECT_MARKETPLACE_CHAINS,
  type ConnectMarketplaceChain,
  OMENSTRAT_AGENT_CLASSIFICATION,
  POLYSTRAT_AGENT_CLASSIFICATION,
} from 'common-util/constants';
import { DaaSeriesPoint } from 'common-util/explorer';
import {
  BABYDEGEN_GRAPH_CLIENTS,
  polymarketAgentsGraphClient,
  predictAgentsGraphClient,
} from 'common-util/graphql/client';
import {
  checkSubgraphLag,
  createStaleStatus,
  getChainBlockNumber,
  getFetchErrorAndCreateStaleStatus,
} from 'common-util/graphql/metric-utils';
import {
  dailyBabydegenPopulationMetricsQuery,
  explorerOmenstratSeriesQuery,
  explorerRegistrySeriesSquidQuery,
  getAgentServicesPageQuery,
  getAgentServicesPageSquidQuery,
  getExplorerMarketplaceRequestEventsQuery,
  getExplorerMarketplaceRequestEventsSquidQuery,
  getExplorerBetsQuery,
  getExplorerDailyProfitStatsQuery,
  getPolymarketBetsByTimeRangeQuery,
  mechAtaTransactionsQuery,
  mechAtaTransactionsSquidQuery,
  PolymarketBetRow,
  PolymarketBetsResponse,
} from 'common-util/graphql/queries';
import { requestMarketplace, requestRegistry } from 'common-util/graphql/indexer-requests';
import type { RegistryChain } from 'common-util/indexers';
import { MetricWithStatus, WithMeta } from 'common-util/graphql/types';
import { getMidnightUtcTimestampDaysAgo } from 'common-util/time';

/** Registry-derived daily series (DAA + transactions), aligned to the same dates. */
type RegistrySeries = {
  /** Daily Active Agents — active multisigs summed across the trader agents per day. */
  daa: DaaSeriesPoint[];
  /** On-chain transactions per day. */
  transactions: DaaSeriesPoint[];
};

/** Every daily series the Explorer heatmap can render. */
export type ExplorerSeries = RegistrySeries & {
  /**
   * Prediction Accuracy — daily win-rate (%) of resolved bets. Sparse: only days
   * with at least MIN_BETS_PER_DAY resolved bets are included; thinner days are
   * omitted and render as no-data cells.
   */
  accuracy: DaaSeriesPoint[];
  /**
   * Return on Investment — daily partial ROI (%): settlement-day profit over the
   * settled cost basis (`dailyTradedSettled + dailyFeesSettled`), summed across
   * agents. Can be negative. Sparse, bounded to a recent window
   * (ROI_WINDOW_DAYS) since the per-agent daily rows are high-volume.
   */
  roi: DaaSeriesPoint[];
};

type DailyOmenstratRow = {
  dayTimestamp: string;
  activeMultisigCount: number;
  txCount: string;
};

type DailyOmenstratResponse = WithMeta<{ dailyAgentPerformances: DailyOmenstratRow[] }>;

// Omenstrat trader agents on Gnosis. Note this deliberately includes legacy agentId 12
// in addition to the canonical trader IDs (14, 25): trader-quickstart originally
// hardcoded AGENT_ID=12 when minting trader services, and trader-quickstart PR #104
// (~2023-11) only migrated NON-staking services on-chain to 14/25 — staked trader
// services intentionally keep AGENT_ID=12 (to avoid breaking Everest staking reward
// claims). So all trader activity from inception (2023-07-12) until ~2023-11-18, plus
// staked traders ever since, is recorded on-chain under agentId 12. Scoping to [14, 25]
// alone hid ~4 months of early history and the heatmap appeared to start 2023-11-17;
// [12, 14, 25] recovers it. We do NOT reuse OMENSTRAT_AGENT_CLASSIFICATION.valory_trader
// here because the Predict page's DAA tile depends on that staying [14, 25].
//
// Verified by classifying all 3,264 Gnosis services via their configHash IPFS metadata
// (service/valory/trader*): 3,020 are traders, spread across agentIds 12/14/25 and many
// with no agentId at all. Excluded: 40 (valory/optimus — babydegen liquidity trader) and
// 71 (Supafund) are different economies. The ~12 genuine non-trader services still filed
// under agentId 12 contribute only ~45 active-day rows (mostly zero-activity test
// services) — below the heatmap's quantile colour resolution, so they need no filtering.
const OMENSTRAT_AGENT_IDS = [...OMENSTRAT_AGENT_CLASSIFICATION.valory_trader, 12];
// Polystrat (Polymarket) trader agents on Polygon — agentId 86 only.
const POLYSTRAT_AGENT_IDS = POLYSTRAT_AGENT_CLASSIFICATION.valory_trader;

// Wide enough to cover the trader's first active day (2023-07-12). The transform
// trims leading zero-days, so an over-wide window just self-trims to inception.
// (1500d reaches back to ~2022-05, keeping inception covered well past 2027.)
const SERIES_WINDOW_DAYS = 1500;
const ONE_DAY_SECONDS = 24 * 60 * 60;

// The proxy occasionally 504s on the heavier paged query — retry transient
// failures with backoff (a warm retry usually hits the subgraph's cache).
const REQUEST_ATTEMPTS = 2;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Retry a request with backoff — the predict-agents gateway occasionally
// rate-limits / 502s a page during a long backfill.
const requestWithRetry = async <T>(fn: () => Promise<T>, attempts = 3): Promise<T> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(500 * attempt);
    }
  }
  throw lastError;
};

// The subgraph caps `first` at 1000, so we page through with skip. One row per
// (agent, day): Omenstrat ≈ 3 agents, Babydegen 1, Mech 5 — over several years the
// busiest (Mech on Gnosis) can approach ~8k rows, so cap high with headroom. Hitting
// the cap is logged (a full final page means the most-recent days were truncated).
const PAGE_SIZE = 1000;
const MAX_PAGES = 16;

/**
 * Build two gap-filled daily series (DAA + transactions) from the per-agent daily
 * rows. The subgraph only emits a row per agent on days it was active, so a
 * missing day is genuinely zero — we fill those explicitly. Leading zero-days
 * (before first activity) are trimmed so both series start at inception.
 *
 * (DAA gap-fill / leading-trim logic adapted from Presh's transformDaaSeries.)
 */
const transformExplorerSeries = (
  rows: DailyOmenstratRow[],
  timestampGt: number,
  timestampLt: number
): RegistrySeries => {
  const daaByDay = new Map<string, number>();
  const txByDay = new Map<string, number>();

  rows.forEach((r) => {
    const date = new Date(Number(r.dayTimestamp) * 1000).toISOString().slice(0, 10);
    daaByDay.set(date, (daaByDay.get(date) || 0) + Number(r.activeMultisigCount || 0));
    txByDay.set(date, (txByDay.get(date) || 0) + Number(r.txCount || 0));
  });

  // Query bounds are exclusive, so covered days run from gt + 1 day up to (not incl.) lt.
  const daa: DaaSeriesPoint[] = [];
  const transactions: DaaSeriesPoint[] = [];
  for (let ts = timestampGt + ONE_DAY_SECONDS; ts < timestampLt; ts += ONE_DAY_SECONDS) {
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    daa.push({ date, count: daaByDay.get(date) || 0 });
    transactions.push({ date, count: txByDay.get(date) || 0 });
  }

  const firstActive = daa.findIndex((point) => point.count > 0);
  if (firstActive > 0) {
    return { daa: daa.slice(firstActive), transactions: transactions.slice(firstActive) };
  }
  return { daa, transactions };
};

// Page a registry subgraph's daily per-agent rows (the subgraph caps `first` at 1000,
// so we skip-page until a short page). Chain-agnostic — `explorerOmenstratSeriesQuery`
// is parameterised by `agentIds`, so the same query serves every registry-backed fleet
// across chains. Returns the last page's `_meta` for lag/error detection.
const pageRegistryRows = async (
  chain: RegistryChain,
  agentIds: number[],
  timestampGt: number,
  timestampLt: number
): Promise<{ rows: DailyOmenstratRow[]; meta: DailyOmenstratResponse['_meta'] }> => {
  const rows: DailyOmenstratRow[] = [];
  let meta: DailyOmenstratResponse['_meta'];

  for (let page = 0; page < MAX_PAGES; page += 1) {
    let data: DailyOmenstratResponse | null = null;
    let lastError: unknown;
    for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt += 1) {
      try {
        data = await requestRegistry<DailyOmenstratResponse>(
          chain,
          { subgraph: explorerOmenstratSeriesQuery, squid: explorerRegistrySeriesSquidQuery },
          {
            agentIds,
            timestamp_gt: timestampGt,
            timestamp_lt: timestampLt,
            skip: page * PAGE_SIZE,
          }
        );
        break;
      } catch (err) {
        lastError = err;
        if (attempt < REQUEST_ATTEMPTS) await sleep(400 * attempt);
      }
    }
    if (!data) throw lastError;

    meta = data._meta;
    const pageRows = data.dailyAgentPerformances || [];
    rows.push(...pageRows);
    if (pageRows.length < PAGE_SIZE) break;
    // Last allowed page still came back full → there's more data we won't fetch. The
    // query is asc-ordered, so the dropped rows are the MOST RECENT days. Surface it
    // rather than silently undercounting (the snapshot would look fresh but be short).
    if (page === MAX_PAGES - 1) {
      console.error(
        `pageRegistryRows: hit MAX_PAGES=${MAX_PAGES} for agentIds [${agentIds.join(
          ','
        )}] (${rows.length} rows) — recent days may be truncated; raise MAX_PAGES.`
      );
    }
  }

  return { rows, meta };
};

// Registry-derived DAA + transactions for one trader fleet (Omenstrat on Gnosis,
// Polystrat on Polygon).
const fetchRegistrySeries = async (
  chain: 'gnosis' | 'polygon',
  agentIds: number[],
  timestampGt: number,
  timestampLt: number
): Promise<MetricWithStatus<RegistrySeries | null>> => {
  const source = `registry:${chain}:explorer`;
  try {
    const { rows, meta } = await pageRegistryRows(chain, agentIds, timestampGt, timestampLt);

    const chainBlock = await getChainBlockNumber(chain);
    const indexingErrors = meta?.hasIndexingErrors ? [source] : [];
    const laggingSubgraphs = checkSubgraphLag(chainBlock, meta?.block?.number, chain)
      ? [source]
      : [];

    return {
      value: transformExplorerSeries(rows, timestampGt, timestampLt),
      status: createStaleStatus({ indexingErrors, fetchErrors: [], laggingSubgraphs }),
    };
  } catch (error) {
    console.error(`Error fetching from ${source}:`, error);
    // Return null/stale; saveSnapshot's mergeWithFallback keeps the last good
    // series in the blob, so a flaky-subgraph run never blanks the page.
    return { value: null, status: getFetchErrorAndCreateStaleStatus(source) };
  }
};

// ── Prediction Accuracy (predict-agents subgraph) ────────────────────────────
const INVALID_ANSWER_HEX = '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
const ACCURACY_SOURCE = 'predict:gnosis:explorer-accuracy';
const ACCURACY_BET_PAGE_SIZE = 1000;
// Daily cron pages a shallow recent window (self-heals the last ~2 weeks); a one-time
// backfill passes a much larger count to reach deep history. Hard backstop on top.
const ACCURACY_DEFAULT_PAGES = 12;
const ACCURACY_MAX_PAGES = 800;
const ACCURACY_CURSOR_START = 4102444800; // year 2100 — newer than any bet
// Below this many resolved bets, a day's win-rate is statistical noise → omit it.
const MIN_BETS_PER_DAY = 10;

type ClosedBet = {
  timestamp: string;
  outcomeIndex: string;
  fixedProductMarketMaker: { currentAnswer: string } | null;
};

/**
 * Daily Prediction Accuracy — for each UTC day, the win-rate (%) of resolved bets
 * (same population as the Predict page's success-rate tile, just bucketed by day).
 * Pages from newest backward up to `maxPages` — shallow for the daily cron, deep for
 * a one-time backfill. Sparse: only days with ≥ MIN_BETS_PER_DAY resolved bets are
 * returned, so thin days render as no-data rather than a noisy 0%/100%.
 */
const fetchOmenstratDailyAccuracy = async (maxPages: number): Promise<DaaSeriesPoint[]> => {
  const bets: ClosedBet[] = [];
  const pages = Math.min(maxPages, ACCURACY_MAX_PAGES);
  let cursor = ACCURACY_CURSOR_START;
  for (let page = 0; page < pages; page += 1) {
    let pageRows: ClosedBet[];
    try {
      const data = (await requestWithRetry(() =>
        predictAgentsGraphClient.request(
          getExplorerBetsQuery({ first: ACCURACY_BET_PAGE_SIZE, timestamp_lt: cursor })
        )
      )) as { bets: ClosedBet[] };
      pageRows = data?.bets ?? [];
    } catch (error) {
      console.error(
        `${ACCURACY_SOURCE}: page ${page} failed after retries; keeping ${bets.length} bets`,
        error
      );
      break;
    }
    if (pageRows.length === 0) break;
    bets.push(...pageRows);
    // Next page: bets strictly older than this page's last (oldest) bet. `timestamp_lt`
    // can drop bets sharing that exact second at the boundary — negligible for a daily
    // win-rate (it's a sample) and avoids a tie-induced re-fetch loop.
    cursor = Number(pageRows[pageRows.length - 1].timestamp);
    if (pageRows.length < ACCURACY_BET_PAGE_SIZE) break;
  }

  const byDay = new Map<string, { correct: number; total: number }>();
  bets.forEach((bet) => {
    const answer = bet?.fixedProductMarketMaker?.currentAnswer;
    if (!answer || answer === INVALID_ANSWER_HEX) return;
    const date = new Date(Number(bet.timestamp) * 1000).toISOString().slice(0, 10);
    const entry = byDay.get(date) ?? { correct: 0, total: 0 };
    entry.total += 1;
    if (Number(answer) === Number(bet.outcomeIndex)) entry.correct += 1;
    byDay.set(date, entry);
  });

  return Array.from(byDay.entries())
    .filter(([, e]) => e.total >= MIN_BETS_PER_DAY)
    .map(([date, e]) => ({ date, count: Math.round((e.correct / e.total) * 100) }))
    .sort((a, b) => a.date.localeCompare(b.date));
};

// ── Return on Investment (predict-agents subgraph) ───────────────────────────
const ROI_SOURCE = 'predict:gnosis:explorer-roi';
const ROI_DEFAULT_WINDOW_DAYS = 30;
const ROI_PAGE_SIZE = 1000;
// dailyProfitStatistics is per-(agent, day) (~500 rows/day). We page the window in
// non-overlapping date-range chunks so each chunk's skip stays shallow — deep skip is
// O(skip) and The Graph rejects it (the same reason accuracy uses a cursor). 7 days ×
// ~500 rows ≈ 3.5k rows/chunk → max skip ~3k, comfortably under the gateway's cap.
const ROI_CHUNK_DAYS = 7;
const ROI_CHUNK_MAX_PAGES = 20;
// Cap caller-supplied roiDays (the endpoint is unauthenticated) so a backfill request
// can't drive unbounded chunk/subgraph load. 800d covers the full available history.
const ROI_MAX_WINDOW_DAYS = 800;
// Below this many bets across all agents, a day's ROI is statistical noise → omit.
const MIN_BETS_PER_DAY_ROI = 20;

type DailyProfitRow = {
  date: string; // UTC-midnight unix timestamp (string)
  totalBets: string;
  dailyProfit: string;
  dailyTradedSettled: string;
  dailyFeesSettled: string;
};

/**
 * Daily Return on Investment — for each UTC day, partial ROI (%) across all trader
 * agents: `profit / cost`, with `cost = dailyTradedSettled + dailyFeesSettled`, the
 * cost basis of the bets that settled that day (docs/predict-roi-accounting.md).
 * Can be negative. Fetches a `windowDays` range — shallow for the cron, deep for a backfill.
 */
const fetchOmenstratDailyRoi = async (windowDays: number): Promise<DaaSeriesPoint[]> => {
  const newest = getMidnightUtcTimestampDaysAgo(0);
  const oldest = getMidnightUtcTimestampDaysAgo(Math.min(windowDays, ROI_MAX_WINDOW_DAYS));

  // Page the window in non-overlapping date-range chunks, newest → oldest. Each chunk's
  // skip stays shallow (no deep-skip rejection), and ranges don't overlap so a date's
  // per-agent rows are counted exactly once. On a chunk failure we keep what we have —
  // i.e. the most-recent chunks, never just the oldest.
  const rows: DailyProfitRow[] = [];
  let chunkLte = newest;
  while (chunkLte >= oldest) {
    const chunkGte = Math.max(oldest, chunkLte - (ROI_CHUNK_DAYS - 1) * ONE_DAY_SECONDS);
    let chunkFailed = false;
    for (let page = 0; page < ROI_CHUNK_MAX_PAGES; page += 1) {
      let pageRows: DailyProfitRow[];
      try {
        const data = (await requestWithRetry(() =>
          predictAgentsGraphClient.request(
            getExplorerDailyProfitStatsQuery({
              date_gte: chunkGte,
              date_lte: chunkLte,
              first: ROI_PAGE_SIZE,
              skip: page * ROI_PAGE_SIZE,
            })
          )
        )) as { dailyProfitStatistics: DailyProfitRow[] };
        pageRows = data?.dailyProfitStatistics ?? [];
      } catch (error) {
        console.error(
          `${ROI_SOURCE}: chunk ≤${chunkLte} page ${page} failed; keeping ${rows.length} rows`,
          error
        );
        chunkFailed = true;
        break;
      }
      rows.push(...pageRows);
      if (pageRows.length < ROI_PAGE_SIZE) break;
    }
    if (chunkFailed) break;
    chunkLte = chunkGte - ONE_DAY_SECONDS; // next chunk ends the day before this one
  }

  const byDay = new Map<string, { profit: bigint; cost: bigint; bets: number }>();
  rows.forEach((r) => {
    const date = new Date(Number(r.date) * 1000).toISOString().slice(0, 10);
    const entry = byDay.get(date) ?? { profit: 0n, cost: 0n, bets: 0 };
    entry.profit += BigInt(r.dailyProfit || '0');
    entry.cost += BigInt(r.dailyTradedSettled || '0') + BigInt(r.dailyFeesSettled || '0');
    entry.bets += Number(r.totalBets || 0);
    byDay.set(date, entry);
  });

  const series: DaaSeriesPoint[] = [];
  byDay.forEach((entry, date) => {
    if (entry.bets < MIN_BETS_PER_DAY_ROI || entry.cost <= 0n) return;
    series.push({ date, count: Math.round(Number((entry.profit * 10000n) / entry.cost) / 100) });
  });
  return series.sort((a, b) => a.date.localeCompare(b.date));
};

export type ExplorerFetchOptions = {
  /** Connect request history; daily cron refreshes its recent window. */
  connectPrevious?: ConnectExplorerSeries | null;
  /** Prior stored Omenstrat series to merge fresh windows into — preserves a deep backfill. */
  previous?: ExplorerSeries | null;
  /** Prior stored Polystrat series to merge the fresh accuracy window into. */
  polystratPrevious?: PolystratExplorerSeries | null;
  /** Accuracy bet pages to fetch (shallow cron default; large for a backfill). */
  accuracyPages?: number;
  /** ROI window in days (shallow cron default; large for a backfill). */
  roiDays?: number;
  /** Prior stored Mech series to merge the recomputed ATA window into. */
  mechPrevious?: MechExplorerSeries | null;
  /** Mech ATA window start (days ago); large for a one-time ATA backfill slice. */
  ataFromDays?: number;
  /** Mech ATA window end (days ago); pair with ataFromDays to backfill a bounded slice. */
  ataToDays?: number;
};

/**
 * Merge a freshly-fetched (recent) window into the stored full series: fresh days
 * overwrite the stored value (self-heal), genuinely new days append, and older
 * stored days are kept untouched. An empty `fresh` (failed fetch) keeps `previous`.
 */
const mergeSeries = (
  previous: DaaSeriesPoint[] | undefined,
  fresh: DaaSeriesPoint[]
): DaaSeriesPoint[] => {
  const byDate = new Map<string, number>();
  (previous ?? []).forEach((p) => byDate.set(p.date, p.count));
  fresh.forEach((p) => byDate.set(p.date, p.count));
  return Array.from(byDate, ([date, count]) => ({ date, count })).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
};

/**
 * Fetch Omenstrat's daily series for the Explorer heatmap: DAA + transactions from the
 * Gnosis registry subgraph (full, cheap), and Prediction Accuracy + ROI from the
 * predict-agents subgraph (a recent window, merged into the prior stored series so a
 * one-time deep backfill is preserved). Driven by the `refresh-metrics/explorer` cron.
 */
export const fetchOmenstratExplorerSeries = async (
  options: ExplorerFetchOptions = {}
): Promise<MetricWithStatus<ExplorerSeries | null>> => {
  const {
    previous = null,
    accuracyPages = ACCURACY_DEFAULT_PAGES,
    roiDays = ROI_DEFAULT_WINDOW_DAYS,
  } = options;

  const timestampLt = getMidnightUtcTimestampDaysAgo(0);
  const timestampGt = getMidnightUtcTimestampDaysAgo(SERIES_WINDOW_DAYS);

  // Fetch in parallel; isolate each predict-agents query's failure so a flaky run
  // never blanks DAA/Transactions (a failed accuracy/roi window keeps prior history).
  const [registry, accuracy, roi] = await Promise.all([
    fetchRegistrySeries('gnosis', OMENSTRAT_AGENT_IDS, timestampGt, timestampLt),
    fetchOmenstratDailyAccuracy(accuracyPages).catch((error) => {
      console.error(`Error fetching ${ACCURACY_SOURCE}:`, error);
      return null;
    }),
    fetchOmenstratDailyRoi(roiDays).catch((error) => {
      console.error(`Error fetching ${ROI_SOURCE}:`, error);
      return null;
    }),
  ]);

  if (!registry.value) {
    return { value: null, status: registry.status };
  }

  return {
    value: {
      ...registry.value,
      // Window-merge into prior history: fresh days overwrite stored ones. A fully-failed
      // fetch ([]) leaves `previous` intact, but a partially-failed one can overwrite the
      // oldest reached day with a partial sample (healed on the next full-window run).
      accuracy: mergeSeries(previous?.accuracy, accuracy ?? []),
      roi: mergeSeries(previous?.roi, roi ?? []),
    },
    // Registry drives staleness; accuracy/roi are best-effort.
    status: registry.status,
  };
};

// ── Polystrat (Polygon registry + predict-polymarket squid) ──────────────────
const POLYSTRAT_ACCURACY_SOURCE = 'predict:polygon:explorer-accuracy';
// Lower than Omenstrat's MIN_BETS_PER_DAY: Polystrat places ~2-15 bets/day (vs hundreds
// on Omen), so 10 would blank most days. 3 still drops the only-extremes days (1-2 bets
// can only show 0/50/100%).
const POLYSTRAT_MIN_BETS_PER_DAY = 3;

/** Polystrat daily series — registry DAA/transactions + squid-derived accuracy. */
export type PolystratExplorerSeries = RegistrySeries & {
  /** Prediction Accuracy — daily win-rate (%) of resolved bets; days below POLYSTRAT_MIN_BETS_PER_DAY omitted. */
  accuracy: DaaSeriesPoint[];
};

/**
 * Daily Prediction Accuracy for Polystrat — same shape and cursor paging as
 * fetchOmenstratDailyAccuracy, but sourced from the predict-polymarket squid. The
 * squid has no server-side resolution filter, so unresolved bets come back and are
 * skipped in code — they get counted on a later run, once their market resolves and
 * the recent window is re-fetched. Also returns the squid's indexed height (null if
 * no page succeeded) so the caller can lag-check it — a stalled squid returns a
 * successful-looking response with frozen data, so height is the only freshness signal.
 */
const fetchPolystratDailyAccuracy = async (
  maxPages: number
): Promise<{ series: DaaSeriesPoint[]; squidHeight: number | null }> => {
  const bets: PolymarketBetRow[] = [];
  let squidHeight: number | null = null;
  const pages = Math.min(maxPages, ACCURACY_MAX_PAGES);
  let cursor = ACCURACY_CURSOR_START;
  for (let page = 0; page < pages; page += 1) {
    let pageRows: PolymarketBetRow[];
    try {
      const data = (await requestWithRetry(() =>
        polymarketAgentsGraphClient.request(
          getPolymarketBetsByTimeRangeQuery({
            first: ACCURACY_BET_PAGE_SIZE,
            blockTimestamp_gte: 0,
            blockTimestamp_lt: cursor,
          })
        )
      )) as PolymarketBetsResponse;
      pageRows = data?.bets ?? [];
      squidHeight = squidHeight ?? data?.squidStatus?.height ?? null;
    } catch (error) {
      console.error(
        `${POLYSTRAT_ACCURACY_SOURCE}: page ${page} failed after retries; keeping ${bets.length} bets`,
        error
      );
      break;
    }
    if (pageRows.length === 0) break;
    bets.push(...pageRows);
    // Next page: bets strictly older than this page's last (oldest) bet — same
    // page-boundary tradeoff as the Omenstrat accuracy cursor above.
    cursor = Number(pageRows[pageRows.length - 1].blockTimestamp);
    if (pageRows.length < ACCURACY_BET_PAGE_SIZE) break;
  }

  const byDay = new Map<string, { correct: number; total: number }>();
  bets.forEach((bet) => {
    const winningIndex = bet.question?.resolution?.winningIndex;
    if (winningIndex == null || winningIndex < 0) return;
    const date = new Date(Number(bet.blockTimestamp) * 1000).toISOString().slice(0, 10);
    const entry = byDay.get(date) ?? { correct: 0, total: 0 };
    entry.total += 1;
    if (Number(bet.outcomeIndex) === Number(winningIndex)) entry.correct += 1;
    byDay.set(date, entry);
  });

  const series = Array.from(byDay.entries())
    .filter(([, e]) => e.total >= POLYSTRAT_MIN_BETS_PER_DAY)
    .map(([date, e]) => ({ date, count: Math.round((e.correct / e.total) * 100) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { series, squidHeight };
};

/**
 * Fetch Polystrat's daily series for the Explorer heatmap: DAA + transactions from
 * the Polygon registry subgraph (full, cheap), and Prediction Accuracy from the
 * predict-polymarket squid (a recent window, merged into the prior stored series).
 */
export const fetchPolystratExplorerSeries = async (
  options: ExplorerFetchOptions = {}
): Promise<MetricWithStatus<PolystratExplorerSeries | null>> => {
  const { polystratPrevious = null, accuracyPages = ACCURACY_DEFAULT_PAGES } = options;

  const timestampLt = getMidnightUtcTimestampDaysAgo(0);
  const timestampGt = getMidnightUtcTimestampDaysAgo(SERIES_WINDOW_DAYS);

  // fetchPolystratDailyAccuracy swallows per-page errors internally (a total failure
  // surfaces as squidHeight null), so no .catch is needed here.
  const [registry, accuracy, chainBlock] = await Promise.all([
    fetchRegistrySeries('polygon', POLYSTRAT_AGENT_IDS, timestampGt, timestampLt),
    fetchPolystratDailyAccuracy(accuracyPages),
    getChainBlockNumber('polygon'),
  ]);

  if (!registry.value) {
    return { value: null, status: registry.status };
  }

  // The squid doesn't error when unhealthy — it stops advancing — so a missing or
  // lagging height marks the accuracy source stale (indicator only; registry data
  // stays live, so nothing is frozen).
  const accuracyLagging =
    accuracy.squidHeight == null || checkSubgraphLag(chainBlock, accuracy.squidHeight, 'polygon');
  const status = accuracyLagging
    ? createStaleStatus({
        indexingErrors: registry.status.indexingErrors,
        fetchErrors: registry.status.fetchErrors,
        laggingSubgraphs: [...(registry.status.laggingSubgraphs ?? []), POLYSTRAT_ACCURACY_SOURCE],
      })
    : registry.status;

  return {
    value: {
      ...registry.value,
      // Window-merge into prior history: fresh days overwrite stored ones. A fully-failed
      // fetch ([]) leaves `previous` intact, but a partially-failed one can overwrite the
      // oldest reached day with a partial sample (healed on the next full-window run).
      accuracy: mergeSeries(polystratPrevious?.accuracy, accuracy.series),
    },
    status,
  };
};

// ── Babydegen economy (registry DAA + transactions, population-metrics AUM) ──────
// Babydegen has two distinct agents, kept as SEPARATE series (each gets its own
// heatmap + colour in the UI): Optimus on Optimism (ongoing) and Modius on Mode
// (wound down 2025-09-18). Each is stored as its own MetricWithStatus snapshot entry
// so they self-heal independently — a flaky Mode run never blanks Optimus, and vice
// versa (mergeWithFallback only falls back per-leaf).
const BABYDEGEN_AGENT_IDS = [40]; // valory/optimus liquidity trader (Optimus + Modius)
// Basius (Base) registers under agentId 115, unlike Optimus/Modius (agentId 40).
const BASIUS_AGENT_IDS = [115];
type BabydegenChain = 'optimism' | 'mode' | 'base';
// Basius lives on Base under agentId 115; Optimus (optimism) + Modius (mode) share 40.
const babydegenAgentIdsForChain = (chain: BabydegenChain): number[] =>
  chain === 'base' ? BASIUS_AGENT_IDS : BABYDEGEN_AGENT_IDS;
// Modius (Mode) was phased out on 2025-09-18, but its agents wound down gradually over the
// following weeks. Show the series through end-of-2025 so that real wind-down tail is
// visible after the phase-out marker — while still excluding a 2026 synthetic flat-20
// data artifact on agentId 40. (The phase-out MARKER itself stays on 2025-09-18 in the UI.)
const MODIUS_SERIES_END_TIMESTAMP = Math.floor(new Date('2025-12-31T00:00:00Z').getTime() / 1000);
// Babydegen launched in 2024; one page comfortably covers the full daily history
// (and self-trims via the leading-zero trim / chain cutoff). Backstop only.
const BABYDEGEN_AUM_MAX_DAYS = 1000;

/** One babydegen agent's daily series (no prediction-specific tiles). */
export type BabydegenAgentSeries = RegistrySeries & {
  /** Assets Under Management — daily totalFundedAUM (USD) for this agent's chain. */
  aum: DaaSeriesPoint[];
};

type BabydegenPopulationRow = { timestamp: string | number; totalFundedAUM: string | number };
type BabydegenPopulationResponse = WithMeta<{ dailyPopulationMetrics: BabydegenPopulationRow[] }>;

// Daily AUM (USD) for a single babydegen chain. Best-effort — on failure returns an
// empty series (the AUM tile renders no-data) rather than failing the agent's series.
const fetchBabydegenChainAum = async (chain: BabydegenChain): Promise<DaaSeriesPoint[]> => {
  try {
    const data = (await BABYDEGEN_GRAPH_CLIENTS[chain].request(
      dailyBabydegenPopulationMetricsQuery(
        chain === 'mode'
          ? // Mode wound down — cap at the end-of-2025 series end (see MODIUS_SERIES_END_TIMESTAMP).
            { first: BABYDEGEN_AUM_MAX_DAYS, timestampLte: MODIUS_SERIES_END_TIMESTAMP }
          : { first: BABYDEGEN_AUM_MAX_DAYS }
      )
    )) as BabydegenPopulationResponse;

    const byDay = new Map<string, number>();
    (data?.dailyPopulationMetrics ?? []).forEach((row) => {
      const ts = Number(row.timestamp);
      const aum = Number(row.totalFundedAUM);
      if (!Number.isFinite(ts) || !Number.isFinite(aum)) return;
      const date = new Date(ts * 1000).toISOString().slice(0, 10);
      byDay.set(date, (byDay.get(date) || 0) + aum);
    });

    return Array.from(byDay, ([date, count]) => ({ date, count: Math.round(count) })).sort((a, b) =>
      a.date.localeCompare(b.date)
    );
  } catch (error) {
    console.error(`Error fetching babydegen AUM (${chain}):`, error);
    return [];
  }
};

/**
 * Fetch one babydegen agent's daily series for the Explorer heatmap: DAA + transactions
 * from the chain's registry subgraph, and AUM from its population-metrics subgraph.
 * Registry drives staleness; AUM is best-effort. Returns null/stale on a registry
 * failure so mergeWithFallback keeps this agent's last good series.
 */
export const fetchBabydegenAgentSeries = async (
  chain: BabydegenChain
): Promise<MetricWithStatus<BabydegenAgentSeries | null>> => {
  // Modius (Mode) ends at MODIUS_SERIES_END_TIMESTAMP (end of 2025) — its wind-down tail
  // shows after the 2025-09-18 phase-out marker, while the 2026 synthetic flat-20 artifact
  // is excluded. Optimus (Optimism) runs to today.
  // (+1 day because the query/transform bounds are exclusive, so the end date is included.)
  const todayMidnight = getMidnightUtcTimestampDaysAgo(0);
  const timestampLt =
    chain === 'mode'
      ? Math.min(todayMidnight, MODIUS_SERIES_END_TIMESTAMP + ONE_DAY_SECONDS)
      : todayMidnight;
  const timestampGt = getMidnightUtcTimestampDaysAgo(SERIES_WINDOW_DAYS);
  const source = `registry:babydegen:${chain}`;

  try {
    const [{ rows, meta }, aum] = await Promise.all([
      pageRegistryRows(chain, babydegenAgentIdsForChain(chain), timestampGt, timestampLt),
      fetchBabydegenChainAum(chain),
    ]);

    const chainBlock = await getChainBlockNumber(chain);
    const indexingErrors = meta?.hasIndexingErrors ? [source] : [];
    const laggingSubgraphs = checkSubgraphLag(chainBlock, meta?.block?.number, chain)
      ? [source]
      : [];

    return {
      value: { ...transformExplorerSeries(rows, timestampGt, timestampLt), aum },
      status: createStaleStatus({ indexingErrors, fetchErrors: [], laggingSubgraphs }),
    };
  } catch (error) {
    console.error(`Error fetching from ${source}:`, error);
    return { value: null, status: getFetchErrorAndCreateStaleStatus(source) };
  }
};

// ── Mech economy (DAA from registry; Agent-to-Agent transactions from marketplace) ──
// The core mech agents (agentIds 9/26/29/36/37/77) run across Gnosis + Base + Polygon.
// DAA is summed per day across those registry subgraphs. The headline metric is ATA
// (agent-to-agent transactions) — the meaningful mech volume (~13M, 99% Gnosis) — which
// the marketplace subgraph exposes only as a cumulative counter with no daily aggregate,
// and prunes block-state so historical block-height (time-travel) queries fail. So we
// count the raw `ataTransaction` events per UTC day directly, paging by blockTimestamp.
const MECH_AGENT_IDS = [9, 26, 29, 36, 37, 77];
// Used for both DAA (registry) and ATA (marketplace) counting.
// TODO: switch to `Object.keys(MARKETPLACE_GRAPH_CLIENTS)` (matching the homepage ATA
// tile's fetchAtaTransactions) once mechs actually run on the other marketplace chains
// (optimism/ethereum/arbitrum). Today they don't — those chains have no mech ATA — so we
// scope to the three live chains; the Explorer total still equals the homepage tile.
const MECH_CHAINS = ['gnosis', 'base', 'polygon'] as const;

const ATA_PAGE_SIZE = 1000; // the subgraph caps `first` at 1000
// Page budget per run (~285s at ~0.13s/page) so a deep backfill bails politely before the
// 300s function limit. The daily cron only recomputes a couple of days (far under this).
const ATA_MAX_PAGES_PER_RUN = 2000;
// Cron recompute window: re-count only the last couple of days (the only days still
// changing — finished days are immutable, counted once, then preserved by mergeSeries).
const ATA_CRON_FROM_DAYS = 2;

type EventRow = { id: string; blockTimestamp: string; count?: string };

/**
 * Count events per UTC day (one per ATA event, batch size for marketplace requests), paging by a
 * blockTimestamp cursor (deep `skip` is rejected by The Graph). Events sharing the cursor
 * second across a page boundary are de-duplicated by id. Decrements the shared page budget
 * so a backfill stops before the function time limit. Returns counts by YYYY-MM-DD.
 */
const fetchChainEventCounts = async (
  readPage: (cursor: number) => Promise<EventRow[]>,
  startTs: number,
  budget: { left: number },
  requireComplete = false
): Promise<Map<string, number>> => {
  const byDay = new Map<string, number>();
  let cursor = startTs;
  let seenAtCursor = new Set<string>();

  while (budget.left > 0) {
    budget.left -= 1;
    const rows = await requestWithRetry(() => readPage(cursor));
    if (rows.length === 0) return byDay;

    let counted = 0;
    for (const row of rows) {
      const ts = Number(row.blockTimestamp);
      if (ts === cursor && seenAtCursor.has(row.id)) continue; // already counted last page
      const date = new Date(ts * 1000).toISOString().slice(0, 10);
      byDay.set(date, (byDay.get(date) || 0) + Number(row.count ?? 1));
      counted += 1;
    }

    if (rows.length < ATA_PAGE_SIZE) return byDay; // last page
    const lastTs = Number(rows[rows.length - 1].blockTimestamp);
    // >1000 events share one second AND fill the page → cursor can't advance. Bail rather
    // than loop (a single second with 1000+ ATA never happens in practice).
    if (lastTs === cursor && counted === 0) {
      if (requireComplete) throw new Error(`Explorer event cursor stuck at ${cursor}`);
      console.error(`mech ATA cursor stuck at ${cursor}`);
      break;
    }
    // Carry the ids at the new cursor second so the next page (gte cursor) doesn't re-count them.
    const idsAtLast = rows.filter((r) => Number(r.blockTimestamp) === lastTs).map((r) => r.id);
    seenAtCursor =
      lastTs === cursor ? new Set([...seenAtCursor, ...idsAtLast]) : new Set(idsAtLast);
    cursor = lastTs;
  }

  if (requireComplete) throw new Error('Explorer event page budget exhausted');
  return byDay;
};

/**
 * Daily ATA series summed across the marketplace chains for the window [fromDays, toDays)
 * (day offsets from today; toDays ≤ 0 means up to now, including today's partial day).
 * Chains run sequentially (gentle on the shared proxy; Gnosis is ~99% of volume). The
 * recomputed window is merged into `previous`, so finished days from a prior run/backfill
 * are preserved and only the recomputed days are overwritten.
 */
const fetchMechAtaSeries = async (
  fromDays: number,
  toDays: number,
  previous: DaaSeriesPoint[] | undefined
): Promise<DaaSeriesPoint[]> => {
  const startTs = getMidnightUtcTimestampDaysAgo(fromDays);
  const endTs =
    toDays <= 0 ? Math.floor(Date.now() / 1000) : getMidnightUtcTimestampDaysAgo(toDays);
  const budget = { left: ATA_MAX_PAGES_PER_RUN };

  const byDay = new Map<string, number>();
  for (const chain of MECH_CHAINS) {
    try {
      const counts = await fetchChainEventCounts(
        async (cursor) => {
          const data = await requestMarketplace<{ ataTransactions: EventRow[] }>(
            chain,
            { subgraph: mechAtaTransactionsQuery, squid: mechAtaTransactionsSquidQuery },
            { gte: String(cursor), lt: String(endTs) }
          );
          return data.ataTransactions;
        },
        startTs,
        budget
      );
      counts.forEach((count, date) => byDay.set(date, (byDay.get(date) || 0) + count));
    } catch (error) {
      console.error(`Error fetching mech ATA (${chain}):`, error);
    }
  }

  const fresh = Array.from(byDay, ([date, count]) => ({ date, count })).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  return mergeSeries(previous, fresh);
};

/** Mech daily series: DAA (registry) + ATA (marketplace agent-to-agent transactions). */
export type MechExplorerSeries = {
  daa: DaaSeriesPoint[];
  ata: DaaSeriesPoint[];
};

export type MechFetchOptions = {
  /** Prior stored Mech series to merge the recomputed ATA window into (preserves backfill). */
  previous?: MechExplorerSeries | null;
  /** ATA window start (days ago). Default = cron window; large for a one-time backfill. */
  ataFromDays?: number;
  /** ATA window end (days ago). Default 0 = today. Use with ataFromDays to backfill a slice. */
  ataToDays?: number;
};

/**
 * Fetch the Mech economy series: DAA from the registry subgraphs (Gnosis + Base + Polygon,
 * summed per day) and ATA from the marketplace subgraphs (event-counted per day, recent
 * window merged into prior history). DAA is a combined value, so if ANY registry chain
 * fails we return null — `mergeWithFallback` then keeps the last good snapshot rather than
 * publishing a short total. ATA is best-effort: a failed fetch keeps the prior ATA series.
 */
export const fetchMechExplorerSeries = async (
  options: MechFetchOptions = {}
): Promise<MetricWithStatus<MechExplorerSeries | null>> => {
  const { previous = null, ataFromDays = ATA_CRON_FROM_DAYS, ataToDays = 0 } = options;
  const timestampLt = getMidnightUtcTimestampDaysAgo(0);
  const timestampGt = getMidnightUtcTimestampDaysAgo(SERIES_WINDOW_DAYS);

  const indexingErrors: string[] = [];
  const fetchErrors: string[] = [];
  const laggingSubgraphs: string[] = [];
  const allRows: DailyOmenstratRow[] = [];

  await Promise.all(
    MECH_CHAINS.map(async (chain) => {
      try {
        const { rows, meta } = await pageRegistryRows(
          chain,
          MECH_AGENT_IDS,
          timestampGt,
          timestampLt
        );
        allRows.push(...rows);

        const chainBlock = await getChainBlockNumber(chain);
        if (meta?.hasIndexingErrors) indexingErrors.push(`registry:${chain}`);
        if (checkSubgraphLag(chainBlock, meta?.block?.number, chain)) {
          laggingSubgraphs.push(`registry:${chain}`);
        }
      } catch (error) {
        console.error(`Error fetching mech registry (${chain}):`, error);
        fetchErrors.push(`registry:${chain}`);
      }
    })
  );

  // DAA is a combined cross-chain value — any chain failing would publish a short total,
  // so return null and let mergeWithFallback keep the last good combined series.
  if (fetchErrors.length > 0) {
    return {
      value: null,
      status: createStaleStatus({ indexingErrors, fetchErrors, laggingSubgraphs }),
    };
  }

  // ATA — best-effort; a failed fetch keeps the prior series so DAA still publishes.
  const ata = await fetchMechAtaSeries(ataFromDays, ataToDays, previous?.ata).catch((error) => {
    console.error('Error fetching mech ATA:', error);
    return previous?.ata ?? [];
  });

  // transformExplorerSeries sums registry rows by date; we keep only DAA for Mech.
  const { daa } = transformExplorerSeries(allRows, timestampGt, timestampLt);
  return {
    value: { daa, ata },
    status: createStaleStatus({ indexingErrors, fetchErrors, laggingSubgraphs }),
  };
};

// ── Connect economy (registry DAA/executions; marketplace request events) ──────
export type ConnectExplorerSeries = {
  daa: DaaSeriesPoint[];
  marketplaceRequests: DaaSeriesPoint[];
  onchainExecutions: DaaSeriesPoint[];
  /** Chains whose requests `marketplaceRequests` includes. Absent on series stored before it. */
  requestChains?: string[];
};
// Series stored before `requestChains` existed counted the requests on these chains.
const LEGACY_CONNECT_REQUEST_CHAINS = ['gnosis', 'polygon', 'robinhood'];
type ConnectService = { id: string; latestMultisig: string | null; historicalMultisigs: string[] };

/** Both event streams increment the economy page's RequestsPerAgent counter. */
const fetchConnectRequestCounts = async (
  chain: ConnectMarketplaceChain,
  startTs: number,
  endTs: number,
  budget: { left: number },
  onMeta: (meta: WithMeta<object>['_meta']) => void
): Promise<Map<string, number>> => {
  // Resolve requesting Safes from the same marketplace's agent classification.
  const requesters = new Set<string>();
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = { agentId: CONNECT_AGENT_ID, id_gt: cursor, includeMultisigs: true };
    const data = await requestWithRetry(() =>
      requestMarketplace<{ services: ConnectService[] }>(chain, {
        subgraph: getAgentServicesPageQuery(query),
        squid: getAgentServicesPageSquidQuery(query),
      })
    );
    onMeta(data._meta);
    data.services.forEach((service) => {
      [...service.historicalMultisigs, service.latestMultisig].forEach((address) => {
        if (address) requesters.add(address.toLowerCase());
      });
    });
    if (data.services.length < PAGE_SIZE) break;
    if (page === MAX_PAGES - 1) throw new Error('Connect service page limit reached');
    cursor = data.services[data.services.length - 1].id;
  }

  const byDay = new Map<string, number>();
  if (!requesters.size) return byDay;
  for (const offchain of [false, true]) {
    const counts = await fetchChainEventCounts(
      async (timestamp) => {
        const query = {
          requesters: [...requesters],
          timestamp_gte: timestamp,
          timestamp_lt: endTs,
          offchain,
        };
        const data = await requestMarketplace<{ events: EventRow[] }>(chain, {
          subgraph: getExplorerMarketplaceRequestEventsQuery(query),
          squid: getExplorerMarketplaceRequestEventsSquidQuery(query),
        });
        onMeta(data._meta);
        return data.events;
      },
      startTs,
      budget,
      true
    );
    counts.forEach((count, date) => byDay.set(date, (byDay.get(date) ?? 0) + count));
  }
  return byDay;
};

/**
 * Reuse the Explorer registry pager/transform and Mech's event counting + history merge.
 * Registry metrics cover complete UTC days. Requests include today's partial day, as
 * Mech ATA does; first refresh backfills, later refreshes recount a recent window.
 * A stored series that misses a Marketplace chain is recounted from the start, so that
 * chain's older requests are included; a full recount gives the same series however
 * often it runs.
 */
export const fetchConnectExplorerSeries = async (
  previous?: ConnectExplorerSeries | null
): Promise<MetricWithStatus<ConnectExplorerSeries | null>> => {
  const timestampGt = getMidnightUtcTimestampDaysAgo(SERIES_WINDOW_DAYS);
  const timestampLt = getMidnightUtcTimestampDaysAgo(0);
  const requestEnd = Math.floor(Date.now() / 1000);
  const countedChains = previous?.requestChains ?? LEGACY_CONNECT_REQUEST_CHAINS;
  const missesAChain = CONNECT_MARKETPLACE_CHAINS.some((chain) => !countedChains.includes(chain));
  const lastRequestDate = missesAChain ? undefined : previous?.marketplaceRequests.at(-1)?.date;
  const requestStart = lastRequestDate
    ? Math.min(
        getMidnightUtcTimestampDaysAgo(ATA_CRON_FROM_DAYS),
        Date.parse(`${lastRequestDate}T00:00:00Z`) / 1000
      )
    : timestampGt + ONE_DAY_SECONDS;
  const indexingErrors: string[] = [];
  const fetchErrors: string[] = [];
  const laggingSubgraphs: string[] = [];
  const allRows: DailyOmenstratRow[] = [];
  const requestsByDay = new Map<string, number>();
  const budget = { left: ATA_MAX_PAGES_PER_RUN };

  await Promise.all(
    CONNECT_CHAINS.map(async (chain) => {
      try {
        const [{ rows, meta }, chainBlock] = await Promise.all([
          pageRegistryRows(chain, [CONNECT_AGENT_ID], timestampGt, timestampLt),
          getChainBlockNumber(chain),
        ]);
        allRows.push(...rows);
        const recordMeta = (source: string, sourceMeta: WithMeta<object>['_meta']) => {
          if (sourceMeta?.hasIndexingErrors && !indexingErrors.includes(source))
            indexingErrors.push(source);
          if (
            checkSubgraphLag(chainBlock, sourceMeta?.block?.number, chain) &&
            !laggingSubgraphs.includes(source)
          ) {
            laggingSubgraphs.push(source);
          }
        };
        recordMeta(`registry:${chain}:connect`, meta);
        const marketplaceChain = CONNECT_MARKETPLACE_CHAINS.find((c) => c === chain);
        if (!marketplaceChain) return;
        const counts = await fetchConnectRequestCounts(
          marketplaceChain,
          requestStart,
          requestEnd,
          budget,
          (requestMeta) => recordMeta(`marketplace:${chain}:connect`, requestMeta)
        );
        counts.forEach((count, date) =>
          requestsByDay.set(date, (requestsByDay.get(date) ?? 0) + count)
        );
      } catch (error) {
        console.error(`Error fetching Connect explorer (${chain}):`, error);
        fetchErrors.push(`connect:${chain}:explorer`);
      }
    })
  );

  const status = createStaleStatus({ indexingErrors, fetchErrors, laggingSubgraphs });
  // A combined total must include every chain. Snapshot fallback holds the last good value.
  if (fetchErrors.length) return { value: null, status };
  const { daa, transactions } = transformExplorerSeries(allRows, timestampGt, timestampLt);
  const firstDate = [daa[0]?.date, ...requestsByDay.keys()].filter(Boolean).sort()[0];
  const firstTimestamp = firstDate ? Date.parse(`${firstDate}T00:00:00Z`) / 1000 : timestampLt;
  const freshRequests: DaaSeriesPoint[] = [];
  for (let ts = Math.max(firstTimestamp, requestStart); ts < requestEnd; ts += ONE_DAY_SECONDS) {
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    freshRequests.push({ date, count: requestsByDay.get(date) ?? 0 });
  }
  return {
    value: {
      daa,
      onchainExecutions: transactions,
      marketplaceRequests: mergeSeries(previous?.marketplaceRequests, freshRequests),
      // A full recount read from a lagging Marketplace indexer misses days that later runs,
      // which recount only a recent window, never revisit: keep recounting until none lags.
      requestChains:
        missesAChain && laggingSubgraphs.some((source) => source.startsWith('marketplace:'))
          ? previous?.requestChains
          : [...CONNECT_MARKETPLACE_CHAINS],
    },
    status,
  };
};

/** Snapshot persisted to Vercel Blob under the `explorer` category. */
export type ExplorerMetricsData = {
  /** Connect daily DAA, marketplace requests and successful Safe executions. */
  connect: MetricWithStatus<ConnectExplorerSeries | null>;
  omenstrat: MetricWithStatus<ExplorerSeries | null>;
  /** Polystrat (Polygon, agentId 86) — registry DAA/transactions + squid accuracy. */
  polystrat: MetricWithStatus<PolystratExplorerSeries | null>;
  /** Optimus (Optimism) — its own series so it can self-heal independently of Modius. */
  babydegenOptimus: MetricWithStatus<BabydegenAgentSeries | null>;
  /** Modius (Mode, wound down) — separate series for independent fallback + colour. */
  babydegenModius: MetricWithStatus<BabydegenAgentSeries | null>;
  /** Basius (Base, agentId 115) — separate series for independent fallback + colour. */
  babydegenBasius: MetricWithStatus<BabydegenAgentSeries | null>;
  /** Mech — DAA (registry) + ATA (marketplace agent-to-agent transactions). */
  mech: MetricWithStatus<MechExplorerSeries | null>;
};

export type ExplorerMetricsSnapshot = {
  data: ExplorerMetricsData;
  timestamp: number;
};

/**
 * Build the Explorer snapshot. DAA/Transactions are full-refetched each run (cheap);
 * Accuracy/ROI fetch a recent window and merge into `options.previous` so a one-time
 * deep backfill is preserved. Pass large `accuracyPages`/`roiDays` for that backfill.
 */
export const fetchAllExplorerMetrics = async (
  options: ExplorerFetchOptions = {}
): Promise<ExplorerMetricsSnapshot | null> => {
  try {
    const [
      omenstrat,
      polystrat,
      babydegenOptimus,
      babydegenModius,
      babydegenBasius,
      connect,
      mech,
    ] = await Promise.all([
      fetchOmenstratExplorerSeries(options),
      fetchPolystratExplorerSeries(options),
      fetchBabydegenAgentSeries('optimism'),
      fetchBabydegenAgentSeries('mode'),
      fetchBabydegenAgentSeries('base'),
      fetchConnectExplorerSeries(options.connectPrevious),
      fetchMechExplorerSeries({
        previous: options.mechPrevious,
        ataFromDays: options.ataFromDays,
        ataToDays: options.ataToDays,
      }),
    ]);
    return {
      data: {
        omenstrat,
        polystrat,
        babydegenOptimus,
        babydegenModius,
        babydegenBasius,
        mech,
        connect,
      },
      timestamp: Date.now(),
    };
  } catch (error) {
    console.error('Error building explorer metrics snapshot:', error);
    return null;
  }
};
