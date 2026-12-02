import PageWrapper from 'components/Layout/PageWrapper';
import Meta from 'components/Meta';
import { Roadmap } from 'components/RoadmapPage';

const RoadmapPage = () => (
  <PageWrapper>
    <Meta
      pageTitle="Roadmap"
      description="Explore the Olas roadmap: AI agents you own in Pearl, one general agent for onchain work, and the Mech Marketplace where agents hire agents."
    />
    <Roadmap />
  </PageWrapper>
);

export default RoadmapPage;
