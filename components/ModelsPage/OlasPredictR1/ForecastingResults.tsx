import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { SECTION_BOX_CLASS } from 'common-util/classes';
import SectionWrapper from 'components/Layout/SectionWrapper';
import results from 'data/olasPredictR1Results.json';
import { cn } from 'lib/utils';

/**
 * Six-week evaluation of Olas-Predict-R1-14B against its base model, an unreleased
 * research variant and GPT-4.1: headline accuracy / Brier error per model, and both
 * metrics over time as markets resolved. Rendered as inline SVG from
 * `data/olasPredictR1Results.json` (the time series there were digitised from the
 * evaluation figure, so they are approximate; the headline bars are exact).
 */

type Metric = 'accuracy' | 'brier';
type ModelId = 'base' | 'research' | 'olas' | 'inkling' | 'gpt';
/** `[ISO date, value, lower CI, upper CI]`. */
type Point = [string, number, number, number];

const INK = '#101114';
const SECONDARY = '#606f85';
const GRID = '#dfe5ee';

const SERIES_COLOR: Record<ModelId, string> = {
  base: '#929aa8',
  research: '#82b1e6',
  olas: '#7e22ce',
  inkling: '#f0525a',
  gpt: '#179d78',
};
/** Names printed in their model's colour; coral text is darker than its bar to stay readable. */
const NAME_COLOR: Partial<Record<ModelId, string>> = {
  olas: SERIES_COLOR.olas,
  inkling: '#c2364a',
};
// Reference models are dashed so the four lines are told apart by more than colour.
const DASHED: ReadonlySet<ModelId> = new Set(['base', 'gpt']);

const METRIC: Record<
  Metric,
  {
    title: string;
    hint: string;
    /** y-domain of the time chart. */
    domain: [number, number];
    /** x-domain of the bar chart. */
    barDomain: [number, number];
    barTicks: number[];
    /** Sparser ticks for the narrow bar layout, where the full set collides. */
    narrowBarTicks: number[];
    lineTicks: number[];
    format: (v: number) => string;
  }
> = {
  accuracy: {
    title: 'Accuracy',
    hint: 'Higher is better',
    domain: [58.5, 80.5],
    barDomain: [60, 80],
    barTicks: [60, 65, 70, 75, 80],
    narrowBarTicks: [60, 65, 70, 75, 80],
    lineTicks: [60, 65, 70, 75, 80],
    format: (v) => `${v.toFixed(1)}%`,
  },
  brier: {
    title: 'Brier forecast error',
    hint: 'Lower is better',
    domain: [0.154, 0.29],
    barDomain: [0, 0.3],
    barTicks: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3],
    narrowBarTicks: [0, 0.1, 0.2, 0.3],
    lineTicks: [0.16, 0.18, 0.2, 0.22, 0.24, 0.26, 0.28],
    format: (v) => v.toFixed(4),
  },
};

const DATE_TICKS = ['2026-07-27', '2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24'];

const formatTick = (metric: Metric, v: number) => (metric === 'accuracy' ? `${v}%` : v.toFixed(2));

/** Everything a bar chart draws, so another model page can render its own numbers. */
export type BarChartSpec = {
  title: string;
  hint: string;
  /** x-domain of the bars. */
  domain: [number, number];
  ticks: number[];
  /** Sparser ticks for the narrow layout, where the full set collides. */
  narrowTicks: number[];
  format: (v: number) => string;
  formatTick: (v: number) => string;
  /** Width of the name column beside the bars; widen it for a longer model name. */
  labelColumn?: number;
  /** `id` picks the bar colour from `SERIES_COLOR`; anything else is grey. */
  models: { id: string; name: string; description: string; value: number }[];
};

const barSpec = (metric: Metric): BarChartSpec => ({
  title: METRIC[metric].title,
  hint: METRIC[metric].hint,
  domain: METRIC[metric].barDomain,
  ticks: METRIC[metric].barTicks,
  narrowTicks: METRIC[metric].narrowBarTicks,
  format: METRIC[metric].format,
  formatTick: (v) => formatTick(metric, v),
  models: results.models.map((model) => ({ ...model, value: model[metric] })),
});

const modelOf = (id: ModelId) => results.models.find((m) => m.id === id);

/** Width of the element, tracked through resizes; 0 until measured on the client. */
const useContainerWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

/** Narrowest plot (bars plus value column) that still fits the full set of ticks. */
const MIN_PLOT_WIDTH = 224;
const DEFAULT_LABEL_COLUMN = 176;

/**
 * One bar per model. Below 400px the name sits above its bar instead of beside it. A wider
 * label column can leave the plot short of room for every tick; the sparser set is used then,
 * and the layout with its grid lines stays.
 */
