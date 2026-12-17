import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchBlock,
  fetchDashboardData,
  type Block,
  type DashboardData,
} from './api';

const REFRESH_INTERVAL_MS = 30_000;

type ConnectionStatus = 'loading' | 'connected' | 'error';

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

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

function truncateMiddle(value: string, head = 14, tail = 10): string {
  return value.length > head + tail + 1
    ? `${value.slice(0, head)}…${value.slice(-tail)}`
    : value;
}

/** Lovelace string -> full ADA string with thousands separators. */
function lovelaceToAda(lovelace: string): string {
  const ada = Number(lovelace) / 1_000_000;
  return `${ada.toLocaleString('en-US', { maximumFractionDigits: 6 })} ADA`;
}

/** Lovelace string -> compact ADA (e.g. 1.76B ADA) for headline stats. */
function lovelaceToAdaCompact(lovelace: string): string {
  const ada = Number(lovelace) / 1_000_000;
  return `${ada.toLocaleString('en-US', {
    notation: 'compact',
    maximumFractionDigits: 2,
  })} ADA`;
}

function relativeTime(unixSeconds: number, nowMs: number): string {
  const diff = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);
  if (diff < 5) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ${diff % 60}s ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function durationUntil(unixSeconds: number, nowMs: number): string {
  const diff = Math.max(0, unixSeconds - Math.floor(nowMs / 1000));
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/* ------------------------------------------------------------------ */
/* Small components                                                    */
/* ------------------------------------------------------------------ */

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      className="copy-button"
      onClick={() => void copy()}
      aria-label={`Copy ${label}`}
      title={`Copy ${label}`}
    >
      {copied ? (
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <path
            d="M2.5 8.5 6 12 13.5 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <rect
            x="5"
            y="5"
            width="9"
            height="9"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M11 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v5a2 2 0 0 0 2 2h1"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
      )}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

interface RowProps {
  label: string;
  value: string;
  mono?: boolean;
  copyValue?: string;
  hint?: string;
}

function Row({ label, value, mono, copyValue, hint }: RowProps) {
  return (
    <div className="row">
      <span className="row-label">{label}</span>
      <span className="row-value-wrap">
        <span
          className={mono ? 'row-value mono' : 'row-value'}
          title={copyValue ?? value}
        >
          {value}
        </span>
        {hint && <span className="row-hint">{hint}</span>}
        {copyValue && <CopyButton value={copyValue} label={label} />}
      </span>
    </div>
  );
}

interface HeroStatProps {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}

function HeroStat({ label, value, sub, accent }: HeroStatProps) {
  return (
    <div className={accent ? 'hero-stat hero-stat-accent' : 'hero-stat'}>
      <span className="hero-stat-label">{label}</span>
      <span className="hero-stat-value">{value}</span>
      {sub && <span className="hero-stat-sub">{sub}</span>}
    </div>
  );
}

function Card({
  title,
  badge,
  children,
  className,
}: {
  title: string;
  badge?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={className ? `card ${className}` : 'card'}>
      <div className="card-header">
        <h2>{title}</h2>
        {badge && <span className="card-badge">{badge}</span>}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Recent blocks with expandable detail                                */
/* ------------------------------------------------------------------ */

function RecentBlocks({
  hashes,
  latestHeight,
  nowMs,
}: {
  hashes: string[];
  latestHeight: number;
  nowMs: number;
}) {
  const [openHash, setOpenHash] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, Block>>({});
  const [loadingHash, setLoadingHash] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const toggle = async (hash: string) => {
    if (openHash === hash) {
      setOpenHash(null);
      return;
    }
    setOpenHash(hash);
    setDetailError(null);
    if (details[hash]) return;
    setLoadingHash(hash);
    try {
      const block = await fetchBlock(hash);
      setDetails((prev) => ({ ...prev, [hash]: block }));
    } catch (err) {
      setDetailError(describeError(err));
    } finally {
      setLoadingHash(null);
    }
  };

  if (hashes.length === 0) {
    return <p className="empty-note">No blocks returned for this epoch yet.</p>;
  }

  return (
    <ul className="block-list">
      {hashes.map((hash, i) => {
        const detail = details[hash];
        const isOpen = openHash === hash;
        return (
          <li key={hash} className="block-item">
            <button
              type="button"
              className="block-item-head"
              onClick={() => void toggle(hash)}
              aria-expanded={isOpen}
            >
              <span className="block-height">
                {detail
                  ? `#${formatNumber(detail.height)}`
                  : i === 0
                    ? `#${formatNumber(latestHeight)}`
                    : 'Block'}
              </span>
              <span className="mono block-hash">{truncateMiddle(hash)}</span>
              <span className="block-item-meta">
                {detail
                  ? `${detail.tx_count} tx · ${relativeTime(detail.time, nowMs)}`
                  : ''}
              </span>
              <span className={isOpen ? 'chevron chevron-open' : 'chevron'}>
                ▾
              </span>
            </button>
            {isOpen && (
              <div className="block-item-body">
                {loadingHash === hash && (
                  <p className="empty-note">Loading block detail…</p>
                )}
                {detailError && !detail && (
                  <p className="empty-note error-text">{detailError}</p>
                )}
                {detail && (
                  <>
                    <Row
                      label="Hash"
                      value={truncateMiddle(detail.hash, 18, 12)}
                      mono
                      copyValue={detail.hash}
                    />
                    <Row label="Slot" value={formatNumber(detail.slot)} />
                    <Row
                      label="Epoch slot"
                      value={formatNumber(detail.epoch_slot)}
                    />
                    <Row
                      label="Time"
                      value={formatTimestamp(detail.time)}
                      hint={relativeTime(detail.time, nowMs)}
                    />
                    <Row
                      label="Transactions"
                      value={formatNumber(detail.tx_count)}
                    />
                    <Row
                      label="Size"
                      value={`${formatNumber(detail.size)} bytes`}
                    />
                    <Row
                      label="Slot leader"
                      value={truncateMiddle(detail.slot_leader, 16, 8)}
                      mono
                      copyValue={detail.slot_leader}
                    />
                    {detail.fees && (
                      <Row label="Fees" value={lovelaceToAda(detail.fees)} />
                    )}
                    {detail.output && (
                      <Row
                        label="Output"
                        value={lovelaceToAda(detail.output)}
                      />
                    )}
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */

export default function App() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAllParams, setShowAllParams] = useState(false);
  const [showBlockExtras, setShowBlockExtras] = useState(false);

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

  // 1s tick for relative times and the refresh countdown.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const block = data?.block;
  const epoch = data?.epoch;
  const params = data?.parameters;
  const network = data?.network;
  const genesis = data?.genesis;

  const epochProgress =
    epoch != null
      ? Math.min(
          100,
          Math.max(
            0,
            ((nowMs / 1000 - epoch.start_time) /
              (epoch.end_time - epoch.start_time)) *
              100,
          ),
        )
      : 0;

  const nextRefreshIn = lastRefresh
    ? Math.max(
        0,
        Math.ceil(
          (lastRefresh.getTime() + REFRESH_INTERVAL_MS - nowMs) / 1000,
        ),
      )
    : null;

  const supply = network?.supply;
  const supplyPct = (part: string) =>
    supply ? (Number(part) / Number(supply.max)) * 100 : 0;

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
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
              Live test-network dashboard
              {genesis && ` · network magic ${genesis.network_magic}`}
              {params &&
                ` · protocol ${params.protocol_major_ver}.${params.protocol_minor_ver}`}
            </p>
          </div>
        </div>

        <div className="topbar-actions">
          <span
            className={`health-pill health-${status}`}
            title={
              data
                ? data.healthy
                  ? 'Demeter API reports the network healthy'
                  : 'Demeter API reports the network unhealthy'
                : undefined
            }
          >
            <span className="status-dot" aria-hidden="true" />
            {status === 'connected' &&
              (data?.healthy ? 'Network healthy' : 'API connected')}
            {status === 'loading' && 'Connecting…'}
            {status === 'error' && 'Connection error'}
          </span>
          <button
            type="button"
            className="refresh-button"
            onClick={() => void refresh()}
            disabled={isRefreshing}
          >
            <svg
              viewBox="0 0 16 16"
              width="14"
              height="14"
              aria-hidden="true"
              className={isRefreshing ? 'spin' : undefined}
            >
              <path
                d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.7 1.8v3h-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {isRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="refresh-line" aria-live="polite">
        {lastRefresh ? (
          <>
            Last updated {lastRefresh.toLocaleTimeString('en-US')} (
            {relativeTime(Math.floor(lastRefresh.getTime() / 1000), nowMs)})
            {nextRefreshIn != null &&
              !isRefreshing &&
              ` · next auto-refresh in ${nextRefreshIn}s`}
            {isRefreshing && ' · refreshing now…'}
          </>
        ) : (
          'Waiting for first data…'
        )}
      </div>

      {error && (
        <p className="error-banner" role="alert">
          {error}
          {data && ' Showing the most recently retrieved data.'}
        </p>
      )}

      {!data && status === 'loading' && (
        <div className="skeleton-wrap" aria-label="Loading network data">
          <div className="hero-grid">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="hero-stat skeleton" />
            ))}
          </div>
          <div className="card skeleton skeleton-card" />
          <div className="card skeleton skeleton-card" />
        </div>
      )}

      {data && block && epoch && network && genesis && params && (
        <>
          <section className="hero-grid" aria-label="Network overview">
            <HeroStat
              label="Epoch"
              value={formatNumber(epoch.epoch)}
              sub={`${epochProgress.toFixed(1)}% · ends in ${durationUntil(epoch.end_time, nowMs)}`}
              accent
            />
            <HeroStat
              label="Block height"
              value={formatNumber(block.height)}
              sub={`latest ${relativeTime(block.time, nowMs)}`}
            />
            <HeroStat
              label="Current slot"
              value={formatNumber(block.slot)}
              sub={`epoch slot ${formatNumber(block.epoch_slot)} of ${formatNumber(genesis.epoch_length)}`}
            />
            <HeroStat
              label="Active stake"
              value={lovelaceToAdaCompact(network.stake.active)}
              sub={`live ${lovelaceToAdaCompact(network.stake.live)}`}
            />
          </section>

          <section className="card epoch-card" aria-label="Epoch progress">
            <div className="card-header">
              <h2>Epoch {formatNumber(epoch.epoch)} progress</h2>
              <span className="card-badge">
                {epochProgress.toFixed(2)}% complete
              </span>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={Math.round(epochProgress)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Epoch progress"
            >
              <div
                className="progress-fill"
                style={{ width: `${epochProgress}%` }}
              />
            </div>
            <div className="progress-meta">
              <span>Started {formatTimestamp(epoch.start_time)}</span>
              <span>
                {formatNumber(epoch.block_count)} blocks ·{' '}
                {formatNumber(epoch.tx_count)} txs this epoch
              </span>
              <span>
                Ends {formatTimestamp(epoch.end_time)} (in{' '}
                {durationUntil(epoch.end_time, nowMs)})
              </span>
            </div>
          </section>

          <div className="grid-2">
            <Card title="Latest block" badge={`#${formatNumber(block.height)}`}>
              <Row
                label="Hash"
                value={truncateMiddle(block.hash, 18, 12)}
                mono
                copyValue={block.hash}
              />
              <Row
                label="Time"
                value={formatTimestamp(block.time)}
                hint={relativeTime(block.time, nowMs)}
              />
              <Row label="Slot" value={formatNumber(block.slot)} />
              <Row label="Epoch slot" value={formatNumber(block.epoch_slot)} />
              <Row label="Transactions" value={formatNumber(block.tx_count)} />
              <Row label="Size" value={`${formatNumber(block.size)} bytes`} />
              <Row
                label="Confirmations"
                value={formatNumber(block.confirmations)}
              />
              <Row
                label="Slot leader"
                value={truncateMiddle(block.slot_leader, 16, 8)}
                mono
                copyValue={block.slot_leader}
              />
              {block.fees && (
                <Row label="Fees" value={lovelaceToAda(block.fees)} />
              )}
              {block.output && (
                <Row label="Output" value={lovelaceToAda(block.output)} />
              )}
              <button
                type="button"
                className="expand-toggle"
                onClick={() => setShowBlockExtras((v) => !v)}
                aria-expanded={showBlockExtras}
              >
                {showBlockExtras ? 'Hide' : 'Show'} cryptographic details
              </button>
              {showBlockExtras && (
                <div className="expand-body">
                  {block.previous_block && (
                    <Row
                      label="Previous block"
                      value={truncateMiddle(block.previous_block, 18, 12)}
                      mono
                      copyValue={block.previous_block}
                    />
                  )}
                  {block.block_vrf && (
                    <Row
                      label="Block VRF"
                      value={truncateMiddle(block.block_vrf, 18, 12)}
                      mono
                      copyValue={block.block_vrf}
                    />
                  )}
                  {block.op_cert && (
                    <Row
                      label="Op cert"
                      value={truncateMiddle(block.op_cert, 18, 12)}
                      mono
                      copyValue={block.op_cert}
                    />
                  )}
                  {block.op_cert_counter && (
                    <Row label="Op cert counter" value={block.op_cert_counter} />
                  )}
                </div>
              )}
            </Card>

            <Card
              title="Transactions in latest block"
              badge={`${data.latestBlockTxs.length} tx`}
            >
              {data.latestBlockTxs.length === 0 ? (
                <p className="empty-note">
                  Block #{formatNumber(block.height)} contains no
                  transactions. Preview blocks are often empty — the next
                  block with activity will list its transaction hashes here.
                </p>
              ) : (
                <ul className="tx-list">
                  {data.latestBlockTxs.map((hash) => (
                    <li key={hash} className="tx-item">
                      <span className="mono" title={hash}>
                        {truncateMiddle(hash, 20, 14)}
                      </span>
                      <CopyButton value={hash} label="transaction hash" />
                    </li>
                  ))}
                </ul>
              )}
              <div className="mini-stats">
                <div>
                  <span className="mini-stat-label">Epoch output</span>
                  <span className="mini-stat-value">
                    {epoch.output ? lovelaceToAdaCompact(epoch.output) : '—'}
                  </span>
                </div>
                <div>
                  <span className="mini-stat-label">Epoch fees</span>
                  <span className="mini-stat-value">
                    {epoch.fees ? lovelaceToAda(epoch.fees) : '—'}
                  </span>
                </div>
                <div>
                  <span className="mini-stat-label">First block</span>
                  <span className="mini-stat-value">
                    {relativeTime(epoch.first_block_time, nowMs)}
                  </span>
                </div>
              </div>
            </Card>
          </div>

          <div className="grid-2">
            <Card title="Recent blocks" badge="click to expand">
              <RecentBlocks
                hashes={data.recentBlockHashes}
                latestHeight={block.height}
                nowMs={nowMs}
              />
            </Card>

            <Card title="Supply & stake">
              <div
                className="supply-bar"
                role="img"
                aria-label={`Circulating ${supplyPct(network.supply.circulating).toFixed(1)} percent of max supply`}
              >
                <div
                  className="supply-seg seg-circulating"
                  style={{ width: `${supplyPct(network.supply.circulating)}%` }}
                />
                <div
                  className="supply-seg seg-treasury"
                  style={{ width: `${supplyPct(network.supply.treasury)}%` }}
                />
                <div
                  className="supply-seg seg-reserves"
                  style={{ width: `${supplyPct(network.supply.reserves)}%` }}
                />
              </div>
              <ul className="supply-legend">
                <li>
                  <span className="legend-dot seg-circulating" /> Circulating{' '}
                  <strong>{lovelaceToAdaCompact(network.supply.circulating)}</strong>{' '}
                  ({supplyPct(network.supply.circulating).toFixed(1)}%)
                </li>
                <li>
                  <span className="legend-dot seg-treasury" /> Treasury{' '}
                  <strong>{lovelaceToAdaCompact(network.supply.treasury)}</strong>{' '}
                  ({supplyPct(network.supply.treasury).toFixed(1)}%)
                </li>
                <li>
                  <span className="legend-dot seg-reserves" /> Reserves{' '}
                  <strong>{lovelaceToAdaCompact(network.supply.reserves)}</strong>{' '}
                  ({supplyPct(network.supply.reserves).toFixed(1)}%)
                </li>
              </ul>
              <Row
                label="Total supply"
                value={lovelaceToAda(network.supply.total)}
              />
              <Row label="Max supply" value={lovelaceToAda(network.supply.max)} />
              <Row
                label="Locked"
                value={lovelaceToAda(network.supply.locked)}
              />
              <Row
                label="Active stake"
                value={lovelaceToAda(network.stake.active)}
              />
              <Row label="Live stake" value={lovelaceToAda(network.stake.live)} />
            </Card>
          </div>

          <div className="grid-2">
            <Card
              title="Protocol parameters"
              badge={`v${params.protocol_major_ver}.${params.protocol_minor_ver}`}
            >
              <Row label="Min fee A" value={formatNumber(params.min_fee_a)} />
              <Row label="Min fee B" value={formatNumber(params.min_fee_b)} />
              <Row
                label="Max block size"
                value={`${formatNumber(params.max_block_size)} bytes`}
              />
              <Row
                label="Max tx size"
                value={`${formatNumber(params.max_tx_size)} bytes`}
              />
              <Row label="Key deposit" value={lovelaceToAda(params.key_deposit)} />
              <Row
                label="Pool deposit"
                value={lovelaceToAda(params.pool_deposit)}
              />
              <button
                type="button"
                className="expand-toggle"
                onClick={() => setShowAllParams((v) => !v)}
                aria-expanded={showAllParams}
              >
                {showAllParams ? 'Hide' : 'Show'} all parameters
              </button>
              {showAllParams && (
                <div className="expand-body">
                  <Row
                    label="Max block header"
                    value={`${formatNumber(params.max_block_header_size)} bytes`}
                  />
                  <Row label="e_max" value={formatNumber(params.e_max)} />
                  <Row label="n_opt (k)" value={formatNumber(params.n_opt)} />
                  <Row label="a0" value={String(params.a0)} />
                  <Row label="rho" value={String(params.rho)} />
                  <Row label="tau" value={String(params.tau)} />
                  <Row
                    label="Decentralisation"
                    value={String(params.decentralisation_param)}
                  />
                  <Row
                    label="Min pool cost"
                    value={lovelaceToAda(params.min_pool_cost)}
                  />
                  {params.price_mem != null && (
                    <Row label="Price mem" value={String(params.price_mem)} />
                  )}
                  {params.price_step != null && (
                    <Row label="Price step" value={String(params.price_step)} />
                  )}
                  {params.max_tx_ex_mem && (
                    <Row
                      label="Max tx ex-mem"
                      value={formatNumber(Number(params.max_tx_ex_mem))}
                    />
                  )}
                  {params.max_tx_ex_steps && (
                    <Row
                      label="Max tx ex-steps"
                      value={formatNumber(Number(params.max_tx_ex_steps))}
                    />
                  )}
                  {params.max_block_ex_mem && (
                    <Row
                      label="Max block ex-mem"
                      value={formatNumber(Number(params.max_block_ex_mem))}
                    />
                  )}
                  {params.max_block_ex_steps && (
                    <Row
                      label="Max block ex-steps"
                      value={formatNumber(Number(params.max_block_ex_steps))}
                    />
                  )}
                  {params.max_val_size && (
                    <Row
                      label="Max val size"
                      value={`${formatNumber(Number(params.max_val_size))} bytes`}
                    />
                  )}
                  {params.collateral_percent != null && (
                    <Row
                      label="Collateral %"
                      value={String(params.collateral_percent)}
                    />
                  )}
                  {params.max_collateral_inputs != null && (
                    <Row
                      label="Max collateral inputs"
                      value={formatNumber(params.max_collateral_inputs)}
                    />
                  )}
                  {params.coins_per_utxo_size && (
                    <Row
                      label="Coins per UTxO byte"
                      value={lovelaceToAda(params.coins_per_utxo_size)}
                    />
                  )}
                </div>
              )}
            </Card>

            <Card title="Network & genesis">
              <Row label="Network magic" value={formatNumber(genesis.network_magic)} />
              <Row
                label="Epoch length"
                value={`${formatNumber(genesis.epoch_length)} slots`}
                hint={`${genesis.epoch_length / 86400} day${genesis.epoch_length === 86400 ? '' : 's'}`}
              />
              <Row
                label="Slot length"
                value={`${genesis.slot_length}s`}
              />
              <Row
                label="Active slots coefficient"
                value={String(genesis.active_slots_coefficient)}
              />
              <Row
                label="Security parameter (k)"
                value={formatNumber(genesis.security_param)}
              />
              <Row
                label="Slots per KES period"
                value={formatNumber(genesis.slots_per_kes_period)}
              />
              <Row
                label="Max KES evolutions"
                value={formatNumber(genesis.max_kes_evolutions)}
              />
              <Row label="Update quorum" value={formatNumber(genesis.update_quorum)} />
              <Row
                label="System start"
                value={formatTimestamp(genesis.system_start)}
              />
              <Row
                label="Max lovelace supply"
                value={lovelaceToAda(genesis.max_lovelace_supply)}
              />
            </Card>
          </div>
        </>
      )}

      <footer className="footer">
        Data via Demeter Cardano Preview API (Blockfrost-compatible), proxied
        server-side · auto-refreshes every 30 seconds · Preview is a test
        network — no real ADA.
      </footer>
    </div>
  );
}
