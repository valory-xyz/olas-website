/** Upstream OLAS API endpoints the /api/olas proxy may forward to. */
const OLAS_API_ENDPOINTS = ['total_supply', 'circulating_supply'] as const;

/** The upstream URL for a listed endpoint, or `null` for any other value. */
export const getOlasApiUrl = (baseUrl: string, endpoint: unknown): string | null => {
  const listed = OLAS_API_ENDPOINTS.find((allowed) => allowed === endpoint);
  return listed ? `${baseUrl}/${listed}` : null;
};

type OlasApiFetch = (url: string) => Promise<{ json: () => Promise<{ data?: unknown }> }>;

type OlasApiResponse =
  | { status: 200; body: { data: unknown } }
  | { status: 404 | 500; body: { error: string } };

export const handleOlasApiRequest = async ({
  baseUrl,
  endpoint,
  fetch,
}: {
  baseUrl: string;
  endpoint: unknown;
  fetch: OlasApiFetch;
}): Promise<OlasApiResponse> => {
  const url = getOlasApiUrl(baseUrl, endpoint);
  if (!url) return { status: 404, body: { error: 'Not found' } };

  try {
    const response = await fetch(url);
    const result = await response.json();
    return { status: 200, body: { data: result.data } };
  } catch (error) {
    console.error('Error fetching olas data:', error);
    return { status: 500, body: { error: 'Internal server error' } };
  }
};
