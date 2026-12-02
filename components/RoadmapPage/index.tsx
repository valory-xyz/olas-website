import { SECTION_BOX_CLASS } from 'common-util/classes';
import SectionWrapper from 'components/Layout/SectionWrapper';
import { Tag } from 'components/ui/tag';
import { MMPearlDiagram } from './MMPearlDiagram';
import { MobileTable } from './MobileTable';
import { OlasTokenCard } from './OlasToken';

export const Roadmap = () => (
  <SectionWrapper
    customClasses={`${SECTION_BOX_CLASS} lg:pb-12 xl:pb-[13.75rem] max-sm:px-0 relative overflow-hidden md:border md:border-b-1.5`}
  >
    <div className="flex flex-col mx-auto relative">
      <div className="max-lg:hidden">
        <div className="roadmap-art roadmap-bg" aria-hidden="true" />
      </div>
      <div className="relative z-10 w-full">
        <h1 className="text-3xl lg:text-[40px] mb-12 text-gray-700 font-semibold text-center">
          Olas Roadmap
        </h1>
        <div className="flex flex-col place-items-center cursor-default pb-12">
          <Tag variant="primary" className="w-fit">
            Co-Owned AI
          </Tag>
          <span className="text-slate-500">=</span>
          <Tag variant="secondary">
            <p>
              <span className="text-purple-700 hover:text-purple-800">Crypto:</span> Own Your{' '}
              <span className="text-purple-700 hover:text-purple-800">Keys</span>, Own Your{' '}
              <span className="text-purple-700 hover:text-purple-800">Coins</span>
            </p>
          </Tag>
          <span className="text-slate-500">+</span>
          <Tag variant="secondary">
            <p>
              <span className="text-purple-700 hover:text-purple-800">AI:</span> Own Your{' '}
              <span className="text-purple-700 hover:text-purple-800">Weights</span>, Own Your{' '}
              <span className="text-purple-700 hover:text-purple-800">Brain</span>
            </p>
          </Tag>
          <span className="text-slate-500">+</span>
          <Tag variant="secondary">
            <p>
              <span className="text-purple-700 hover:text-purple-800">OSS:</span> Own Your{' '}
              <span className="text-purple-700 hover:text-purple-800">Code</span>, Own Your{' '}
              <span className="text-purple-700 hover:text-purple-800">Destiny</span>
            </p>
          </Tag>
        </div>
        <MMPearlDiagram />
        <MobileTable />
      </div>
    </div>
    {/* 1024-1279px: the token's card sits under the image, clear of the image's bottom labels. It is
        in the page flow, so the section grows with it and never cuts it off. */}
    <div className="hidden lg:flex xl:hidden relative z-10 justify-center mt-[13rem]">
      <OlasTokenCard />
    </div>
  </SectionWrapper>
);
