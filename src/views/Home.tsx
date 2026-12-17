import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchDashboardData,
  type Block,
  type DashboardData,
} from '../api';
import { Card, CopyButton, HeroStat, IdLink, Row } from '../components';
import {
  durationUntil,
  formatNumber,
  formatTimestamp,
  lovelaceToAda,
  lovelaceToAdaCompact,
  relativeTime,
  truncateMiddle,
} from '../format';
import { useNow } from '../router';

const REFRESH_INTERVAL_MS = 30_000;
type ConnectionStatus = 'loading' | 'connected' | 'error';

/** Block cadence: seconds between recent blocks + tx counts, hand-rolled SVG. */
function CadenceChart({ blocks }: { blocks: Block[] }) {
  const ordered = [...blocks].sort((a, b) => a.height - b.height);
  if (ordered.length < 3) {
    return <p className="empty-note">Not enough recent blocks to chart yet.</p>;
  }
  const intervals = ordered
    .slice(1)
    .map((b, i) => Math.max(0, b.time - ordered[i].time));
  const maxInterval = Math.max(...intervals, 1);
  const maxTx = Math.max(...ordered.map((b) => b.tx_count), 1);
  const avg = intervals.reduce((s, v) => s + v, 0) / intervals.length;
  const w = 560;
  const h = 120;
  const step = w / (ordered.length - 1);
  const points = intervals
    .map(
      (v, i) =>
        `${(i * step + step / 2).toFixed(1)},${(h - 14 - (v / maxInterval) * (h - 34)).toFixed(1)}`,
    )
    .join(' ');
  const barW = Math.min(26, step * 0.55);

  return (
    <div>
      <svg
        className="cadence-chart"
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`Block interval chart, average ${avg.toFixed(1)} seconds between the last ${ordered.length} blocks`}
        preserveAspectRatio="none"
      >
        {ordered.map((b, i) => {
          const bh = (b.tx_count / maxTx) * (h - 40);
          return (
            <rect
              key={b.hash}
              x={i * step - barW / 2}
              y={h - 14 - bh}
              width={barW}
              height={Math.max(bh, b.tx_count > 0 ? 3 : 0)}
              rx={2}
              className="cadence-bar"
            >
              <title>
                Block #{b.height}: {b.tx_count} tx
              </title>
            </rect>
          );
        })}
        <polyline points={points} className="cadence-line" fill="none" />
        {intervals.map((v, i) => (
          <circle
            key={i}
            cx={i * step + step / 2}
            cy={h - 14 - (v / maxInterval) * (h - 34)}
            r={2.6}
            className="cadence-dot"
          >
            <title>{v}s after previous block</title>
          </circle>
        ))}
      </svg>
      <div className="progress-meta">
        <span>
          Avg block time <strong>{avg.toFixed(1)}s</strong> (last{' '}
          {ordered.length} blocks)
        </span>
        <span>Bars = txs per block · line = seconds between blocks</span>
        <span>
          Busiest: {maxTx} tx · longest gap {maxInterval}s
        </span>
      </div>
    </div>
  );
}

