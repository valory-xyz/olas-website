# CLAUDE.md

Base/Polygon cutover: marketplace, registry and staking now use SQD OpenReader. Polygon
uses `NEXT_PUBLIC_REGISTRY_POLYGON_SQUID_URL` and `NEXT_PUBLIC_STAKING_POLYGON_SQUID_URL`;
Base uses `NEXT_PUBLIC_REGISTRY_BASE_SQUID_URL` and `NEXT_PUBLIC_STAKING_BASE_SQUID_URL`.
These replace the earlier Graph envs for those sources. See `docs/base-polygon-squid-cutover.md`
at the repository root.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is the Olas Network marketing website — a **Next.js 15** (Pages Router) application that showcases autonomous AI agents, staking programs, and the Olas protocol. The site uses **Strapi** as a headless CMS for editorial content, queries multi-chain **GraphQL subgraphs** for on-chain metrics, and persists those metrics as JSON snapshots in **Vercel Blob storage** that are refreshed by Vercel **cron jobs**.

Stack at a glance: Next.js 15 + React 19, Node 22, TypeScript-first (`.ts`/`.tsx`) with `allowJs` for legacy `.js`/`.jsx`, Tailwind CSS + shadcn/ui (Radix primitives), `graphql-request`, `swr`, `@vercel/blob`, `viem`, `dayjs`.

## Development Commands

Use **yarn** for all commands (preferred in this repo):

```bash
yarn dev            # Start dev server at http://localhost:3000
yarn build          # Production build (postbuild runs next-sitemap)
yarn start          # Start production server
yarn lint           # ESLint
yarn lint:fix       # ESLint with auto-fix
yarn lint:lockfile  # Validate yarn.lock integrity (lockfile-lint)
```

## Architecture

### Directory Structure

- `pages/` — Next.js Pages Router routes
  - `pages/api/refresh-metrics/*.ts` — cron-driven endpoints that fetch from subgraphs and write Vercel Blob snapshots
  - `pages/api/og/[[...slug]].tsx` — dynamic Open Graph image generation (`@vercel/og`)
  - `pages/api/olas/[endpoint].ts` — thin proxy to `OLAS_API_URL` (api.olas.autonolas.tech)
  - `pages/data/index.tsx` — "Data Verification" page; documents the provenance/methodology behind published metrics (e.g. `DailyActiveAgentsInfo`, `BabydegenMetricsInfo`, `MechGlobalsInfo`)
  - `pages/card/index.tsx` — shareable agent/card page
  - Dynamic routes use bracket notation: `[slug].tsx`, `[id].tsx`, `[[...slug]].tsx`
- `components/` — React components organized by page (e.g., `BuildPage/`, `AgentEconomies/`, `HomepageSection/`, `StakingPage/`, `PredictionAgentsTable/`)
  - `components/ui/` — Reusable UI primitives (shadcn/ui patterns over Radix)
  - `components/Layout/` — `Header`, `Footer`, `Menu`, `MenuMobile`, `PageWrapper`, `SectionWrapper`, banners
- `common-util/` — Shared utilities and business logic
  - `common-util/api/` — Subgraph aggregation logic per category (`main-metrics.ts`, `predict/`, `agent-economies/`, `other-metrics/`) plus `index.ts` for Strapi calls (blogs, education articles)
  - `common-util/graphql/` — `client.ts` (GraphQL clients per chain), `queries.ts`, `types.ts` (`MetricWithStatus`, `WithMeta`, `SubgraphMeta`), `metric-utils.ts` (lag detection / stale status helpers)
  - `common-util/snapshot-storage.ts` — Vercel Blob save/get with `mergeWithFallback` semantics
  - Other helpers: `numberFormatter.ts`, `time.ts`, `web3.ts`, `charts.ts`, `og/`, `useFetchApi.ts`, `olasApr.ts`, `calculate7DayAverage.ts`, `indexers.ts` (every subgraph/squid URL map, chain scope sentences, `getSubgraphExplorerUrl`)
