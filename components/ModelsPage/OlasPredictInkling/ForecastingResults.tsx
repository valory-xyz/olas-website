import { SECTION_BOX_CLASS } from 'common-util/classes';
import SectionWrapper from 'components/Layout/SectionWrapper';
import { MODEL_NAME } from 'components/ModelsPage/OlasPredictInkling/constants';
import type { BarChartSpec } from 'components/ModelsPage/OlasPredictR1/ForecastingResults';
import { BarChartCard } from 'components/ModelsPage/OlasPredictR1/ForecastingResults';
import results from 'data/olasPredictInkling2SmallResults.json';

/**
 * Evaluation of Olas-Predict-Inkling-2-Small against its base model, Olas-Predict-Qwen3.8-27B
 * and GPT-6.1 Sol on the same markets: balanced accuracy, Brier error, AUC and calibration
 * error per model, from `data/olasPredictInkling2SmallResults.json`. The values sit a few
 * points apart, so the first three axes start above zero. Each chart runs from the best model
 * to the worst.
 */

/** Room for the longest model name. */
const LABEL_COLUMN = 224;

/** Kept on one line when a hint wraps. */
const HIGHER = 'Higher\u00a0is\u00a0better';
const LOWER = 'Lower\u00a0is\u00a0better';

const ACCURACY: BarChartSpec = {
  title: 'Balanced accuracy',
  hint: `Correct predictions, YES and NO counted equally. ${HIGHER}`,
  domain: [60, 80],
  ticks: [60, 65, 70, 75, 80],
  narrowTicks: [60, 70, 80],
  format: (v) => `${v.toFixed(1)}%`,
  formatTick: (v) => `${v}%`,
  labelColumn: LABEL_COLUMN,
  models: results.models
    .map((model) => ({ ...model, value: model.accuracy }))
    .sort((a, b) => b.value - a.value),
};

const BRIER: BarChartSpec = {
  title: 'Brier forecast error',
  hint: `How far forecasts were from the outcomes. ${LOWER}`,
  domain: [0.1, 0.18],
  ticks: [0.1, 0.12, 0.14, 0.16, 0.18],
  narrowTicks: [0.1, 0.14, 0.18],
  format: (v) => v.toFixed(4),
  formatTick: (v) => v.toFixed(2),
  labelColumn: LABEL_COLUMN,
  models: results.models
    .map((model) => ({ ...model, value: model.brier }))
    .sort((a, b) => a.value - b.value),
};

const AUC: BarChartSpec = {
  title: 'Area under the curve (AUC)',
  hint: `How well YES markets are separated from NO. ${HIGHER}`,
  domain: [0.7, 0.9],
  ticks: [0.7, 0.75, 0.8, 0.85, 0.9],
  narrowTicks: [0.7, 0.8, 0.9],
  format: (v) => v.toFixed(4),
  formatTick: (v) => v.toFixed(2),
  labelColumn: LABEL_COLUMN,
  models: results.models
    .map((model) => ({ ...model, value: model.auc }))
    .sort((a, b) => b.value - a.value),
};

const ECE: BarChartSpec = {
  title: 'Calibration error (ECE)',
  hint: `Gap between stated confidence and outcomes. ${LOWER}`,
  domain: [0, 0.1],
  ticks: [0, 0.02, 0.04, 0.06, 0.08, 0.1],
  narrowTicks: [0, 0.05, 0.1],
  format: (v) => v.toFixed(4),
  formatTick: (v) => v.toFixed(2),
  labelColumn: LABEL_COLUMN,
  models: results.models
    .map((model) => ({ ...model, value: model.ece }))
    .sort((a, b) => a.value - b.value),
};

const CHARTS = [ACCURACY, BRIER, AUC, ECE];

const TEXT_CLASS = 'mx-auto max-w-[872px] text-balance text-base leading-6 text-[#4d596a]';

/** Model names, kept whole: their hyphens and spaces would let the browser split them. */
const NAME = <span className="whitespace-nowrap">{MODEL_NAME}</span>;
const QWEN = <span className="whitespace-nowrap">Olas-Predict-Qwen3.8-27B</span>;
const GPT = <span className="whitespace-nowrap">GPT-6.1 Sol</span>;

export const ForecastingResults = () => (
  <SectionWrapper backgroundType="NONE" customClasses={`${SECTION_BOX_CLASS} bg-white`}>
    <div className="mx-auto max-w-[1096px] lg:px-6 xl:px-0">
      <div className="mb-7 text-center">
        <h2 className="mb-3 text-[28px] font-semibold leading-9 tracking-[-0.56px] text-[#101114] md:text-4xl md:leading-[44px] md:tracking-[-0.72px]">
          Forecasting results
        </h2>
        <p className={TEXT_CLASS}>
          {NAME} was tested on {results.markets} prediction markets against {GPT}, {QWEN} and its
          own base model. Its accuracy was on par with {GPT}, and it had the lowest Brier forecast
          error and the highest AUC of the four. {QWEN}, the previous model in the series, was the
          most accurate and had the lowest calibration&nbsp;error.
        </p>
      </div>
      {/* The charts are drawn on the client as images, so their numbers are also given as
          text for screen readers and for the server-rendered page. */}
      <ul className="sr-only">
        {CHARTS.map((spec) => (
          <li key={spec.title}>
            {spec.title}:{' '}
            {spec.models.map((model) => `${model.name} ${spec.format(model.value)}`).join(', ')}.
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6">
        {CHARTS.map((spec) => (
          <BarChartCard key={spec.title} spec={spec} />
        ))}
      </div>
      <p className="mx-auto mt-6 max-w-[872px] text-pretty text-center text-sm leading-5 text-[#4d596a]">
        {QWEN} leads {NAME} in accuracy by more than this test&apos;s margin of error. In Brier
        forecast error and AUC, {NAME} leads by less than that margin. The figures on the {QWEN}{' '}
        page come from other markets and can&apos;t be compared with these.
      </p>
    </div>
  </SectionWrapper>
);
