import dayjs from 'dayjs';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { MODIUS_FIXED_END_DATE_UTC } from 'common-util/constants';
import { DaaSeriesPoint } from 'common-util/explorer';
import type { MetricStatus } from 'common-util/graphql/types';
import { Button } from 'components/ui/button';
import {
  DaaCalendarHeatmap,
  HEATMAP_DIVERGING_COLORS,
  HEATMAP_RAMPS,
  type HeatmapRamp,
  type HeatmapMarker,
} from 'components/ExplorerPage/DaaCalendarHeatmap';
import { EconomySelector } from 'components/ExplorerPage/EconomySelector';
import { MetricSelector, type ExplorerMetric } from 'components/ExplorerPage/MetricSelector';
import { YearFilter } from 'components/ExplorerPage/YearFilter';
import { cn } from 'lib/utils';
import { buildMetricContext } from 'components/ui/MetricContext';

/** One agent's heatmap data: metric-key → daily series, plus its staleness status. */
type AgentData = {
  series: Record<string, DaaSeriesPoint[]>;
  status?: MetricStatus | null;
};

/**
 * All economies the Explorer can show: economy id → agent id → that agent's data.
 * Single-agent economies (Mech) have one entry; multi-agent ones (Predict →
 * Omenstrat + Polystrat, Babydegen → Optimus + Basius + Modius) have several,
 * surfaced via a sub-toggle.
 */
export type ExplorerEconomies = Record<string, Record<string, AgentData>>;

type ExplorerProps = {
  economies: ExplorerEconomies;
  /** Fallback as-of timestamp for metrics whose source is lagging. */
  snapshotTimestamp?: number | null;
};

type MetricKind = 'count' | 'percent' | 'usd';
type ColorScale = 'sequential' | 'diverging';

const formatCount = (n: number) => n.toLocaleString('en-US');
const formatUsd = (n: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n);

type MetricDef = {
  label: string;
  /** Noun shown in the tooltip ('' for self-formatting kinds like USD). */
  unit: string;
  /** How the tooltip value reads: count, percent, or USD. */
  kind: MetricKind;
  /** Heatmap colour scale (sequential purple, or diverging red/green for signed values). */
  scale: ColorScale;
  /** Headline tile value derived from the metric's series. */
  headline: (series: DaaSeriesPoint[]) => string;
  /** How `headline` reduces the series — drives the window phrase in the text summary. */
  headlineKind: 'latest' | 'sum' | 'mean';
  /** Whether the tile is selectable — false dims it + shows "coming soon". */
  selectable: (series: DaaSeriesPoint[]) => boolean;
  /** Tile label override (defaults to `label`); lets the tile read differently from the heatmap header. */
  tileLabel?: string;
  /** Optional hover tooltip for the tile (e.g. the date the headline value is for). */
  tooltip?: (series: DaaSeriesPoint[]) => string | undefined;
  /**
   * The headline as a raw number, for the machine-readable sentence.
   *
   * `headline` may abbreviate for the tile ("$13.8K"); `formatFullNumber` cannot parse a
   * K/M suffix, so the compact form would be served verbatim and contradict the
   * unabbreviated numbers in the sentences beside it. Return the plain value here and let
   * `buildMetricContext` format it.
   */
  rawHeadline?: (series: DaaSeriesPoint[]) => number | null;
  /**
   * How the figure is computed, appended to the machine-readable sentence.
   *
   * For rules a reader cannot infer from the number and that live only in the (portaled)
   * tooltip, which never reaches the DOM. Not for restating the window — the sentence
   * already carries that.
   */
  methodology?: string;
};

// Metric → the noun used in the header/tooltip, how the tooltip value reads, the heatmap
// colour scale, and how the headline tile value is computed from its daily series.
// An empty series renders '--' + a dimmed tile, never a real-looking 0 (a new agent's
// pre-first-cron state, or a failed fetch with nothing to fall back on).
const METRIC_CONFIG: Record<
  'daa' | 'transactions' | 'ata' | 'accuracy' | 'aum' | 'marketplaceRequests' | 'onchainExecutions',
  MetricDef