- `data/` — Static JSON: `agents.json`, `chains.json`, `tokens.json`, `kits.json`, `useCases.json`, `resources.json`, ABIs in `data/ABIs/`, etc.
- `hooks/` — `usePersistentSWR`, `useWindowWidth`, `useHash`
- `lib/` — `utils.ts` (only the `cn()` helper today)
- `styles/` — Global CSS and Tailwind layers
- `public/` — Static assets (fonts, images, OG images, documents)
- `middleware.ts` — Edge middleware (geo-blocking)
- `vercel.json` — Function limits + cron schedules
- `next-sitemap.config.js` — Adds `/agents/<slug>` paths from `data/agents.json`

### Key Technical Patterns

**Multi-chain GraphQL clients** (`common-util/graphql/client.ts`, built from the URL maps in `common-util/indexers.ts`):
The site queries multiple chains — Ethereum, Gnosis, Base, Optimism, Mode, Celo, Arbitrum, Polygon, and Robinhood Chain (Base and Robinhood partly or wholly via SQD squids) — through these client groups:

- `TOKENOMICS_GRAPH_CLIENTS`, `STAKING_GRAPH_CLIENTS`, `REGISTRY_GRAPH_CLIENTS`, `MARKETPLACE_GRAPH_CLIENTS`, `BABYDEGEN_GRAPH_CLIENTS`, `MECH_FEES_GRAPH_CLIENTS`, `LIQUIDITY_GRAPH_CLIENTS`, `BALANCER_GRAPH_CLIENTS`
- Squid groups (OpenReader dialect): `REGISTRY_SQUID_CLIENTS`, `STAKING_SQUID_CLIENTS`, `TOKENOMICS_SQUID_CLIENTS`, `MARKETPLACE_SQUID_CLIENTS`, `MECH_FEES_SQUID_CLIENTS`, `LIQUIDITY_SQUID_CLIENTS`
- Standalone clients: `predictAgentsGraphClient`, `polymarketAgentsGraphClient`, `legacyMechFeesGraphClient`, `autonolasGraphClient`

Coverage varies by category (e.g. `BABYDEGEN_GRAPH_CLIENTS` only has Optimism + Mode; `BALANCER_GRAPH_CLIENTS` only Gnosis + Polygon). Always check the client map before assuming a chain is queryable.

**Snapshot-based metrics pipeline** (the dominant pattern — replaces ad-hoc CDN-cached API routes):

1. Vercel cron triggers `pages/api/refresh-metrics/<category>.ts` on the schedule defined in `vercel.json`.
2. The handler calls a `fetch*` function in `common-util/api/<category>` that runs all subgraph queries via `Promise.allSettled` (with parallel `getChainBlockNumber` calls for lag detection) and returns a `{ data, timestamp }` snapshot of `MetricWithStatus<T>` values.
3. `saveSnapshot({ category, data })` in `common-util/snapshot-storage.ts` merges with the previous blob via `mergeWithFallback`, which delegates the per-metric decision to `resolveMergedMetric` in `common-util/graphql/metric-status.ts`: it keeps the last valid value only when the new value is null or a source **hard-failed** (`fetchErrors`/`indexingErrors`), marking `status.frozen = true`. A **lagging** subgraph still publishes its live value — lag sets `status.stale` (the indicator) but not `frozen` (the grey-out). It then writes to Vercel Blob with `addRandomSuffix: false` and `allowOverwrite: true` so the filename is stable.
4. Pages read snapshots in `getStaticProps` via `getSnapshot({ category })` (e.g. `pages/index.tsx` for the `main` snapshot) and surface staleness through `<StaleIndicator>` UI. Grey out a value with `isFrozen(status)`, never `status.stale` — otherwise a live-but-lagging number renders as dead.

Categories: `main`, `predict`, `agent-economies`, `other`, `explorer`. Plus daily snapshots for `predict-roi-distribution` (per agent), `predict-tool-accuracy`, and `staking-apr` (per-chain history of the _active_ staking programs — the nominees of the `VoteWeighting` contract on Ethereum — and their APRs, appended daily; the hourly `predict` refresh derives windowed max APR from this blob via `computeAprWindows` in `common-util/api/staking-apr.ts` instead of querying subgraphs itself).

