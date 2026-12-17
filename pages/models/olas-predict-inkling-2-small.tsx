import PageWrapper from 'components/Layout/PageWrapper';
import Meta from 'components/Meta';
import { ExampleForecasts } from 'components/ModelsPage/OlasPredictInkling/ExampleForecasts';
import { ForecastingResults } from 'components/ModelsPage/OlasPredictInkling/ForecastingResults';
import { Hero } from 'components/ModelsPage/OlasPredictInkling/Hero';
import { StatsStrip } from 'components/ModelsPage/OlasPredictInkling/StatsStrip';
import { TrainedByAgents } from 'components/ModelsPage/OlasPredictInkling/TrainedByAgents';

const OlasPredictInklingPage = () => (
  <PageWrapper>
    <Meta
      pageTitle="Predict-Inkling-2-Small"
      description="An AI model trained to estimate the probability of real-world events. See how its forecasts compare with GPT-6.1 Sol."
    />
    <Hero />
    <StatsStrip />
    <ForecastingResults />
    <ExampleForecasts />
    <TrainedByAgents />
  </PageWrapper>
);

export default OlasPredictInklingPage;