> = {
  daa: {
    headlineKind: 'latest',
    label: 'Daily Active Agents',
    // Tile shows the latest day's value, so label it "Latest DAAs"; the heatmap header
    // keeps the descriptive "Daily Active Agents" (it plots the full daily history).
    tileLabel: 'Latest DAAs',
    unit: 'active agents',
    kind: 'count',
    scale: 'sequential',
    // Latest day's active-agent count.
    headline: (s) => (s.length ? formatCount(s[s.length - 1].count) : '--'),
    // Spell out the day the headline value is for, e.g. "Daily Active Agents of June 29, 2026".
    tooltip: (s) =>
      s.length
        ? `Daily Active Agents as of ${dayjs(s[s.length - 1].date).format('MMMM D, YYYY')}`
        : undefined,
    selectable: (s) => s.length > 0,
  },
  marketplaceRequests: {
    headlineKind: 'sum',
    label: 'Marketplace requests',
    unit: 'requests',
    kind: 'count',
    scale: 'sequential',
    headline: (s) => (s.length ? formatCount(s.reduce((sum, p) => sum + p.count, 0)) : '--'),
    selectable: (s) => s.length > 0,
  },
  onchainExecutions: {
    headlineKind: 'sum',
    label: 'On-chain executions',
    unit: 'successful on-chain executions',
    kind: 'count',
    scale: 'sequential',
    headline: (s) => (s.length ? formatCount(s.reduce((sum, p) => sum + p.count, 0)) : '--'),
    selectable: (s) => s.length > 0,
  },
  transactions: {
    headlineKind: 'sum',
    label: 'Total Transactions',
    unit: 'transactions',
    kind: 'count',
    scale: 'sequential',
    headline: (s) => (s.length ? formatCount(s.reduce((sum, p) => sum + p.count, 0)) : '--'),
    selectable: (s) => s.length > 0,
  },
  ata: {
    headlineKind: 'sum',
    label: 'Agent-to-Agent Transactions',
    unit: 'A2A txns',
    kind: 'count',
    scale: 'sequential',
    // Total ATA across the plotted history.
    headline: (s) => formatCount(s.reduce((sum, p) => sum + p.count, 0)),
    selectable: (s) => s.length > 0,
  },
  accuracy: {
    headlineKind: 'mean',
    label: 'Avg Prediction Accuracy',
    unit: 'accuracy',
    kind: 'percent',
    scale: 'sequential',
    // Unweighted mean of the daily win-rates we have data for.
    headline: (s) =>
      s.length ? `${Math.round(s.reduce((sum, p) => sum + p.count, 0) / s.length)}%` : '--',
    tooltip: () =>
      'Average of each day’s win rate, with every day weighted equally regardless of trade count. Days with too few resolved trades are excluded.',
    methodology:
      'every day is weighted equally regardless of trade count, and days with too few resolved trades are excluded',
    selectable: (s) => s.length > 0,
  },
  aum: {
    headlineKind: 'latest',
    label: 'Assets Under Management',
    unit: '',
    kind: 'usd',
    scale: 'sequential',
    // Latest day's total funded AUM (USD).
    headline: (s) => (s.length ? formatUsd(s[s.length - 1].count) : '--'),
    rawHeadline: (s) => (s.length ? s[s.length - 1].count : null),
    selectable: (s) => s.length > 0,
  },
};

type AgentMeta = {
  key: string;
  label: string;
  icon: string;
  ramp: HeatmapRamp;
  /** A notable day to ring + annotate on the heatmap (e.g. a retirement or launch date). */
  marker?: HeatmapMarker;
  markers?: HeatmapMarker[];
};
// Keys constrained to METRIC_CONFIG's — a typo'd metric would otherwise compile and
// crash the page at config.tileLabel.
type MetricKey = keyof typeof METRIC_CONFIG;
type EconomyMeta = { name: string; metrics: MetricKey[]; agents: AgentMeta[] };