**`MetricWithStatus<T>` shape**: every metric is `{ value, status: { stale, frozen, lastValidAt, indexingErrors, fetchErrors, laggingSubgraphs } }`. Use `createStaleStatus`, `getFetchErrorAndCreateStaleStatus`, and `checkSubgraphLag` from `common-util/graphql/metric-utils.ts` to populate it, and `readGlobalField` to read off a subgraph's singleton `global` — never `data.global?.x ?? 0`, which turns a mid-reindex `global: null` into a silent zero published as healthy. The pure decision helpers live in `metric-status.ts` and are covered by `yarn metric-status:test` (a required CI check); the "fees collected" arithmetic and its publish guards live in `common-util/api/mech-marketplace-fees/math.ts`, covered by `yarn mech-fees-math:test`. The "OLAS burned" total is built from the Burner contract's `Burned` events on Ethereum, starting from a verified checkpoint and continuing from the last scanned block stored with the total; the scan and its range handling live in `common-util/api/other-metrics/olas-burned-math.ts`, covered by `yarn olas-burned-math:test`. `CHAIN_CONFIG` in `common-util/constants.ts` derives each chain's `lagLimit` from a measured `blockTimeSec` and a `lagToleranceHours` that scales with the chain's share of the totals (12h for ethereum/gnosis, 48h for the sub-2% chains). Set the tolerance in hours — never hand-write a block count.

**Strapi CMS data flow**:

- `common-util/api/index.ts` and `common-util/useFetchApi.ts` call `${NEXT_PUBLIC_API_URL}/api/<resource>` with `qs`-stringified params.
- `pages/blog/[id].tsx` uses `getServerSideProps` (blog ID can be numeric or slug — see `isIdUsedToFetchBlog`).
- Videos / podcasts use `useFetchVideos` (SWR-backed).

**Regional restrictions** (`middleware.ts`):

- Blocks OFAC-sanctioned countries (CU, IR, KP, SY, RU, BY) and Ukrainian regions (UA-14, UA-09, UA-43, UA-65, UA-23 — Donetsk, Luhansk, Crimea, Sevastopol) using `x-vercel-ip-country` / `x-vercel-ip-country-region` headers.
- Redirects to `/restricted`. `/restricted` and `/disclaimer` are excluded; the matcher also excludes `/api`, `_next/*`, and static assets.

### Vercel Configuration (`vercel.json`)

- **Function limits**: each `refresh-metrics/*.ts` handler is configured with `maxDuration: 300` and `memory: 512`.
- **Crons** — schedules are **deliberately staggered so that no two ever fire in the same minute**, and new ones must keep off the minutes already in use. Every category asks each chain for a head block (`getChainBlockNumber`), and each cron is its own lambda with a cold cache, so crons sharing a minute mean simultaneous bursts against the same RPC endpoints from the same egress IPs — enough to get rate-limited and freeze a metric.
  - `/api/refresh-metrics/main` — hourly at :00
  - `/api/refresh-metrics/predict` — hourly at :20
  - `/api/refresh-metrics/agent-economies` — every 2 hours at :40
  - `/api/refresh-metrics/other` — every 6 hours at :10
  - `/api/refresh-metrics/predict-roi-distribution?agent=omenstrat` — daily 03:05 UTC
  - `/api/refresh-metrics/predict-roi-distribution?agent=polystrat` — daily 04:05 UTC
  - `/api/refresh-metrics/predict-tool-accuracy` — daily 05:05 UTC
  - `/api/refresh-metrics/explorer` — daily 06:50 UTC
  - `/api/refresh-metrics/staking-apr` — daily 01:30 UTC (before the hourly `predict` run at 02:20 picks it up)

### Environment Variables

All env vars use `NEXT_PUBLIC_` prefix when needed client-side. Categories (see `.env.example`):

