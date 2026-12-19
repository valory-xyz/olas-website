import { OLAS_API_URL } from 'common-util/constants';
import { getOlasApiUrl } from 'common-util/olas-api';

export default async function handler(req, res) {
  const url = getOlasApiUrl(OLAS_API_URL, req.query.endpoint);
  if (!url) {
    res.status(404).json({ error: 'Not found' });
    return;
  }

  try {
    const response = await fetch(url);
    const result = await response.json();

    res.status(200).json({ data: result.data });
  } catch (error) {
    console.error('Error fetching olas data:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
