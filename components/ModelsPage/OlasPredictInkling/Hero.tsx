import Link from 'next/link';

import { ARTICLE_URL, MODEL_NAME } from 'components/ModelsPage/OlasPredictInkling/constants';
import { ModelIllustration } from 'components/ModelsPage/OlasPredictInkling/ModelIllustration';
import { Button } from 'components/ui/button';

export const Hero = () => (
  <section
    className="border-b border-slate-200 px-6 py-10 lg:px-12"
    style={{
      // The Qwen3.8-27B page's two washes, in this model's coral.
      background: [
        'radial-gradient(ellipse at 100% 100%, #fff0ea 0%, rgba(255, 255, 255, 0) 45%)',
        'linear-gradient(135deg, #ffdcd6 0%, #fff0ec 28%, #ffffff 55%, #ffffff 100%)',
      ].join(', '),
    }}
  >
    <div className="mx-auto grid max-w-screen-xl items-center gap-12 lg:grid-cols-2 lg:gap-8">
      <div className="max-w-xl">
        <p className="text-slate-500 mb-2 text-base font-semibold">{MODEL_NAME}</p>
        <h1 className="mb-5 text-balance text-4xl font-semibold leading-[1.15] tracking-tight text-black sm:text-5xl">
          A specialized model that forecasts close to GPT-6.1 Sol
        </h1>
        <p className="mb-6 text-base leading-7 text-slate-600">
          {MODEL_NAME} is an AI model trained to estimate the probability of real-world events. On
          594 prediction markets, the model reached 74.5% balanced accuracy, compared with 74.3% for{' '}
          <span className="whitespace-nowrap">GPT-6.1 Sol</span>.
        </p>
        {/* Centred while the columns are stacked, left-aligned once they sit side by side. */}
        <div className="flex justify-center lg:justify-start">
          <Button variant="default" size="lg" asChild>
            <Link href={ARTICLE_URL}>Read the Announcement</Link>
          </Button>
        </div>
      </div>
      <ModelIllustration />
    </div>
  </section>
);
