# Cardano Preview Explorer

A live dashboard for the Cardano **Preview** test network, built with React,
Vite, TypeScript, and Axios. Data comes from the Demeter Cardano Preview API
(Blockfrost-compatible):

```
https://cardano-preview.blockfrost-m1.dmtr.host/api/v0
```

![Screenshot Cardano dashboard pools](docs/screenshots/pool-constellation-block-pulse.png)
Features:

- **Dashboard** — epoch progress, block cadence chart, recent blocks and
  transactions, supply/stake breakdown, protocol parameters, genesis info.
  Auto-refreshes every 30 seconds, supports manual refresh, prevents
  overlapping requests, and keeps showing the last good data if a refresh
  fails.
- **Universal search** — paste a block height, block or transaction hash,
  `addr_test1…` address, `stake_test1…` account, `pool1…` pool id, or
  native-asset unit and jump straight to its detail view.
- **Detail views** (hash-routed, shareable links) — block, transaction
  (inputs/outputs/metadata), address (balance, UTxOs, history), stake
  account (rewards, delegation), stake pool (history, delegators, blocks
  minted), native asset (holders, on-chain metadata), and epoch.
- **Stake pool leaderboard** — every Preview pool ranked by live stake,
  with ticker/name filter and saturation bars.
- **Pool Constellation (`#/network`)** — an immersive Three.js 3D galaxy of
  the top 240 pools by live stake. Orb size encodes live stake, colour
  encodes saturation, the core ring arc shows epoch progress, and every new
  block sends a shockwave through the galaxy, flares its slot-leader pool,
  and streams one particle per transaction to it. Drag to orbit, scroll or
  pinch to zoom, hover for pool stats, click a pool to open its detail
  page. The 3D code (and three.js) is lazy-loaded only when the view opens.

All data is real Preview network data from the Demeter API; every endpoint
was verified live before being added to the proxy allowlists.

## How the API key stays secret

The browser never sees the API key. The frontend calls relative `/api/*`
URLs, and a server-side proxy attaches `DEMETER_API_KEY` as the
`project_id` header:

- **Local dev:** a Vite dev-server middleware in `vite.config.ts` proxies
  `/api/*` to Demeter, reading the key from `.env`.
- **Netlify:** `netlify.toml` rewrites `/api/*` to the Netlify Function in
  `netlify/functions/api.ts`, which reads the key from Netlify environment
  variables.

Both proxies only forward an allowlist of read-only endpoints with strict
path patterns (hashes, bech32 ids, asset units); everything else 404s.

## Local development

Prerequisites: Node.js 18+ and a Demeter API key for Cardano Preview.

```bash
npm install
cp .env.example .env   # then edit .env and set your Demeter key
npm run dev
```

The key is read from `DEMETER_API_KEY`, falling back to
`DEMETER_BLOCKFROST_KEY_PREVIEW`. The base URL defaults to the Demeter
Preview endpoint and can be overridden with
`DEMETER_BLOCKFROST_URL_PREVIEW`.

Open the URL Vite prints (default http://localhost:5173).

Other scripts:

```bash
npm run typecheck   # tsc --noEmit
npm run build       # typecheck + production build into dist/
npm run preview     # preview the production build locally
```

Note: `npm run preview` serves the static build only — the `/api` proxy is a
dev-server middleware, so API calls will fail under `preview` unless you run
through Netlify (`netlify dev`) or use `npm run dev`.

## Deploying to Netlify

1. Push this repo to GitHub and connect it to Netlify (or use an existing
   linked site). `netlify.toml` already sets the build command
   (`npm run build`), publish directory (`dist`), functions directory, and
   the `/api/*` rewrite — no dashboard build settings needed.
2. In Netlify: **Site settings → Environment variables**, make sure your
   Demeter key is set as `DEMETER_API_KEY` (or
   `DEMETER_BLOCKFROST_KEY_PREVIEW` — the proxy accepts either, plus an
   optional `DEMETER_BLOCKFROST_URL_PREVIEW` base-URL override).
3. Trigger a deploy. The dashboard will fetch live Preview data through the
   function proxy.

## Project structure

```
├── index.html
├── netlify.toml                  # build settings + /api/* rewrite
├── netlify/functions/api.ts      # production API proxy (server-side key)
├── vite.config.ts                # dev-server API proxy middleware
├── .env.example                  # DEMETER_API_KEY template
└── src/
    ├── main.tsx
    ├── App.tsx                   # shell, search, hash routing
    ├── api.ts                    # Axios service layer + TS interfaces
    ├── router.ts                 # tiny hash router
    ├── format.ts                 # ADA / time / number formatting
    ├── components.tsx            # shared cards, copy buttons, links
    ├── views/
    │   ├── Home.tsx              # dashboard
    │   ├── Detail.tsx            # block/tx/address/stake/pool/asset/epoch
    │   └── Network3D.tsx         # 3D constellation view + HUD (lazy)
    ├── three/
    │   └── constellation.ts      # Three.js scene: galaxy, pulses, picking
    └── index.css                 # dark theme styling
```