// Per-economy ordered metric tiles + its agents (label/icon + heatmap colour ramp).
// The active metric resets to the first key on an economy switch; the active agent
// resets to the economy's first agent. Predict colour-codes Omenstrat (purple) vs
// Polystrat (indigo); Babydegen Optimus (red) / Basius (blue) / Modius (lime); Mech
// (teal) is single-agent.
const ECONOMY_META: Record<string, EconomyMeta> = {
  connect: {
    name: 'Connect',
    metrics: ['daa', 'marketplaceRequests', 'onchainExecutions'],
    agents: [
      {
        key: 'connect',
        label: 'Connect',
        icon: '/images/connect-econ-page/connect-economy-logo-128.png',
        ramp: 'connect',
        markers: [
          { date: '2026-07-28', label: 'Connect launched publicly on Gnosis and Polygon' },
          { date: '2026-09-17', label: 'Connect launched publicly on Robinhood Chain' },
          { date: '2026-12-03', label: 'Connect added 5 more chains' },
        ],
      },
    ],
  },
  predict: {
    name: 'Predict',
    metrics: ['daa', 'transactions', 'accuracy'],
    agents: [
      {
        key: 'omenstrat',
        label: 'Omenstrat',
        icon: '/images/predict-page/omenstrat-icon.png',
        ramp: 'purple',
      },
      {
        key: 'polystrat',
        label: 'Polystrat',
        icon: '/images/predict-page/polystrat-icon.png',
        ramp: 'indigo',
        marker: { date: '2026-02-10', label: 'Polystrat launched publicly' },
      },
    ],
  },
  babydegen: {
    name: 'BabyDegen',
    metrics: ['daa', 'transactions', 'aum'],
    agents: [
      {
        key: 'optimus',
        label: 'Optimus',
        icon: '/images/explorer/optimus.png',
        ramp: 'red',
      },
      {
        key: 'basius',
        label: 'Basius',
        icon: '/images/explorer/basius.png',
        ramp: 'blue',
        marker: { date: '2026-06-24', label: 'Basius launched publicly' },
      },
      {
        key: 'modius',
        label: 'Modius',
        icon: '/images/explorer/modius.png',
        ramp: 'lime',
        marker: { date: MODIUS_FIXED_END_DATE_UTC.slice(0, 10), label: 'Modius phased out' },
      },
    ],
  },
  mech: {
    name: 'Mech',
    metrics: ['daa', 'ata'],
    agents: [
      {
        key: 'mech',
        label: 'Mech',
        icon: '/images/explorer/mech.png',
        ramp: 'teal',
        // New Mech Marketplace launch (first marketplaceRequest, 2025-02-28): legacy ATA
        // before, new-MM ATA after.
        marker: { date: '2025-02-28', label: 'New Mech Marketplace launched' },
      },
    ],
  },
};

const LegendSwatches = ({ colors }: { colors: string[] }) => (
  <div className="flex items-center gap-1">
    {colors.map((color, i) => (
      <span
        key={`${color}-${i}`}
        style={{ width: 12, height: 12, borderRadius: 2, backgroundColor: color }}
      />
    ))}
  </div>
);

const Legend = ({ scale, rampColors }: { scale: ColorScale; rampColors: string[] }) => {
  const wrap = 'flex items-center justify-center gap-4 pt-2 text-sm text-[#606f85]';
  if (scale === 'diverging') {
    // deep red → light red → neutral → light green → deep green
    const colors = [...HEATMAP_DIVERGING_COLORS.neg]
      .reverse()
      .concat(HEATMAP_DIVERGING_COLORS.zero, HEATMAP_DIVERGING_COLORS.pos);
    return (
      <div className={wrap}>
        <span>Loss</span>
        <LegendSwatches colors={colors} />
        <span>Profit</span>
      </div>
    );
  }
  return (
    <div className={wrap}>
      <span>Less</span>
      <LegendSwatches colors={rampColors} />
      <span>More</span>
    </div>
  );
};

// tabler:filter-filled — matches the filled funnel in the Figma filter pill.
const FilterIcon = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden
    className="shrink-0 text-[#475569]"
  >
    <path d="M20 3a1 1 0 0 1 .967 1.255l-.007 .025l-2.66 8.872a1 1 0 0 1 -.265 .44l-.09 .078l-3.945 3.16l-.001 3.17a1 1 0 0 1 -.4 .8l-.082 .055l-2 1.2c-.616 .37 -1.395 -.04 -1.504 -.726l-.011 -.124l-.001 -5.331l-3.945 -3.16a1 1 0 0 1 -.327 -.482l-.026 -.103l-2.66 -8.872a1 1 0 0 1 .862 -1.274l.103 -.006h18z" />
  </svg>
);

