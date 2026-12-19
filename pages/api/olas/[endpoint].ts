import { resolveOlasApiEndpoint } from 'common-util/olas-api';
import { OLAS_API_URL } from 'common-util/constants';

export default async function handler(req, res) {
  const endpoint = resolveOlasApiEndpoint(req.query.endpoint);
  if (!endpoint) {
    res.status(404).json({ error: 'Not found' });
    return;
  }

  try {
    const response = await fetch(`${OLAS_API_URL}/${endpoint}`);
    const result = await response.json();

    res.status(200).json({ data: result.data });
  } catch (error) {
    console.error('Error fetching olas data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
