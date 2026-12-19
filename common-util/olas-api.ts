/** Upstream OLAS API endpoints the /api/olas proxy may forward to. */
const OLAS_API_ENDPOINTS = ['total_supply', 'circulating_supply'] as const;

/** The upstream URL for a listed endpoint, or `null` for any other value. */
export const getOlasApiUrl = (baseUrl: string, endpoint: unknown): string | null => {
  const listed = OLAS_API_ENDPOINTS.find((allowed) => allowed === endpoint);
  return listed ? `${baseUrl}/${listed}` : null;
};
