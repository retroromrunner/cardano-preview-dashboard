/**
 * Netlify Function: server-side proxy to the Demeter Cardano Preview API.
 *
 * The frontend calls relative URLs like /api/blocks/latest. netlify.toml
 * rewrites /api/* to this function, which attaches the DEMETER_API_KEY
 * (set in Netlify environment variables) as the `project_id` header.
 * The key never reaches the browser.
 */

const DEFAULT_DEMETER_BASE_URL =
  'https://cardano-preview.blockfrost-m1.dmtr.host/api/v0';

/** Endpoints the proxy is allowed to forward. Everything else 404s. */
const ALLOWED_PATHS = new Set([
  'blocks/latest',
  'epochs/latest',
  'epochs/latest/parameters',
]);

interface FunctionEvent {
  path: string;
  httpMethod: string;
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

  if (!ALLOWED_PATHS.has(path)) {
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
    const upstream = await fetch(`${baseUrl}/${path}`, {
      headers: { project_id: apiKey, Accept: 'application/json' },
    });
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