const BarChart = ({ spec, width }: { spec: BarChartSpec; width: number }) => {
  const { domain, format, title, hint, models } = spec;
  const narrow = width < 400;
  const labelColumn = narrow ? 0 : (spec.labelColumn ?? DEFAULT_LABEL_COLUMN);
  const ticks = narrow || width - labelColumn < MIN_PLOT_WIDTH ? spec.narrowTicks : spec.ticks;
  const rowHeight = narrow ? 74 : 52;
  const plotHeight = models.length * rowHeight;
  const [min, max] = domain;
  const x = (v: number) => labelColumn + ((v - min) / (max - min)) * (width - labelColumn - 68);

  return (
    <svg
      viewBox={`0 0 ${width} ${plotHeight + 28}`}
      className="block h-auto w-full overflow-visible"
      role="img"
      aria-label={`${title}. ${hint}.`}
      style={{ fontVariantNumeric: 'tabular-nums' }}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          {!narrow && <line x1={x(tick)} y1={0} x2={x(tick)} y2={plotHeight} stroke={GRID} />}
          <text
            x={x(tick)}
            y={plotHeight + 18}
            fill={SECONDARY}
            fontSize={12}
            textAnchor={tick === min && narrow ? 'start' : 'middle'}
          >
            {spec.formatTick(tick)}
          </text>
        </g>
      ))}
      {models.map((model, i) => {
        const top = i * rowHeight;
        const barY = top + (narrow ? 42 : 13);
        const { value } = model;
        return (
          <g key={model.id} aria-label={`${model.name}, ${model.description}: ${format(value)}`}>
            <title>{`${model.name}: ${format(value)}`}</title>
            <text
              x={0}
              y={top + 19}
              fontSize={14}
              fontWeight={600}
              fill={NAME_COLOR[model.id as ModelId] ?? INK}
            >
              {model.name}
            </text>
            <text x={0} y={top + 36} fontSize={12} fill={SECONDARY}>
              {model.description}
            </text>
            <rect
              x={labelColumn}
              y={barY}
              width={Math.max(0, x(value) - labelColumn)}
              height={24}
              rx={2}
              fill={SERIES_COLOR[model.id as ModelId] ?? SERIES_COLOR.base}
            />
            <text
              x={width}
              y={barY + 17}
              fontSize={14}
              fontWeight={600}
              fill={INK}
              textAnchor="end"
            >
              {format(value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const LEFT = 44;
const RIGHT = 14;
const TOP = 10;
const PLOT_HEIGHT = 202;
const LINE_HEIGHT = 242;

/** Every model's metric as markets resolved, with a shaded 95% confidence band. */
const TimeChart = ({ metric, width }: { metric: Metric; width: number }) => {
  const { domain, lineTicks, title, hint } = METRIC[metric];
  const series = results.series[metric] as { modelId: ModelId; points: Point[] }[];

  const { tMin, tMax } = useMemo(() => {
    const times = series.flatMap((s) => s.points.map((p) => Date.parse(p[0])));
    return { tMin: Math.min(...times), tMax: Math.max(...times) };
  }, [series]);

  const x = (date: string) =>
    LEFT + ((Date.parse(date) - tMin) / (tMax - tMin)) * (width - LEFT - RIGHT);
  const y = (v: number) => TOP + ((domain[1] - v) / (domain[1] - domain[0])) * PLOT_HEIGHT;

  return (
    <svg
      viewBox={`0 0 ${width} ${LINE_HEIGHT}`}
      className="block h-auto w-full overflow-visible"
      role="img"
      aria-label={`${title} over time. ${hint}.`}
      style={{ fontVariantNumeric: 'tabular-nums' }}
    >
      <desc>
        Markets scored as they resolve, from the 200th market. Shaded: 95% confidence interval.
      </desc>
      {lineTicks.map((tick) => (
        <g key={tick}>
          <line x1={LEFT} y1={y(tick)} x2={width - RIGHT} y2={y(tick)} stroke={GRID} />
          <text x={LEFT - 9} y={y(tick) + 4} fill={SECONDARY} fontSize={12} textAnchor="end">
            {formatTick(metric, tick)}
          </text>
        </g>
      ))}
      {DATE_TICKS.map((date) => (
        <text
          key={date}
          x={x(date)}
          y={235}
          fill={SECONDARY}
          fontSize={width < 320 ? 11 : 12}
          textAnchor="middle"
        >
          {dayjs(date).format('MMM D')}
        </text>
      ))}
      {series.map(({ modelId, points }) => {
        const upper = points.map((p) => `${x(p[0]).toFixed(3)},${y(p[3]).toFixed(3)}`);
        const lower = [...points]
          .reverse()
          .map((p) => `${x(p[0]).toFixed(3)},${y(p[2]).toFixed(3)}`);
        return (
          <path
            key={modelId}
            d={`M${upper.join('L')}L${lower.join('L')}Z`}
            fill={SERIES_COLOR[modelId]}
            opacity={0.1}
          />
        );
      })}
      {series.map(({ modelId, points }) => (
        <path
          key={modelId}
          d={points
            .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p[0]).toFixed(3)},${y(p[1]).toFixed(3)}`)
            .join('')}
          fill="none"
          stroke={SERIES_COLOR[modelId]}
          strokeWidth={modelId === 'olas' ? 3 : 2}
          strokeLinejoin="round"
          strokeLinecap="round"
          strokeDasharray={DASHED.has(modelId) ? '7 5' : undefined}
        />
      ))}
    </svg>
  );
};

const Legend = ({ metric }: { metric: Metric }) => (
  <ul className="grid grid-cols-1 gap-x-4 gap-y-0.5 px-4 pt-3.5 sm:grid-cols-2 sm:gap-y-2 lg:grid-cols-1 lg:gap-y-0.5 xl:grid-cols-2 xl:gap-y-2">
    {results.models.map((model) => {
      const id = model.id as ModelId;
      return (
        <li
          key={id}
          className="flex items-center gap-2 whitespace-nowrap text-sm leading-[22px] text-[#4d596a]"
        >
          <span
            aria-hidden
            className={cn(
              'w-4 shrink-0',
              DASHED.has(id) ? 'border-t-[3px] border-dashed' : 'h-[3px] rounded-sm'
            )}
            style={
              DASHED.has(id) ? { borderColor: SERIES_COLOR[id] } : { background: SERIES_COLOR[id] }
            }
          />
          <span>{model.name}</span>
          <strong
            className="ml-auto font-semibold text-[#101114]"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {METRIC[metric].format(model[metric])}
          </strong>
        </li>
      );
    })}
  </ul>
);

const ChartFrame = ({
  heading,
  hint,
  legend = null,
  children,
}: {
  heading: string;
  hint: string;
  legend?: ReactNode;
  /** Draws the chart at the measured width. */
  children: (width: number) => ReactNode;
}) => {
  const { ref, width } = useContainerWidth();
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-[#dfe5ee] bg-white">
      <header className="border-b border-[#dfe5ee] px-4 py-3.5">
        <h3 className="text-xl font-semibold leading-7 tracking-[-0.2px] text-[#101114]">
          {heading}
        </h3>
        <p className="mt-1 text-sm leading-5 text-[#4d596a]">{hint}</p>
      </header>
      {legend}
      {/* Bar cards share a row with the taller time-series cards; centring the plot fills
          the stretched height evenly instead of leaving it all below the bars. */}
      <div ref={ref} className="flex flex-1 flex-col justify-center p-4">
        {/* Charts lay out against the measured width, so nothing renders until we have it. */}
        {width > 0 && children(width)}
      </div>
    </article>
  );
};

export const BarChartCard = ({ spec }: { spec: BarChartSpec }) => (
  <ChartFrame heading={spec.title} hint={spec.hint}>
    {(width) => <BarChart spec={spec} width={width} />}
  </ChartFrame>
);

const ChartCard = ({ metric, kind }: { metric: Metric; kind: 'bar' | 'time' }) => {
  if (kind === 'bar') return <BarChartCard spec={barSpec(metric)} />;
  const { title, hint } = METRIC[metric];
  return (
    <ChartFrame heading={`${title} over time`} hint={hint} legend={<Legend metric={metric} />}>
      {(width) => <TimeChart metric={metric} width={width} />}
    </ChartFrame>
  );
};

export const ForecastingResults = () => {
  const olas = modelOf('olas');
  return (
    <SectionWrapper backgroundType="NONE" customClasses={`${SECTION_BOX_CLASS} bg-white`}>
      <div className="mx-auto max-w-[1248px]">
        <div className="mb-7 text-center">
          <h2 className="mb-3 text-[28px] font-semibold leading-9 tracking-[-0.56px] text-[#101114] md:text-4xl md:leading-[44px] md:tracking-[-0.72px]">
            Forecasting results
          </h2>
          <p className="text-base leading-6 text-[#4d596a]">
            {olas.name} achieved {olas.accuracy}% accuracy across{' '}
            {results.markets.toLocaleString('en-US')} prediction markets.
          </p>
        </div>
        {/* Row per metric on md+: headline bars on the left, the time series beside them. */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6">
          <ChartCard metric="accuracy" kind="bar" />
          <ChartCard metric="accuracy" kind="time" />
          <ChartCard metric="brier" kind="bar" />
          <ChartCard metric="brier" kind="time" />
        </div>
      </div>
    </SectionWrapper>
  );
};
