import type { Stat } from 'components/ModelsPage/OlasPredictR1/StatsStrip';
import { StatsStrip as StatsStripBase } from 'components/ModelsPage/OlasPredictR1/StatsStrip';

const STATS: Stat[] = [
  { value: '594B', label: 'Total parameters, 17B active at a time' },
  { value: '74.5%', label: 'Balanced accuracy on 594 prediction\u00a0markets' },
  {
    value: 'GPT-6.1 Sol',
    qualifier: 'on par',
    label: 'In balanced accuracy on the same markets',
  },
];

export const StatsStrip = () => <StatsStripBase stats={STATS} />;
