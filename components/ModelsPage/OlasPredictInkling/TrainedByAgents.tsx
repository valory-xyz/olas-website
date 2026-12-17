import Link from 'next/link';

import { TEXT_SMALL_CLASS } from 'common-util/classes';
import SectionWrapper from 'components/Layout/SectionWrapper';
import { ARTICLE_URL } from 'components/ModelsPage/OlasPredictInkling/constants';
import { Steps } from 'components/ModelsPage/OlasPredictQwen/RunItYourself';
import { Button } from 'components/ui/button';

const STEPS = [
  { label: 'Olas agents forecast', icon: '/images/models-page/step-forecast.svg' },
  { label: 'Markets resolve', icon: '/images/models-page/step-resolve.svg' },
  { label: 'The model learns', icon: '/images/models-page/model-logo-inkling-2-small.png' },
];

/** Closes the page where the other models have "Run it yourself": these weights are not published. */
export const TrainedByAgents = () => (
  <SectionWrapper
    id="training"
    backgroundType="NONE"
    customClasses="border-y border-slate-200 px-6 py-10 lg:px-0"
    customStyle={{
      background: 'linear-gradient(160deg, #ead5fb 0%, #f7eefc 30%, #ffffff 60%)',
    }}
  >
    {/* Copy left, steps right, pushed to opposite ends of the column. */}
    <div className="mx-auto flex max-w-[872px] flex-col gap-10 lg:flex-row lg:items-center lg:justify-between">
      <div className="max-w-md">
        <h2 className="mb-4 text-balance text-[32px] font-semibold leading-10 text-black">
          Trained on the work of Olas agents
        </h2>
        <p className={`${TEXT_SMALL_CLASS} text-pretty mb-3`}>
          Olas agents requested forecasts on 1,520 prediction markets. When those markets resolved,
          the real outcomes became training data for a model that specializes in forecasting.
        </p>
        <p className={`${TEXT_SMALL_CLASS} text-pretty mb-8`}>
          The model is built on Inkling 2 Small by Thinking Machines Lab and was trained through the
          lab&apos;s Tinker API. Its weights aren&apos;t published.
        </p>
        {/* Centred while the columns are stacked, left-aligned once they sit side by side. */}
        <div className="flex justify-center lg:justify-start">
          <Button variant="default" size="lg" asChild>
            <Link href={ARTICLE_URL}>Read the Announcement</Link>
          </Button>
        </div>
      </div>

      <Steps steps={STEPS} />
    </div>
  </SectionWrapper>
);
