/**
 * The `OLAS_API_URL` endpoints that `pages/api/olas/[endpoint].ts` forwards to.
 * Anything else gets a 404 without reaching the upstream API.
 */
const OLAS_API_ENDPOINTS = ['total_supply', 'circulating_supply'] as const;

type OlasApiEndpoint = (typeof OLAS_API_ENDPOINTS)[number];

export const resolveOlasApiEndpoint = (endpoint: unknown): OlasApiEndpoint | null =>
  OLAS_API_ENDPOINTS.find((allowed) => allowed === endpoint) ?? null;