function RecentBlocksTable({
  blocks,
  nowMs,
}: {
  blocks: Block[];
  nowMs: number;
}) {
  if (blocks.length === 0) {
    return <p className="empty-note">No blocks returned for this epoch yet.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Height</th>
            <th>Hash</th>
            <th>Age</th>
            <th>Txs</th>
            <th>Size</th>
            <th>Slot leader</th>
          </tr>
        </thead>
        <tbody>
          {blocks.map((b) => (
            <tr key={b.hash}>
              <td>
                <a className="link strong" href={`#/block/${b.hash}`}>
                  #{formatNumber(b.height)}
                </a>
              </td>
              <td>
                <IdLink value={b.hash} href={`#/block/${b.hash}`} head={10} tail={6} label="block hash" />
              </td>
              <td title={formatTimestamp(b.time)}>
                {relativeTime(b.time, nowMs)}
              </td>
              <td>{formatNumber(b.tx_count)}</td>
              <td>{formatNumber(b.size)} B</td>
              <td>
                <a
                  className="mono link"
                  href={`#/pool/${b.slot_leader}`}
                  title={b.slot_leader}
                >
                  {truncateMiddle(b.slot_leader, 10, 6)}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Home({
  onStatus,
}: {
  onStatus: (s: { healthy: boolean | null; protocol: string | null; magic: number | null }) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [showAllParams, setShowAllParams] = useState(false);
  const [showBlockExtras, setShowBlockExtras] = useState(false);
  const nowMs = useNow();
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
      onStatus({
        healthy: fresh.healthy,
        protocol: `${fresh.parameters.protocol_major_ver}.${fresh.parameters.protocol_minor_ver}`,
        magic: fresh.genesis.network_magic,
      });
    } catch (err) {
      setStatus('error');
      setError(describeError(err));
    } finally {
      inFlight.current = false;
      setIsRefreshing(false);
    }
  }, [onStatus]);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, [refresh]);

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
        Math.ceil((lastRefresh.getTime() + REFRESH_INTERVAL_MS - nowMs) / 1000),
      )
    : null;

  const supply = network?.supply;
  const supplyPct = (part: string) =>
    supply ? (Number(part) / Number(supply.max)) * 100 : 0;

  return (
    <>
      <div className="home-toolbar">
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
        <span className="refresh-line" aria-live="polite">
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

          <a className="constellation-cta" href="#/network">
            <span className="constellation-cta-orbs" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className="constellation-cta-text">
              <strong>Enter the Pool Constellation ✦</strong>
              <span>
                An immersive 3D galaxy of Preview stake pools — watch new
                blocks pulse through the network in real time.
              </span>
            </span>
            <span className="constellation-cta-arrow" aria-hidden="true">
              →
            </span>
          </a>

          <section className="card epoch-card" aria-label="Epoch progress">
            <div className="card-header">
              <h2>
                <a className="link-plain" href={`#/epoch/${epoch.epoch}`}>
                  Epoch {formatNumber(epoch.epoch)} progress
                </a>
              </h2>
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

          <Card title="Block cadence" badge="recent blocks">
            <CadenceChart blocks={data.recentBlocks} />
          </Card>

          <div className="grid-2">
            <Card title="Recent blocks" badge="click a height">
              <RecentBlocksTable blocks={data.recentBlocks} nowMs={nowMs} />
            </Card>

            <Card title="Recent transactions" badge={`${data.recentTxs.length} shown`}>
              {data.recentTxs.length === 0 ? (
                <p className="empty-note">
                  No transactions in the most recent blocks. Preview blocks
                  are often empty — new activity will appear here as it
                  lands.
                </p>
              ) : (
                <ul className="tx-list">
                  {data.recentTxs.map((tx) => (
                    <li key={tx.hash} className="tx-item">
                      <span className="tx-item-main">
                        <a className="mono link" href={`#/tx/${tx.hash}`} title={tx.hash}>
                          {truncateMiddle(tx.hash, 18, 12)}
                        </a>
                        <span className="row-hint">
                          block{' '}
                          <a className="link" href={`#/block/${tx.blockHeight}`}>
                            #{formatNumber(tx.blockHeight)}
                          </a>{' '}
                          · {relativeTime(tx.blockTime, nowMs)}
                        </span>
                      </span>
                      <CopyButton value={tx.hash} label="transaction hash" />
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
                  <span className="mini-stat-label">Stake pools</span>
                  <span className="mini-stat-value">
                    <a className="link" href="#/pools">
                      View leaderboard →
                    </a>
                  </span>
                </div>
              </div>
            </Card>
          </div>

          <div className="grid-2">
            <Card
              title="Latest block"
              badge={`#${formatNumber(block.height)}`}
            >
              <Row
                label="Hash"
                value={truncateMiddle(block.hash, 18, 12)}
                mono
                copyValue={block.hash}
                href={`#/block/${block.hash}`}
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
                href={`#/pool/${block.slot_leader}`}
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
                      href={`#/block/${block.previous_block}`}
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
                    <Row
                      label="Op cert counter"
                      value={block.op_cert_counter}
                    />
                  )}
                </div>
              )}
            </Card>

            <Card title="Supply & stake">
              <div
                className="supply-bar"
                role="img"
                aria-label={`Circulating ${supplyPct(network.supply.circulating).toFixed(1)} percent of max supply`}
              >
                <div
                  className="supply-seg seg-circulating"
                  style={{
                    width: `${supplyPct(network.supply.circulating)}%`,
                  }}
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
                  <strong>
                    {lovelaceToAdaCompact(network.supply.circulating)}
                  </strong>{' '}
                  ({supplyPct(network.supply.circulating).toFixed(1)}%)
                </li>
                <li>
                  <span className="legend-dot seg-treasury" /> Treasury{' '}
                  <strong>
                    {lovelaceToAdaCompact(network.supply.treasury)}
                  </strong>{' '}
                  ({supplyPct(network.supply.treasury).toFixed(1)}%)
                </li>
                <li>
                  <span className="legend-dot seg-reserves" /> Reserves{' '}
                  <strong>
                    {lovelaceToAdaCompact(network.supply.reserves)}
                  </strong>{' '}
                  ({supplyPct(network.supply.reserves).toFixed(1)}%)
                </li>
              </ul>
              <Row
                label="Total supply"
                value={lovelaceToAda(network.supply.total)}
              />
              <Row
                label="Max supply"
                value={lovelaceToAda(network.supply.max)}
              />
              <Row
                label="Locked"
                value={lovelaceToAda(network.supply.locked)}
              />
              <Row
                label="Active stake"
                value={lovelaceToAda(network.stake.active)}
              />
              <Row
                label="Live stake"
                value={lovelaceToAda(network.stake.live)}
              />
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
              <Row
                label="Key deposit"
                value={lovelaceToAda(params.key_deposit)}
              />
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
              <Row
                label="Network magic"
                value={formatNumber(genesis.network_magic)}
              />
              <Row
                label="Epoch length"
                value={`${formatNumber(genesis.epoch_length)} slots`}
                hint={`${genesis.epoch_length / 86400} day${genesis.epoch_length === 86400 ? '' : 's'}`}
              />
              <Row label="Slot length" value={`${genesis.slot_length}s`} />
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
              <Row
                label="Update quorum"
                value={formatNumber(genesis.update_quorum)}
              />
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
    </>
  );
}
