import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchDashboardData,
  type DashboardData,
} from './api';

const REFRESH_INTERVAL_MS = 30_000;

type ConnectionStatus = 'loading' | 'connected' | 'error';

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

function formatTimestamp(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function truncateHash(hash: string): string {
  return hash.length > 24 ? `${hash.slice(0, 12)}…${hash.slice(-12)}` : hash;
}

/** Lovelace string -> ADA string with thousands separators. */
function lovelaceToAda(lovelace: string): string {
  const ada = Number(lovelace) / 1_000_000;
  return `${ada.toLocaleString('en-US', { maximumFractionDigits: 6 })} ADA`;
}

interface StatProps {
  label: string;
  value: string;
  mono?: boolean;
  title?: string;
}

function Stat({ label, value, mono, title }: StatProps) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={mono ? 'stat-value mono' : 'stat-value'} title={title}>
        {value}
      </span>
    </div>
  );
}

export default function App() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);

  // Guards against overlapping requests (auto-refresh + manual clicks).
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsRefreshing(true);
    try {
      const fresh = await fetchDashboardData();
      setData(fresh);
      setStatus('connected');
      setError(null);
      setLastRefresh(new Date());
    } catch (err) {
      // Keep showing the most recently retrieved data; only the status
      // and error banner change.
      setStatus('error');
      setError(describeError(err));
    } finally {
      inFlight.current = false;
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => {
      void refresh();
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  const block = data?.block;
  const epoch = data?.epoch;
  const params = data?.parameters;

  return (
    <div className="page">
      <header className="header">
        <div>
          <h1>Cardano Preview Network</h1>
          <p className="subtitle">
            Live dashboard · Demeter Blockfrost API · auto-refreshes every 30s
          </p>
        </div>
        <button
          type="button"
          className="refresh-button"
          onClick={() => void refresh()}
          disabled={isRefreshing}
        >
          {isRefreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      <section className="card status-card" aria-label="Network status">
        <div className="status-row">
          <span className={`status-dot status-${status}`} aria-hidden="true" />
          <span className="status-text">
            {status === 'connected' && 'API connected'}
            {status === 'loading' && 'Connecting to API…'}
            {status === 'error' && 'API connection error'}
          </span>
          <span className="status-meta">
            {lastRefresh
              ? `Last successful refresh: ${lastRefresh.toLocaleTimeString('en-US')}`
              : 'No successful refresh yet'}
          </span>
        </div>
        {error && (
          <p className="error-banner" role="alert">
            {error}
            {data && ' Showing the most recently retrieved data.'}
          </p>
        )}
      </section>

      {!data && status === 'loading' && (
        <p className="loading-message">Loading network data…</p>
      )}

      {block && epoch && (
        <>
          <section className="card" aria-label="Network overview">
            <h2>Network Overview</h2>
            <div className="stat-grid">
              <Stat label="Current Epoch" value={formatNumber(epoch.epoch)} />
              <Stat label="Current Slot" value={formatNumber(block.slot)} />
              <Stat
                label="Latest Block Height"
                value={formatNumber(block.height)}
              />
              <Stat
                label="Transactions in Latest Block"
                value={formatNumber(block.tx_count)}
              />
              <Stat
                label="Latest Block Hash"
                value={truncateHash(block.hash)}
                mono
                title={block.hash}
              />
              <Stat
                label="Latest Block Time"
                value={formatTimestamp(block.time)}
              />
            </div>
          </section>

          <div className="card-row">
            <section className="card" aria-label="Latest block">
              <h2>Latest Block</h2>
              <div className="detail-list">
                <Stat label="Height" value={formatNumber(block.height)} />
                <Stat
                  label="Hash"
                  value={truncateHash(block.hash)}
                  mono
                  title={block.hash}
                />
                <Stat label="Epoch" value={formatNumber(block.epoch)} />
                <Stat label="Slot" value={formatNumber(block.slot)} />
                <Stat
                  label="Epoch Slot"
                  value={formatNumber(block.epoch_slot)}
                />
                <Stat label="Block Time" value={formatTimestamp(block.time)} />
                <Stat
                  label="Transactions"
                  value={formatNumber(block.tx_count)}
                />
                <Stat
                  label="Block Size"
                  value={`${formatNumber(block.size)} bytes`}
                />
                <Stat
                  label="Confirmations"
                  value={formatNumber(block.confirmations)}
                />
              </div>
            </section>

            <section className="card" aria-label="Current epoch">
              <h2>Epoch {formatNumber(epoch.epoch)}</h2>
              <div className="detail-list">
                <Stat
                  label="Started"
                  value={formatTimestamp(epoch.start_time)}
                />
                <Stat label="Ends" value={formatTimestamp(epoch.end_time)} />
                <Stat
                  label="Blocks This Epoch"
                  value={formatNumber(epoch.block_count)}
                />
                <Stat
                  label="Transactions This Epoch"
                  value={formatNumber(epoch.tx_count)}
                />
                {epoch.active_stake && (
                  <Stat
                    label="Active Stake"
                    value={lovelaceToAda(epoch.active_stake)}
                  />
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {params && (
        <section className="card" aria-label="Protocol parameters">
          <h2>Protocol Parameters</h2>
          <div className="stat-grid">
            <Stat
              label="Protocol Version"
              value={`${params.protocol_major_ver}.${params.protocol_minor_ver}`}
            />
            <Stat label="Min Fee A" value={formatNumber(params.min_fee_a)} />
            <Stat label="Min Fee B" value={formatNumber(params.min_fee_b)} />
            <Stat
              label="Max Block Size"
              value={`${formatNumber(params.max_block_size)} bytes`}
            />
            <Stat
              label="Max Tx Size"
              value={`${formatNumber(params.max_tx_size)} bytes`}
            />
            <Stat
              label="Key Deposit"
              value={lovelaceToAda(params.key_deposit)}
            />
            <Stat
              label="Pool Deposit"
              value={lovelaceToAda(params.pool_deposit)}
            />
            <Stat
              label="Max Collateral Inputs"
              value={
                params.max_collateral_inputs != null
                  ? formatNumber(params.max_collateral_inputs)
                  : '—'
              }
            />
          </div>
        </section>
      )}

      <footer className="footer">
        Data via Demeter Cardano Preview API (Blockfrost-compatible), proxied
        server-side. Preview is a test network — no real ADA.
      </footer>
    </div>
  );
}