- **CMS**: `NEXT_PUBLIC_API_URL` (Strapi)
- **Vercel Blob**: `BLOB_READ_WRITE_TOKEN`
- **Subgraphs** (per chain): `NEXT_PUBLIC_*_STAKING_SUBGRAPH_URL`, `NEXT_PUBLIC_*_REGISTRY_SUBGRAPH_URL`, `NEXT_PUBLIC_TOKENOMICS_*_SUBGRAPH_URL`, `NEXT_PUBLIC_*_MARKETPLACE_SUBGRAPH_URL`, `NEXT_PUBLIC_*_BABYDEGEN_SUBGRAPH_URL`, `NEXT_PUBLIC_*_MECH_FEES_*_SUBGRAPH_URL`, `NEXT_PUBLIC_LIQUIDITY_*_SUBGRAPH_URL`, plus `NEXT_PUBLIC_AUTONOLAS_SUBGRAPH_URL`, `NEXT_PUBLIC_LEGACY_MECH_FEES_GNOSIS_SUBGRAPH_URL`, `NEXT_PUBLIC_OLAS_PREDICT_AGENTS_SUBGRAPH_URL`; the polymarket data source is an SQD squid (OpenReader dialect): `NEXT_PUBLIC_OLAS_POLYMARKET_AGENTS_SQUID_URL`; Robinhood Chain has squids instead of subgraphs: `NEXT_PUBLIC_REGISTRY_ROBINHOOD_SQUID_URL`, `NEXT_PUBLIC_MARKETPLACE_ROBINHOOD_SQUID_URL`, `NEXT_PUBLIC_MECH_FEES_ROBINHOOD_SQUID_URL`, `NEXT_PUBLIC_TOKENOMICS_ROBINHOOD_SQUID_URL`, `NEXT_PUBLIC_LIQUIDITY_ROBINHOOD_SQUID_URL` (swap fees only); Base reads registry, staking, tokenomics and mech fees from squids: `NEXT_PUBLIC_REGISTRY_BASE_SQUID_URL`, `NEXT_PUBLIC_STAKING_BASE_SQUID_URL`, `NEXT_PUBLIC_TOKENOMICS_BASE_SQUID_URL`, `NEXT_PUBLIC_MECH_FEES_BASE_SQUID_URL`; Base and Polygon marketplace use `NEXT_PUBLIC_MARKETPLACE_BASE_SQUID_URL` and `NEXT_PUBLIC_MARKETPLACE_POLYGON_SQUID_URL`; Base babydegen and liquidity remain on subgraphs
- **Balancer**: `NEXT_PUBLIC_GNOSIS_BALANCER_URL`, `NEXT_PUBLIC_POLYGON_BALANCER_URL`
- **RPCs** (server-only, no `NEXT_PUBLIC_`): `ETHEREUM_RPC`, `GNOSIS_RPC`, `ARBITRUM_RPC`, `OPTIMISM_RPC`, `BASE_RPC`, `CELO_RPC`, `POLYGON_RPC`, `MODE_RPC`, `SOLANA_RPC`
- **Cron**: `CRON_SECRET` (server-only). Vercel sends it as `Authorization: Bearer <CRON_SECRET>` with every cron call, and the refresh routes refuse anything else; with it unset they refuse every call except under `next dev`. Set in Vercel Production. Manual runs (backfills, preview triggers) send the header: `curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/refresh-metrics/<route>`.
- **Other**: `NEXT_PUBLIC_AFMDB_URL`, `NEXT_PUBLIC_QUOTE_TWEET_URL`, irrelevant-tools allow-lists for Omenstrat/Polystrat

### Styling

- Tailwind CSS configured in `tailwind.config.js`; content scanned across `pages/`, `components/`, `common-util/`.
- Custom fonts: **Inter** (body), **Manrope** (heading), **Neue Machina** (`font-machina`).
- Custom colors via CSS variables (HSL) plus brand `valory-green: #00f422`; custom background images (`waves`, `dark-hexagons*`, `governatooorr`, `subtle-gradient`).
- shadcn/ui style components in `components/ui/`; conditional classes via `cn()` from `lib/utils.ts` (`clsx` + `tailwind-merge`).

### Import Aliases

`tsconfig.json` declares paths for `styles/*`, `common-util/*`, `components/*`. ESLint also resolves `data/`, `lib/`, `hooks/`. Always use aliases over relative paths.

