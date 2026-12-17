/**
 * Netlify Function: server-side proxy to the Demeter Cardano Preview API.
 *
 * The frontend calls relative URLs like /api/blocks/latest. netlify.toml
 * rewrites /api/* to this function, which attaches the DEMETER_API_KEY
 * (set in Netlify environment variables) as the `project_id` header.
 * The key never reaches the browser.
 *
 * Keep the allowlist in sync with the Vite dev middleware in vite.config.ts.
 */

const DEFAULT_DEMETER_BASE_URL =
  'https://cardano-preview.blockfrost-m1.dmtr.host/api/v0';

/** Exact endpoints the proxy is allowed to forward. Everything else 404s. */
const ALLOWED_PATHS = new Set([
  'blocks/latest',
  'blocks/latest/txs',
  'epochs/latest',
  'epochs/latest/parameters',
  'network',
  'health',
  'genesis',
  'pools',
  'pools/extended',
]);

/** Parameterised read-only endpoints (detail views). Strict shapes only:
 *  hashes are 64-hex, bech32 ids use the testnet prefixes, asset units are
 *  policy-id + asset-name hex. Everything else 404s. */
const ALLOWED_PATTERNS = [
  /^blocks\/[0-9a-f]{64}$/,
  /^blocks\/[0-9a-f]{64}\/txs$/,
  /^blocks\/\d{1,10}$/,
  /^epochs\/\d{1,6}$/,
  /^epochs\/\d{1,6}\/blocks$/,
  /^epochs\/\d{1,6}\/parameters$/,
  /^txs\/[0-9a-f]{64}$/,
  /^txs\/[0-9a-f]{64}\/(utxos|metadata)$/,
  /^addresses\/addr_test1[0-9a-z]{20,140}$/,
  /^addresses\/addr_test1[0-9a-z]{20,140}\/(utxos|transactions)$/,
  /^accounts\/stake_test1[0-9a-z]{20,90}$/,
  /^accounts\/stake_test1[0-9a-z]{20,90}\/(rewards|addresses|delegations)$/,
  /^pools\/pool1[0-9a-z]{20,90}$/,
  /^pools\/pool1[0-9a-z]{20,90}\/(metadata|blocks|history|delegators)$/,
  /^assets\/[0-9a-f]{56,140}$/,
  /^assets\/[0-9a-f]{56,140}\/addresses$/,
];

/** Query params forwarded upstream (pagination only, values sanitised). */
const ALLOWED_QUERY = new Set(['count', 'page', 'order']);

function isAllowed(path: string): boolean {
  return (
    ALLOWED_PATHS.has(path) || ALLOWED_PATTERNS.some((re) => re.test(path))
  );
}

function sanitisedQuery(
  params: Record<string, string> | undefined,
): string {
  if (!params) return '';
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (!ALLOWED_QUERY.has(key)) continue;
    if (key === 'order' && value !== 'asc' && value !== 'desc') continue;
    if (key !== 'order' && !/^\d{1,3}$/.test(value)) continue;
    out.set(key, value);
  }
  const qs = out.toString();
  return qs ? `?${qs}` : '';
}

interface FunctionEvent {
  path: string;
  httpMethod: string;
  queryStringParameters?: Record<string, string>;
}

interface FunctionResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function jsonResponse(statusCode: number, payload: unknown): FunctionResponse {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
}

export async function handler(event: FunctionEvent): Promise<FunctionResponse> {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed' });
  }

  // event.path looks like /.netlify/functions/api/blocks/latest
  // (or /api/blocks/latest depending on the redirect). Take everything
  // after the last "/api/" segment.
  const marker = '/api/';
  const idx = event.path.lastIndexOf(marker);
  const path = idx >= 0 ? event.path.slice(idx + marker.length) : '';

  if (!isAllowed(path)) {
    return jsonResponse(404, { error: `Unknown API endpoint: /api/${path}` });
  }

  // Accept both the spec name and Cori's existing Netlify env names.
  const apiKey =
    process.env.DEMETER_API_KEY || process.env.DEMETER_BLOCKFROST_KEY_PREVIEW;
  if (!apiKey) {
    return jsonResponse(500, {
      error:
        'DEMETER_API_KEY is not configured. Set it in Netlify: Site settings -> Environment variables.',
    });
  }
  const baseUrl = (
    process.env.DEMETER_BLOCKFROST_URL_PREVIEW || DEFAULT_DEMETER_BASE_URL
  ).replace(/\/+$/, '');

  try {
    const upstream = await fetch(
      `${baseUrl}/${path}${sanitisedQuery(event.queryStringParameters)}`,
      { headers: { project_id: apiKey, Accept: 'application/json' } },
    );
    const body = await upstream.text();
    return {
      statusCode: upstream.status,
      headers: {
        'Content-Type':
          upstream.headers.get('content-type') ?? 'application/json',
      },
      body,
    };
  } catch (err) {
    return jsonResponse(502, {
      error: `Failed to reach Demeter API: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
  }
}