const Explorer = ({ economies, snapshotTimestamp = null }: ExplorerProps) => {
  const [activeEconomy, setActiveEconomy] = useState('predict');
  const [activeAgent, setActiveAgent] = useState('omenstrat');
  const [activeMetric, setActiveMetric] = useState('daa');
  const [activeYear, setActiveYear] = useState<number | null>(null);

  // Deep-link support: /agent-economies/explorer?economy=babydegen preselects the
  // economy (used by the "View X Economy in Explorer" CTAs on economy pages). The
  // query is only available after hydration, hence the effect rather than useState.
  const { isReady, query } = useRouter();
  useEffect(() => {
    if (!isReady) return;
    const economy = typeof query.economy === 'string' ? query.economy.toLowerCase() : '';
    // Own-property check: `in` walks the prototype chain, so user-controlled values
    // like ?economy=constructor would pass the guard and crash on .agents below.
    if (!Object.hasOwn(ECONOMY_META, economy)) return;
    const meta = ECONOMY_META[economy];
    setActiveEconomy(economy);
    setActiveAgent(meta.agents[0].key);
    setActiveMetric(meta.metrics[0]);
    setActiveYear(null);
  }, [isReady, query.economy]);

  const economyMeta = ECONOMY_META[activeEconomy] ?? ECONOMY_META.predict;
  const agentMeta = economyMeta.agents.find((a) => a.key === activeAgent) ?? economyMeta.agents[0];
  const status = economies[activeEconomy]?.[agentMeta.key]?.status ?? null;
  const metricConfig = METRIC_CONFIG[activeMetric] ?? METRIC_CONFIG.daa;
  const rampColors = HEATMAP_RAMPS[agentMeta.ramp];

  // Stable ref (empty-object fallback would otherwise be a new ref each render).
  const series = useMemo(
    () => economies[activeEconomy]?.[agentMeta.key]?.series ?? {},
    [economies, activeEconomy, agentMeta.key]
  );

  const activeSeries = useMemo(() => series?.[activeMetric] ?? [], [series, activeMetric]);

  const years = useMemo(
    () => Array.from(new Set(activeSeries.map((p) => dayjs(p.date).year()))).sort((a, b) => a - b),
    [activeSeries]
  );

  // Headline tile values for this economy's metrics, computed from their real series.
  const metrics: ExplorerMetric[] = economyMeta.metrics.map((key) => {
    const config = METRIC_CONFIG[key];
    const metricSeries = series[key] ?? [];
    return {
      key,
      label: config.tileLabel ?? config.label,
      value: config.headline(metricSeries),
      selectable: config.selectable(metricSeries),
      tooltip: config.tooltip?.(metricSeries),
    };
  });

  // Date span actually plotted, which is the real window behind every tile value.
  const plottedRange = useMemo(() => {
    if (!activeSeries.length) return null;
    return {
      from: dayjs(activeSeries[0].date).format('D MMMM YYYY'),
      to: dayjs(activeSeries[activeSeries.length - 1].date).format('D MMMM YYYY'),
    };
  }, [activeSeries]);

  /**
   * The metric sentences for one economy/agent pair.
   *
   * Parameterised rather than closed over the active selection: the selectors are React
   * state and the heatmap is a grid of coloured cells, so without describing the other
   * pairs too, five of the six economy/agent combinations reach the served HTML as
   * nothing at all.
   */
  const summaryLinesFor = useCallback(
    (economyKey: string, agentKey: string) => {
      const meta = ECONOMY_META[economyKey];
      const agentSeries = economies[economyKey]?.[agentKey]?.series ?? {};
      const agentStatus = economies[economyKey]?.[agentKey]?.status ?? null;
      const agentLabel = meta.agents.find((a) => a.key === agentKey)?.label ?? agentKey;

      return meta.metrics
        .map((key) => {
          const config = METRIC_CONFIG[key];
          const metricSeries = agentSeries[key] ?? [];
          if (!metricSeries.length) return null;
          // The window has to match how the headline was reduced: a latest-day value
          // is not "covering" a range, and the accuracy figure is a mean, not a total.
          const first = dayjs(metricSeries[0].date).format('D MMMM YYYY');
          const last = dayjs(metricSeries[metricSeries.length - 1].date).format('D MMMM YYYY');
          const WINDOW_BY_KIND: Record<typeof config.headlineKind, string | undefined> = {
            latest: `on ${last}, the most recent day with data`,
            mean: metricSeries.length > 1 ? `a daily average over ${first} to ${last}` : undefined,
            sum: metricSeries.length > 1 ? `summed over ${first} to ${last}` : undefined,
          };
          return buildMetricContext({
            value: config.rawHeadline?.(metricSeries) ?? config.headline(metricSeries),
            isMoney: config.kind === 'usd',
            status: agentStatus,
            label: config.tileLabel ?? config.label,
            noun:
              `${config.label.toLowerCase()} for ${agentLabel} in the ${meta.name} agent economy` +
              (config.methodology ? ` — ${config.methodology}` : ''),
            window: WINDOW_BY_KIND[config.headlineKind],
            asOfFallback: snapshotTimestamp,
          });
        })
        .filter(Boolean);
    },
    [economies, snapshotTimestamp]
  );

  const metricSummaryLines = useMemo(
    () => summaryLinesFor(activeEconomy, agentMeta.key),
    [summaryLinesFor, activeEconomy, agentMeta.key]
  );

  const handleEconomy = (key: string) => {
    if (!Object.hasOwn(ECONOMY_META, key)) return;
    setActiveEconomy(key);
    // Reset to the economy's first agent + metric and clear the year filter (the new
    // economy's agents/metrics/date-range differ, so stale selections could blank it).
    setActiveAgent(ECONOMY_META[key].agents[0].key);
    setActiveMetric(ECONOMY_META[key].metrics[0]);
    setActiveYear(null);
  };

  const handleAgent = (key: string) => {
    setActiveAgent(key);
    // Agents share the economy's metrics, so keep the metric — just reset the year
    // filter since the new agent's date range may not cover the selected year.
    setActiveYear(null);
  };

  const handleMetric = (key: string) => {
    if (!Object.hasOwn(METRIC_CONFIG, key)) return;
    setActiveMetric(key);
    // Reset the year filter: the new metric may not cover the selected year, which
    // would otherwise dim every cell (blank heatmap) with no visible tab to un-toggle.
    setActiveYear(null);
  };

  return (
    <>
      {/* Hero (Figma 20614:31341) — compact; title kept for page context. */}
      <div className="flex flex-col items-center gap-4 bg-gradient-to-b from-white to-[#e9eff7] px-10 py-20 text-center">
        <h1 className="text-[48px] font-semibold leading-[56px] tracking-[-0.96px] text-black">
          Agent Economy Explorer
        </h1>
        <p className="text-lg leading-7 text-gray-600">
          Visual, time-aware view of Olas agent-economy activity.
        </p>
      </div>

      {/* Economy selector */}
      <div className="flex justify-center px-3 pb-10 pt-12">
        <EconomySelector activeKey={activeEconomy} onChange={handleEconomy} />
      </div>

      {/* Agent sub-toggle — only for multi-agent economies (e.g. Babydegen → Optimus /
          Modius). Each agent has its own colour ramp; selecting one repaints the tiles
          + heatmap from that agent's series. */}
      {economyMeta.agents.length > 1 && (
        <div className="flex justify-center px-3 pb-10">
          <div
            role="tablist"
            aria-label="Agent"
            className="inline-flex items-center gap-0.5 rounded-[10px] border border-[#d7ddea] bg-white p-0.5"
          >
            {economyMeta.agents.map((agent) => {
              const isActive = agent.key === agentMeta.key;
              return (
                <button
                  key={agent.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => handleAgent(agent.key)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-6 py-1.5 text-sm transition-colors sm:text-base',
                    isActive ? 'bg-[#dfe5ee] text-black' : 'text-[#606f85] hover:bg-slate-50'
                  )}
                >
                  <span className="relative size-5 shrink-0 overflow-hidden rounded-md sm:size-6">
                    <Image src={agent.icon} alt="" fill sizes="24px" className="object-cover" />
                  </span>
                  <span>{agent.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Metric tiles — full-width band with centered 872 rails; active drives the heatmap */}
      <section aria-label="Explorer metrics summary" className="sr-only">
        {/* Announces an economy, agent or year change: the selectors are pills whose
            only signal is a background colour, and the heatmap below is a grid of
            coloured cells with no text. */}
        <p role="status">
          {`Showing the ${economyMeta.name} agent economy${
            economyMeta.agents.length > 1 ? `, agent ${agentMeta.label}` : ''
          }${
            plottedRange
              ? `, plotting daily data from ${plottedRange.from} to ${plottedRange.to}`
              : ''
          }.`}
        </p>
        <ul>
          {metricSummaryLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      {/* The other five economy/agent pairs. Screen-reader-only but not `aria-hidden` —
          see `AllStatesTables` in `PlatformActivitySection` for why. Each section's
          heading names its own pair, so it can be skipped to. */}
      <div className="sr-only" data-selector-states="off-screen">
        {Object.entries(ECONOMY_META).flatMap(([economyKey, meta]) =>
          meta.agents.map((agent) => {
            if (economyKey === activeEconomy && agent.key === agentMeta.key) return null;
            const lines = summaryLinesFor(economyKey, agent.key);
            if (lines.length === 0) return null;

            return (
              <section key={`${economyKey}-${agent.key}`}>
                {/* Names its own pair: these are retrieved one at a time, so a heading
                    saying "the selected economy" would identify nothing. */}
                <h3>{`${agent.label} in the ${meta.name} agent economy`}</h3>
                <ul>
                  {lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
      <MetricSelector metrics={metrics} activeKey={activeMetric} onChange={handleMetric} />

      {/* Series header + filter pill — centered 872 column (Figma 20754:3512).
          Keyed by metric so the copy re-reveals on a DAA ↔ Transactions switch. */}
      <div className="flex w-full justify-center px-6 py-8 md:px-10">
        <div
          key={`${activeEconomy}-${agentMeta.key}-${activeMetric}`}
          className="explorer-reveal flex w-full max-w-[872px] flex-col gap-6"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-lg font-medium leading-7 text-black">{metricConfig.label}</span>
            {activeEconomy !== 'connect' && (
              <>
                <span className="text-lg leading-7 text-black">·</span>
                <span className="flex items-center gap-2">
                  <Image
                    src={agentMeta.icon}
                    width={24}
                    height={24}
                    alt=""
                    className="rounded-md"
                  />
                  <span className="text-sm text-black">{agentMeta.label}</span>
                </span>
              </>
            )}
            {status?.stale && <span className="text-xs text-amber-600">· data may be delayed</span>}
          </div>

          <div className="flex w-full items-center gap-1 rounded-[10px] bg-[#f2f4f9] px-4 py-1.5">
            <FilterIcon />
            <YearFilter
              years={years}
              activeYear={activeYear}
              onChange={(year) => setActiveYear((cur) => (cur === year ? null : year))}
            />
          </div>
        </div>
      </div>

      {/* Heatmap — full-bleed left; right gutter past the weekday axis (16px mobile, 40px md+).
          Keyed by economy+agent (NOT metric) so it remounts and re-lands on the most-recent
          day when the date range changes (e.g. switching to Mech), while a metric switch keeps
          its scroll position + avoids re-running the entrance wave. */}
      <div key={`${activeEconomy}-${agentMeta.key}`} className="w-full pr-4 md:pr-10">
        <DaaCalendarHeatmap
          series={activeSeries}
          highlightYear={activeYear}
          unitLabel={metricConfig.unit}
          valueKind={metricConfig.kind}
          colorScale={metricConfig.scale}
          levelColors={rampColors}
          markerDate={agentMeta.marker?.date ?? null}
          markerLabel={agentMeta.marker?.label}
          markers={agentMeta.markers}
        />
      </div>

      {/* Legend — centered, below the heatmap */}
      <div className="mx-auto mt-4 w-full max-w-[872px] px-4">
        <Legend scale={metricConfig.scale} rampColors={rampColors} />
      </div>

      {/* Economy content-page CTA — 56px below the legend (Figma 21515:18551) */}
      <div className="mb-20 mt-14 flex justify-center px-4">
        <Button variant="default" size="lg" asChild>
          <Link href={`/agent-economies/${activeEconomy}`}>
            Learn More about {economyMeta.name} Economy
          </Link>
        </Button>
      </div>
    </>
  );
};

export default Explorer;