ESLint rule (`.eslintrc.json`): **never default- or namespace-import `lodash`** (it bundles the whole library). Use named imports (`import { get } from 'lodash'`) or modular imports (`import get from 'lodash/get'`).

## Design Specs (`docs/`)

Index of design documents. Read the matching spec BEFORE you change the listed areas. Keep this list an index — put details in the spec, not here.

- `docs/mech-analytics-migration.md` — off-chain mech-request migration (subgraph → mech-analytics API, `USE_MECH_ANALYTICS` flag). Read before changing `common-util/api/predict/*` (`roi-distribution.ts`, `tool-accuracy.ts`, `mech-analytics.ts`) or any marketplace per-request query.
- `docs/predict-roi-accounting.md` — the Predict ROI accounting rules (accrual payout at resolution, single mech-request count, QMR lifecycle, observability). Read before changing `common-util/api/predict/{roi-math,roi-distribution,windowed-roi}.ts` or the Explorer ROI series.
- `docs/metric-text-layer.md` — the screen-reader-only sentences that give every published number its scope, window and as-of date, and the rules they follow (full numbers, no invented dates, three health states, label echo, every selector state). Read before touching `common-util/metric-context.ts`, `components/ui/MetricContext.tsx`, any `sr-only` metric mirror, or `components/ui/popover.tsx`.
- `docs/structured-data.md` — the JSON-LD blocks (Organization, FAQPage, Article, DataCatalog/Dataset) and the rule that each is built from the data the page renders, never a second copy. Read before touching `common-util/structured-data.ts`, `components/JsonLd.tsx`, `components/DataPage/datasets.ts`, or adding a section to `/data`.
- `docs/chart-data-integrity.md` — the paging rule every chart query follows, an inventory of which chart is bounded how, and the known fragilities (wei through `Number`, unguarded circulating supply, dead queries). Read before adding a chart or changing any query behind one.
- `docs/staking-emissions-chart.md` — the four staking lines on `/olas-token` (minted, dispensed, claimable, claimed), what each gap between them means, and why claimed has a slow fallback path. Read before changing `common-util/api/other-metrics/staking-emissions.ts`, `EmissionsToOperators`, or `STAKING_SUBGRAPHS_WITH_CLAIMED_TOTALS`.
- `docs/pol-live-reserves.md` — why POL valuation reads pool reserves on-chain instead of from the liquidity subgraphs (Balancer vault swaps are invisible to pool-contract subgraphs). Read before changing `common-util/api/other-metrics/protocol.ts` or `live-reserves.ts`.

## Important Implementation Details

### GraphQL Queries

Queries live in `common-util/graphql/queries.ts`. When adding a new query:

1. Define the query in `queries.ts`. Always include `_meta { hasIndexingErrors block { number } }` if the metric will be promoted to a snapshot — `mergeWithFallback`/lag detection rely on it.
2. If the chain isn't covered, add its URL to the matching map in `common-util/indexers.ts` (and `.env.example`); the client follows.
3. Implement aggregation in `common-util/api/<category>/...` returning `MetricWithStatus<T>` and using `createStaleStatus` / `checkSubgraphLag` / `getFetchErrorAndCreateStaleStatus` helpers.
4. Wire the new metric into the corresponding `fetchAll*` snapshot builder and bump the data type used by `MetricsSnapshot`.

### Adding a New Refresh-Metrics Endpoint

Follow the pattern in `pages/api/refresh-metrics/main.ts`:

1. Start with `if (!requireCronAuth(req, res)) return;` (`common-util/cron-auth.ts`): it answers non-`GET` with 405 and anything without `Authorization: Bearer ${CRON_SECRET}` with 401. Refresh routes only run for Vercel cron calls, which send that header; `yarn cron-auth:test` checks every handler calls it first.
2. Call your `fetchAll*` builder; throw if it returns `null`.
3. `saveSnapshot({ category, data })`. Pass `overwrite: true` only when you intend to drop the previous blob (skip the merge).
4. Return `{ success, generatedAt, url, metrics }` on success; 500 with `error.message` on failure.
5. Add the handler to `vercel.json` `functions` (`maxDuration` 300, `memory` 512) and add a `crons` entry.

