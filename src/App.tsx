import { Suspense, lazy, useCallback, useState } from 'react';
import { resolveHashRoute } from './api';
import { navigate, useRoute } from './router';
import Home from './views/Home';
import {
  AddressView,
  AssetView,
  BlockView,
  EpochView,
  PoolsView,
  PoolView,
  StakeView,
  TxView,
} from './views/Detail';

// Lazy-loaded so three.js only downloads when the 3D view is opened.
const Network3D = lazy(() => import('./views/Network3D'));

/**
 * Universal search: detect what the user pasted and route to its detail
 * view. 64-hex is ambiguous (block vs tx), so it is resolved against the
 * API. Returns an error string when nothing matches.
 */
async function searchRoute(raw: string): Promise<string> {
  const q = raw.trim();
  if (!q) return '';
  if (/^addr_test1[0-9a-z]+$/i.test(q)) return `/address/${q.toLowerCase()}`;
  if (/^stake_test1[0-9a-z]+$/i.test(q)) return `/stake/${q.toLowerCase()}`;
  if (/^pool1[0-9a-z]+$/i.test(q)) return `/pool/${q.toLowerCase()}`;
  if (/^\d+$/.test(q)) {
    // Bare number: block height. (Epochs are reachable via nav links.)
    return `/block/${q}`;
  }
  if (/^[0-9a-f]{64}$/i.test(q)) {
    const resolved = await resolveHashRoute(q.toLowerCase());
    if (resolved) return resolved;
    throw new Error('No block or transaction found with that hash.');
  }
  if (/^[0-9a-f]{56,140}$/i.test(q)) return `/asset/${q.toLowerCase()}`;
  throw new Error(
    'Not recognised. Paste a block height, block/tx hash, addr_test1… address, stake_test1… account, pool1… pool id, or asset unit.',
  );
}

function SearchBar() {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const route = await searchRoute(value);
      if (route) {
        navigate(route);
        setValue('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="search-wrap">
      <form className="search-bar" onSubmit={(e) => void submit(e)} role="search">
        <svg
          viewBox="0 0 16 16"
          width="16"
          height="16"
          aria-hidden="true"
          className="search-icon"
        >
          <circle
            cx="7"
            cy="7"
            r="4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path
            d="m10.5 10.5 3.5 3.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        <input
          type="search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Search block height / hash, tx hash, address, stake account, pool, asset…"
          aria-label="Search the Cardano Preview network"
        />
        <button type="submit" className="search-button" disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      {error && (
        <p className="search-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const [meta, setMeta] = useState<{
    healthy: boolean | null;
    protocol: string | null;
    magic: number | null;
  }>({ healthy: null, protocol: null, magic: null });

  const onStatus = useCallback(
    (s: { healthy: boolean | null; protocol: string | null; magic: number | null }) =>
      setMeta(s),
    [],
  );

  return (
    <div className="page">
      <header className="topbar">
        <a className="brand brand-link" href="#/" aria-label="Cardano Preview Explorer home">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="26" height="26">
              <circle cx="16" cy="16" r="3.2" fill="currentColor" />
              {[0, 60, 120, 180, 240, 300].map((deg) => (
                <circle
                  key={deg}
                  cx={16 + 8.5 * Math.cos((deg * Math.PI) / 180)}
                  cy={16 + 8.5 * Math.sin((deg * Math.PI) / 180)}
                  r="2.1"
                  fill="currentColor"
                  opacity="0.75"
                />
              ))}
              {[30, 90, 150, 210, 270, 330].map((deg) => (
                <circle
                  key={deg}
                  cx={16 + 13.5 * Math.cos((deg * Math.PI) / 180)}
                  cy={16 + 13.5 * Math.sin((deg * Math.PI) / 180)}
                  r="1.4"
                  fill="currentColor"
                  opacity="0.45"
                />
              ))}
            </svg>
          </div>
          <div>
            <h1>
              Cardano <span className="brand-accent">Preview</span> Explorer
            </h1>
            <p className="subtitle">
              Live test-network explorer
              {meta.magic != null && ` · network magic ${meta.magic}`}
              {meta.protocol && ` · protocol ${meta.protocol}`}
            </p>
          </div>
        </a>

        <nav className="main-nav" aria-label="Main">
          <a
            className={route.name === 'home' ? 'nav-link nav-active' : 'nav-link'}
            href="#/"
          >
            Dashboard
          </a>
          <a
            className={
              route.name === 'pools' || route.name === 'pool'
                ? 'nav-link nav-active'
                : 'nav-link'
            }
            href="#/pools"
          >
            Stake pools
          </a>
          <a
            className={
              route.name === 'network'
                ? 'nav-link nav-link-3d nav-active'
                : 'nav-link nav-link-3d'
            }
            href="#/network"
          >
            ✦ 3D Network
          </a>
        </nav>
      </header>

      <SearchBar />

      {route.name === 'home' && <Home onStatus={onStatus} />}
      {route.name === 'block' && route.param && <BlockView id={route.param} />}
      {route.name === 'tx' && route.param && <TxView hash={route.param} />}
      {route.name === 'address' && route.param && (
        <AddressView address={route.param} />
      )}
      {route.name === 'stake' && route.param && (
        <StakeView stake={route.param} />
      )}
      {route.name === 'pool' && route.param && (
        <PoolView poolId={route.param} />
      )}
      {route.name === 'pools' && <PoolsView />}
      {route.name === 'network' && (
        <Suspense
          fallback={
            <section className="card network3d-fallback" role="status">
              <p>Loading the 3D constellation…</p>
            </section>
          }
        >
          <Network3D />
        </Suspense>
      )}
      {route.name === 'asset' && route.param && (
        <AssetView unit={route.param} />
      )}
      {route.name === 'epoch' && route.param && (
        <EpochView epochNumber={Number(route.param)} />
      )}
      {![
        'home',
        'block',
        'tx',
        'address',
        'stake',
        'pool',
        'pools',
        'network',
        'asset',
        'epoch',
      ].includes(route.name) && (
        <section className="card error-state">
          <h2>Page not found</h2>
          <p>That route doesn’t exist. Try the search bar above.</p>
          <a className="chip-link" href="#/">
            ← Back to dashboard
          </a>
        </section>
      )}

      <footer className="footer">
        Data via Demeter Cardano Preview API (Blockfrost-compatible), proxied
        server-side · dashboard auto-refreshes every 30 seconds · Preview is
        a test network — no real ADA.
      </footer>
    </div>
  );
}
