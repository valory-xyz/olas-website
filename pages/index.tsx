import type { OtherMetricsData } from 'common-util/api/other-metrics';
import {
  OLAS_BURN_CHECKPOINT,
  OLAS_BURNED_SOURCE,
  isResumableBurnValue,
} from 'common-util/api/other-metrics/olas-burned-math';
import { REVALIDATE_DURATION, isHeroFeatureActive } from 'common-util/constants';
import { createStaleStatus } from 'common-util/graphql/metric-utils';
import { getSnapshot, loadSnapshot } from 'common-util/snapshot-storage';
import { AgentsWorkingTogether } from 'components/HomepageSection/AgentsWorkingTogether';
import Hero from 'components/HomepageSection/Hero';
import Media from 'components/HomepageSection/Media';
import { OwnYourAgent } from 'components/HomepageSection/OwnYourAgent';
import { PowersAiAgentEconomies } from 'components/HomepageSection/PowersAiAgentEconomies';
import { PropelledBy } from 'components/HomepageSection/PropelledBy';
import PageWrapper from 'components/Layout/PageWrapper';
import Meta from 'components/Meta';
import { useRouter } from 'next/router';
import { useEffect } from 'react';

export default function Home({
  metrics,
  protocolMetrics,
  snapshotTimestamp,
  protocolSnapshotTimestamp,
  olasBurnedWei,
  showHeroFeature,
}) {
  const router = useRouter();

  useEffect(() => {
    if (window.location.hash === '#get-involved') {
      router.replace('/olas-token#choose-your-role');
    }
  }, [router]);

  return (
    <PageWrapper>
      <Meta ogPath="" />
      <Hero showFeature={showHeroFeature} />
      <OwnYourAgent />
      <AgentsWorkingTogether />
      <PowersAiAgentEconomies
        metrics={metrics}
        protocolMetrics={protocolMetrics}
        snapshotTimestamp={snapshotTimestamp}
        protocolSnapshotTimestamp={protocolSnapshotTimestamp}
        olasBurnedWei={olasBurnedWei}
      />
      <PropelledBy />
      <Media />
    </PageWrapper>
  );
}

export const getStaticProps = async () => {
  // `loadSnapshot` for `other`: the burn tile needs to tell a failed read from a snapshot
  // that holds no burn total yet.
  const [metricsSnapshot, otherResult] = await Promise.all([
    getSnapshot({ category: 'main' }),
    loadSnapshot({ category: 'other' }),
  ]);
  const otherSnapshot = otherResult.outcome === 'found' ? otherResult.snapshot : null;

  const metrics = metricsSnapshot?.data ?? null;
  const otherData = (otherSnapshot?.data as OtherMetricsData | null) ?? null;
  // Only the protocol slice and the burn total — the rest of the 'other' snapshot
  // (tokenomics series, holders) would bloat the page JSON for nothing.
  const protocolMetrics = otherData?.protocol ?? null;

  // Only the total reaches the page. Until a run has stored a usable one (the first
  // refresh after deployment), the verified checkpoint stands in, flagged as lagging: a
  // lower bound rather than a blank tile. A snapshot that could not be read gets no
  // stand-in: a later total may already be published, and the checkpoint would show less.
  const olasBurned = otherData?.olasBurned;
  const checkpointStatus = createStaleStatus({
    indexingErrors: [],
    fetchErrors: [],
    laggingSubgraphs: [OLAS_BURNED_SOURCE],
  });
  let olasBurnedWei = null;
  if (otherResult.outcome !== 'error') {
    olasBurnedWei = isResumableBurnValue(olasBurned?.value)
      ? { value: olasBurned.value.totalWei, status: olasBurned.status ?? checkpointStatus }
      : { value: OLAS_BURN_CHECKPOINT.totalWei, status: checkpointStatus };
  }

  return {
    props: {
      metrics,
      protocolMetrics,
      // Fallback "as of" for metrics whose source is lagging: `status.lastValidAt`
      // is null in that case, but the snapshot itself is still dated.
      snapshotTimestamp: metricsSnapshot?.timestamp ?? null,
      // PoL metrics and the burn total come from the `other` snapshot, which refreshes
      // on its own cadence.
      protocolSnapshotTimestamp: otherSnapshot?.timestamp ?? null,
      olasBurnedWei,
      // Resolved here, not at render: deciding on the client would let the
      // boundary fall between server and browser and cause a hydration
      // mismatch. ISR picks the expiry up within REVALIDATE_DURATION.
      showHeroFeature: isHeroFeatureActive(),
    },
    revalidate: REVALIDATE_DURATION,
  };
};