### Working with Blockchain Data

- Use `BigInt` for large values; never stringify `BigInt` directly — convert with `String(x)` or `x.toString()`.
- Convert wei → ether with `formatWeiNumber()` from `common-util/numberFormatter.ts`; `formatEthNumber()` for already-decimal values.
- Aggregate cross-chain by summing `BigInt`s and formatting once at the end.
- Treat missing/null subgraph data as expected — bubble it up via `MetricWithStatus.status.fetchErrors` rather than failing the whole snapshot.
- When aggregating USD values **across pools/chains with different token decimals** (e.g. USDC=6, WETH=18) — not for single-chain calcs — **sanity-clamp the result before publishing**. A decimals mismatch silently produces huge values rather than errors. Return `null` with a fetchError on breach so `mergeWithFallback` preserves the previous valid snapshot. See `common-util/api/other-metrics/protocol.ts` for the pattern.

### Blob Snapshot Schema Changes

The blob filename is `metrics-${process.env.NODE_ENV}-<schemaVersion>-<category>.json`, where the schema version is resolved **per category** from `SCHEMA_VERSIONS` in `snapshot-storage.ts` (keyed by the category's first path segment, falling back to `DEFAULT_SCHEMA_VERSION`). When making a **breaking** change to a snapshot schema:

1. Bump only the changed category's entry in `SCHEMA_VERSIONS` (e.g. a date suffix) so its new and old blobs don't collide. Do **not** bump globally — that would also reset unrelated categories, including slow-to-rebuild accumulators (`roi-distribution`, `predict-brier`, etc.) that backfill from genesis over many cron runs.
2. Manually trigger the affected `refresh-metrics` endpoints on a Vercel preview to populate the new blobs before merging (send `Authorization: Bearer <CRON_SECRET>`; see Environment Variables). For accumulator categories that can't rebuild in one run, copy the old blobs to the new filenames instead (schema permitting).
3. Clean up old blobs from the Vercel Blob dashboard after the rollout.

ISR pages expect the blob shape they were built against — schema drift will surface as render failures, not warnings.

### Content Management

- **Strapi CMS**: blog posts (`pages/blog/[id].tsx`) are fetched via `getServerSideProps` using helpers in `common-util/api/index.ts`.
- **Static data**: agents, chains, kits, resources, etc. live in `data/*.json`.
- **`public/llms.txt`**: hand-written prose for AI assistants. `yarn llms:check` (in `postbuild`) fails on a link to a missing page or a `#fragment` the page does not carry, on a served page the file does not mention (the ignore list for legal and utility pages is in the `llms:check` script line), and on a `last-updated:` older than the file's last commit — bump the line whenever you change it, and add a line for any new route in the same PR that ships it. `scripts/check-llms.mjs` and its tests are the same files in every Olas repo; change them together.
- **Dynamic agent pages**: `pages/agents/[slug].tsx` uses slugs from `data/agents.json`; `next-sitemap.config.js` adds these to the sitemap. The `/agents` index lives in `pages/agents/index.tsx`, and several agents have dedicated routes (e.g. `babydegen.tsx`, `omenstrat.tsx`, `ai-mechs.tsx`, `contribute.tsx`) — `next.config.js` redirects legacy slugs (e.g. `/agents/optimus` → `/agents/babydegen`).
- **Kits**: `pages/kits/[id].tsx` (client-side, sourced from `data/kits.json`).
- **Agent economies**: `pages/agent-economies/{index,babydegen,connect,explorer,mech,predict}.tsx`.

### Performance Considerations

- Page metrics are read from Vercel Blob during build / ISR rather than queried per request, so subgraph latency rarely affects user-facing pages.
- Images are served via `next/image`; approved remote domains are listed in `next.config.js` (`cms-backend.staging.autonolas.tech`, `cms-backend.autonolas.tech`, `localhost`).
- `outputFileTracingIncludes` in `next.config.js` ensures the OG image route bundles the fonts and images it needs at runtime.
- `optimizePackageImports: ['lodash']` is enabled (alongside the ESLint lodash-import rule).

### Security Headers (`next.config.js`)

Applied to all paths: `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`. Static assets get long-lived cache headers.

`next.config.js` also defines a large set of `redirects()` (e.g. `/protocol` → `/stack`, `/agents/optimus` → `/agents/babydegen`, several `/ea-*` routes → pearl.you). Check there before adding a new redirect.

## Commit & PR Conventions

- Use **conventional commits** for commit messages and **PR titles** (see [conventional commits reference](https://gist.github.com/qoomon/5dfcdf8eec66a051ecd85625518cfd13#types)).
- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ops`, `chore`. Use imperative, lowercase, no period at end.
- Branch naming: `feature/<name>`, `fix/<desc>`, `chore/<desc>` (kebab-case). See `CONTRIBUTING.md` for the full flow.

## Common Gotchas

1. **BigInt serialization**: cannot stringify `BigInt` directly — convert to string first.
2. **Subgraph URLs**: must be set in env; production has no fallbacks. A missing URL surfaces as a fetch failure that `mergeWithFallback` will paper over with the last valid snapshot — easy to miss.
3. **Chain coverage varies**: e.g. Babydegen exists only on Optimism + Mode; Balancer only on Gnosis + Polygon; Marketplace omits Celo. Always check the relevant client map.
4. **Blob prefix on schema changes**: forgetting to bump `METRICS_PREFIX` after a breaking change will break ISR (see "Blob Snapshot Schema Changes" above).
5. **Import paths**: always use aliases (`common-util/`, `components/`, `data/`, `hooks/`, `lib/`, `styles/`).
6. **Lodash imports**: default and namespace imports are ESLint-blocked — use `import { x } from 'lodash'` or `import x from 'lodash/x'`.
7. **Middleware runs on the Edge runtime**: keep it lightweight; no Node.js APIs.
8. **TypeScript strictness**: `strict: false` in `tsconfig.json`, `allowJs: true`. New code in `common-util/` should still be typed (per CONTRIBUTING.md).
9. **Off-chain mech requests**: the marketplace subgraph does not create `Request` / `ParsedRequest` entities for off-chain requests — per-request reads return nothing, while aggregate counters keep growing. Per-request data comes from the mech-analytics API instead. See `docs/mech-analytics-migration.md`.
10. **Indexer URLs live in one place**: every per-chain subgraph and squid endpoint is a `{ chain: url }` map in `common-util/indexers.ts`, split into `*_SUBGRAPH_URLS` (The Graph) and `*_SQUID_URLS` (SQD, OpenReader dialect). `graphql/client.ts` builds each client map from its URL map (`toClients`), the typed chain keys (`REGISTRY_CHAIN_KEYS`, `STAKING_CHAIN_KEYS`, `MARKETPLACE_CHAIN_KEYS`, `MECH_FEES_CHAIN_KEYS` — iterate these to cover every chain; the scope sentences use them too) are read off the maps, and `/data` links render them with `components/DataPage/IndexerLinks`. For a source with both kinds, go through `requestRegistry` / `requestStaking` / `requestMarketplace` / `requestMechFees` in `common-util/graphql/indexer-requests.ts` (or pass one as `request` to `executeGraphQLQuery`) with both a subgraph and an OpenReader query. Never derive a source's chains from `CHAIN_LAG_CONFIG` — that is the RPC/lag table, and adding a chain there must not widen any source's scope.

## Testing Considerations

There is no test runner configured in this repo — verification relies on `yarn lint`, `yarn build`, and manual checks against the dev server. When changing snapshot pipelines:

- Manually hit the `refresh-metrics` endpoint locally (or on a Vercel preview, with the `Authorization: Bearer <CRON_SECRET>` header) and inspect the returned JSON.
- Verify graceful degradation: temporarily point a subgraph URL at a bad host and confirm `mergeWithFallback` preserves the previous valid value with `status.stale = true`.
- Spot-check large `BigInt` values for formatting regressions.
- Validate regional restrictions by setting `x-vercel-ip-country` headers in dev.
