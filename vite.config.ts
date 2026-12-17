import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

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

function sanitisedQuery(search: string): string {
  const params = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (!ALLOWED_QUERY.has(key)) continue;
    if (key === 'order' && value !== 'asc' && value !== 'desc') continue;
    if (key !== 'order' && !/^\d{1,3}$/.test(value)) continue;
    out.set(key, value);
  }
  const qs = out.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Local-dev equivalent of the Netlify Function in netlify/functions/api.ts.
 * Intercepts /api/* on the Vite dev server and proxies to Demeter with the
 * DEMETER_API_KEY from .env attached server-side, so `npm run dev` works
 * standalone and the key never reaches the browser.
 * Keep the allowlist in sync with netlify/functions/api.ts.
 */
function demeterProxyPlugin(
  apiKey: string | undefined,
  baseUrl: string,
): Plugin {
  return {
    name: 'demeter-api-proxy',
    configureServer(server) {
      server.middlewares.use('/api', (req, res, next) => {
        const [rawPath, search = ''] = (req.url ?? '').split('?');
        const path = rawPath.replace(/^\//, '');

        if (!isAllowed(path)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: `Unknown API endpoint: /api/${path}` }));
          return;
        }

        if (!apiKey) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error:
                'DEMETER_API_KEY is not set. Copy .env.example to .env and add your Demeter API key, then restart the dev server.',
            }),
          );
          return;
        }

        fetch(`${baseUrl}/${path}${sanitisedQuery(search)}`, {
          headers: { project_id: apiKey, Accept: 'application/json' },
        })
          .then(async (upstream) => {
            const body = await upstream.text();
            res.statusCode = upstream.status;
            res.setHeader(
              'Content-Type',
              upstream.headers.get('content-type') ?? 'application/json',
            );
            res.end(body);
          })
          .catch((err: unknown) => {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: `Failed to reach Demeter API: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              }),
            );
          });

        // Handled above; do not fall through to Vite's SPA fallback.
        void next;
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Empty prefix: load all env vars (including DEMETER_API_KEY) for use in
  // this config file only. They are NOT injected into the frontend bundle
  // unless prefixed with VITE_.
  const env = loadEnv(mode, process.cwd(), '');

  // Accept both the spec name and Cori's existing Netlify env names.
  const apiKey = env.DEMETER_API_KEY || env.DEMETER_BLOCKFROST_KEY_PREVIEW;
  const baseUrl = (
    env.DEMETER_BLOCKFROST_URL_PREVIEW || DEFAULT_DEMETER_BASE_URL
  ).replace(/\/+$/, '');

  return {
    plugins: [react(), demeterProxyPlugin(apiKey, baseUrl)],
  };
});
