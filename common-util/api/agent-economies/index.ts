import { fetchBabyDegenMetrics } from './babydegen';
import { fetchConnectMetrics } from './connect';
import { fetchMechMetrics } from './mech';
import { fetchMechFeeMetrics } from './mech-fees';

export type AgentEconomiesMetricsData = {
  babyDegen: Awaited<ReturnType<typeof fetchBabyDegenMetrics>>;
  connect: Awaited<ReturnType<typeof fetchConnectMetrics>>;
  mech: Awaited<ReturnType<typeof fetchMechMetrics>>;
  mechFees: Awaited<ReturnType<typeof fetchMechFeeMetrics>>;
};

export type AgentEconomiesSnapshot = {
  data: AgentEconomiesMetricsData;
  timestamp: number;
};

export const fetchAllAgentEconomiesMetrics = async (): Promise<AgentEconomiesSnapshot> => {
  const [babyDegen, connect, mech, mechFees] = await Promise.all([
    fetchBabyDegenMetrics(),
    fetchConnectMetrics(),
    fetchMechMetrics(),
    fetchMechFeeMetrics(),
  ]);

  return {
    data: {
      babyDegen,
      connect,
      mech,
      mechFees,
    },
    timestamp: Date.now(),
  };
};
