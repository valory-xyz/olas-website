import { fetchAllAgentEconomiesMetrics } from 'common-util/api/agent-economies';
import { requireCronAuth } from 'common-util/cron-auth';
import { saveSnapshot } from 'common-util/snapshot-storage';
import { NextApiRequest, NextApiResponse } from 'next';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireCronAuth(req, res)) return;

  try {
    const metrics = await fetchAllAgentEconomiesMetrics();

    if (!metrics) {
      throw new Error('No agent economies metrics returned');
    }

    const url = await saveSnapshot({
      category: 'agent-economies',
      data: metrics,
    });

    return res.status(200).json({
      success: true,
      generatedAt: new Date().toISOString(),
      url,
      metrics,
    });
  } catch (error) {
    console.error('Error refreshing agent economies metrics:', error);
    return res.status(500).json({ success: false, error: (error as Error).message });
  }
}
