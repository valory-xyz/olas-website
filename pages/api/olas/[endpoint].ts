import { OLAS_API_URL } from 'common-util/constants';
import { handleOlasApiRequest } from 'common-util/olas-api';

export default async function handler(req, res) {
  const { status, body } = await handleOlasApiRequest({
    baseUrl: OLAS_API_URL,
    endpoint: req.query.endpoint,
    fetch,
  });
  res.status(status).json(body);
}
