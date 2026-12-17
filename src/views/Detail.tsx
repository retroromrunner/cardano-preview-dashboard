import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  describeError,
  fetchAccount,
  fetchAccountAddresses,
  fetchAccountRewards,
  fetchAddress,
  fetchAddressTxs,
  fetchAddressUtxos,
  fetchAllPools,
  fetchAsset,
  fetchAssetAddresses,
  fetchBlock,
  fetchBlockTxs,
  fetchEpoch,
  fetchEpochBlocks,
  fetchPool,
  fetchPoolBlocks,
  fetchPoolDelegators,
  fetchPoolHistory,
  fetchPoolMetadata,
  fetchTx,
  fetchTxMetadata,
  fetchTxUtxos,
  type AccountReward,
  type AddressTx,
  type AddressUtxo,
  type Block,
  type PoolHistory,
  type TxMetadata,
  type TxUtxos,
} from '../api';
import {
  AmountList,
  Card,
  CopyButton,
  ErrorState,
  HeroStat,
  IdLink,
  Row,
  SkeletonCards,
  ViewHeader,
} from '../components';
import {
  durationUntil,
  formatNumber,
  formatQuantity,
  formatTimestamp,
  lovelaceToAda,
  lovelaceToAdaCompact,
  relativeTime,
  splitAssetUnit,
  truncateMiddle,
} from '../format';
import { useNow } from '../router';

/** Load-once hook for detail views: loading / error+retry / data. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  const retry = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    load()
      .then((fresh) => {
        if (!cancelled) setData(fresh);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  return { data, error, loading, retry };
}

function TxHashList({ hashes }: { hashes: string[] }) {
  if (hashes.length === 0) {
    return <p className="empty-note">No transactions.</p>;
  }
  return (
    <ul className="tx-list">
      {hashes.map((hash) => (
        <li key={hash} className="tx-item">
          <a className="mono link" href={`#/tx/${hash}`} title={hash}>
            {truncateMiddle(hash, 22, 14)}
          </a>
          <CopyButton value={hash} label="transaction hash" />
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Block                                                               */
/* ------------------------------------------------------------------ */

export function BlockView({ id }: { id: string }) {
  const nowMs = useNow();
  const { data, error, loading, retry } = useLoad(async () => {
    const block: Block = await fetchBlock(id);
    const txs = await fetchBlockTxs(block.hash).catch(() => [] as string[]);
    return { block, txs };
  }, [id]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { block, txs } = data;

  return (
    <>
      <ViewHeader
        kicker="Block"
        title={`#${formatNumber(block.height)}`}
      >
        <div className="view-nav">
          {block.previous_block && (
            <a className="chip-link" href={`#/block/${block.previous_block}`}>
              ← Previous block
            </a>
          )}
          {block.next_block && (
            <a className="chip-link" href={`#/block/${block.next_block}`}>
              Next block →
            </a>
          )}
          <a className="chip-link" href={`#/epoch/${block.epoch}`}>
            Epoch {formatNumber(block.epoch)}
          </a>
        </div>
      </ViewHeader>

      <section className="hero-grid">
        <HeroStat
          label="Transactions"
          value={formatNumber(block.tx_count)}
          accent
        />
        <HeroStat
          label="Age"
          value={relativeTime(block.time, nowMs)}
          sub={formatTimestamp(block.time)}
        />
        <HeroStat label="Slot" value={formatNumber(block.slot)} />
        <HeroStat
          label="Confirmations"
          value={formatNumber(block.confirmations)}
        />
      </section>

      <div className="grid-2">
        <Card title="Block details">
          <Row
            label="Hash"
            value={truncateMiddle(block.hash, 18, 12)}
            mono
            copyValue={block.hash}
          />
          <Row label="Height" value={formatNumber(block.height)} />
          <Row
            label="Epoch"
            value={formatNumber(block.epoch)}
            href={`#/epoch/${block.epoch}`}
          />
          <Row label="Epoch slot" value={formatNumber(block.epoch_slot)} />
          <Row label="Slot" value={formatNumber(block.slot)} />
          <Row
            label="Time"
            value={formatTimestamp(block.time)}
            hint={relativeTime(block.time, nowMs)}
          />
          <Row label="Size" value={`${formatNumber(block.size)} bytes`} />
          <Row
            label="Slot leader"
            value={truncateMiddle(block.slot_leader, 16, 8)}
            mono
            copyValue={block.slot_leader}
            href={`#/pool/${block.slot_leader}`}
          />
          {block.fees && <Row label="Fees" value={lovelaceToAda(block.fees)} />}
          {block.output && (
            <Row label="Output" value={lovelaceToAda(block.output)} />
          )}
          {block.previous_block && (
            <Row
              label="Previous block"
              value={truncateMiddle(block.previous_block, 18, 12)}
              mono
              copyValue={block.previous_block}
              href={`#/block/${block.previous_block}`}
            />
          )}
          {block.next_block && (
            <Row
              label="Next block"
              value={truncateMiddle(block.next_block, 18, 12)}
              mono
              copyValue={block.next_block}
              href={`#/block/${block.next_block}`}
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
        </Card>

        <Card title="Transactions" badge={`${txs.length} tx`}>
          <TxHashList hashes={txs} />
        </Card>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Transaction                                                         */
/* ------------------------------------------------------------------ */

function UtxoList({
  title,
  utxos,
  kind,
}: {
  title: string;
  utxos: TxUtxos['inputs'] | TxUtxos['outputs'];
  kind: 'input' | 'output';
}) {
  return (
    <Card title={title} badge={`${utxos.length}`}>
      {utxos.length === 0 && <p className="empty-note">None.</p>}
      <ul className="utxo-list">
        {utxos.map((u, i) => (
          <li key={`${u.address}-${u.output_index}-${i}`} className="utxo-item">
            <div className="utxo-head">
              <IdLink
                value={u.address}
                href={`#/address/${u.address}`}
                head={18}
                tail={10}
                label="address"
              />
              <span className="row-hint">
                #{u.output_index}
                {u.collateral && ' · collateral'}
                {u.reference && ' · reference'}
              </span>
            </div>
            <AmountList amounts={u.amount} />
            {kind === 'input' && u.tx_hash && (
              <div className="utxo-sub">
                from tx{' '}
                <a className="mono link" href={`#/tx/${u.tx_hash}`} title={u.tx_hash}>
                  {truncateMiddle(u.tx_hash, 14, 8)}
                </a>
              </div>
            )}
            {kind === 'output' && u.consumed_by_tx && (
              <div className="utxo-sub">
                spent by tx{' '}
                <a
                  className="mono link"
                  href={`#/tx/${u.consumed_by_tx}`}
                  title={u.consumed_by_tx}
                >
                  {truncateMiddle(u.consumed_by_tx, 14, 8)}
                </a>
              </div>
            )}
            {u.data_hash && (
              <div className="utxo-sub mono" title={u.data_hash}>
                datum hash {truncateMiddle(u.data_hash, 14, 8)}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function TxView({ hash }: { hash: string }) {
  const nowMs = useNow();
  const { data, error, loading, retry } = useLoad(async () => {
    const [tx, utxos, metadata] = await Promise.all([
      fetchTx(hash),
      fetchTxUtxos(hash),
      fetchTxMetadata(hash).catch(() => [] as TxMetadata[]),
    ]);
    return { tx, utxos, metadata };
  }, [hash]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { tx, utxos, metadata } = data;
  const certs: [string, number][] = [
    ['Stake certificates', tx.stake_cert_count],
    ['Delegation certificates', tx.delegation_count],
    ['Pool updates', tx.pool_update_count],
    ['Pool retirements', tx.pool_retire_count],
    ['MIR certificates', tx.mir_cert_count],
    ['Withdrawals', tx.withdrawal_count],
    ['Mint / burn events', tx.asset_mint_or_burn_count],
    ['Redeemers', tx.redeemer_count],
  ];

  return (
    <>
      <ViewHeader
        kicker="Transaction"
        title={truncateMiddle(tx.hash, 24, 16)}
        mono
        copyValue={tx.hash}
      />
      <section className="hero-grid">
        <HeroStat
          label="Block"
          value={`#${formatNumber(tx.block_height)}`}
          sub={relativeTime(tx.block_time, nowMs)}
          accent
        />
        <HeroStat label="Fees" value={lovelaceToAda(tx.fees)} />
        <HeroStat
          label="UTxOs"
          value={`${utxos.inputs.length} in · ${utxos.outputs.length} out`}
        />
        <HeroStat
          label="Status"
          value={tx.valid_contract ? 'Valid' : 'Invalid'}
          sub={`size ${formatNumber(tx.size)} bytes`}
        />
      </section>

      <Card title="Transaction details">
        <Row
          label="Hash"
          value={truncateMiddle(tx.hash, 22, 14)}
          mono
          copyValue={tx.hash}
        />
        <Row
          label="Block"
          value={`#${formatNumber(tx.block_height)}`}
          href={`#/block/${tx.block}`}
          hint={truncateMiddle(tx.block, 10, 6)}
        />
        <Row
          label="Time"
          value={formatTimestamp(tx.block_time)}
          hint={relativeTime(tx.block_time, nowMs)}
        />
        <Row label="Slot" value={formatNumber(tx.slot)} />
        <Row label="Index in block" value={formatNumber(tx.index)} />
        <Row label="Fees" value={lovelaceToAda(tx.fees)} />
        <Row label="Deposit" value={lovelaceToAda(tx.deposit)} />
        <Row label="Size" value={`${formatNumber(tx.size)} bytes`} />
        {tx.invalid_before && (
          <Row label="Valid from slot" value={formatNumber(Number(tx.invalid_before))} />
        )}
        {tx.invalid_hereafter && (
          <Row
            label="Valid until slot"
            value={formatNumber(Number(tx.invalid_hereafter))}
          />
        )}
        <div className="row">
          <span className="row-label">Total output</span>
          <AmountList amounts={tx.output_amount} />
        </div>
        {certs
          .filter(([, n]) => n > 0)
          .map(([label, n]) => (
            <Row key={label} label={label} value={formatNumber(n)} />
          ))}
      </Card>

      <div className="grid-2">
        <UtxoList title="Inputs" utxos={utxos.inputs} kind="input" />
        <UtxoList title="Outputs" utxos={utxos.outputs} kind="output" />
      </div>

      {metadata.length > 0 && (
        <Card title="Metadata" badge={`${metadata.length} label${metadata.length === 1 ? '' : 's'}`}>
          {metadata.map((m) => (
            <div key={m.label} className="metadata-block">
              <p className="metadata-label">Label {m.label}</p>
              <pre className="metadata-json">
                {JSON.stringify(m.json_metadata, null, 2)}
              </pre>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Address                                                             */
/* ------------------------------------------------------------------ */

export function AddressView({ address }: { address: string }) {
  const nowMs = useNow();
  const { data, error, loading, retry } = useLoad(async () => {
    const [info, utxos, txs] = await Promise.all([
      fetchAddress(address),
      fetchAddressUtxos(address).catch(() => [] as AddressUtxo[]),
      fetchAddressTxs(address).catch(() => [] as AddressTx[]),
    ]);
    return { info, utxos, txs };
  }, [address]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { info, utxos, txs } = data;
  const ada = info.amount.find((a) => a.unit === 'lovelace');
  const assetCount = info.amount.filter((a) => a.unit !== 'lovelace').length;

  return (
    <>
      <ViewHeader
        kicker="Address"
        title={truncateMiddle(info.address, 26, 16)}
        mono
        copyValue={info.address}
      />
      <section className="hero-grid">
        <HeroStat
          label="Balance"
          value={ada ? lovelaceToAdaCompact(ada.quantity) : '0 ADA'}
          sub={ada ? lovelaceToAda(ada.quantity) : undefined}
          accent
        />
        <HeroStat label="Native assets" value={formatNumber(assetCount)} />
        <HeroStat label="UTxOs shown" value={formatNumber(utxos.length)} />
        <HeroStat
          label="Type"
          value={info.script ? 'Script' : info.type}
          sub={info.stake_address ? 'has stake key' : 'no stake key'}
        />
      </section>

      <Card title="Address details">
        <Row
          label="Address"
          value={truncateMiddle(info.address, 26, 16)}
          mono
          copyValue={info.address}
        />
        <div className="row">
          <span className="row-label">Balance</span>
          <AmountList amounts={info.amount} />
        </div>
        {info.stake_address && (
          <Row
            label="Stake address"
            value={truncateMiddle(info.stake_address, 22, 12)}
            mono
            copyValue={info.stake_address}
            href={`#/stake/${info.stake_address}`}
          />
        )}
        <Row label="Type" value={info.type} />
        <Row label="Script address" value={info.script ? 'Yes' : 'No'} />
      </Card>

      <div className="grid-2">
        <Card title="Recent transactions" badge={`${txs.length} shown`}>
          {txs.length === 0 && (
            <p className="empty-note">No transactions found for this address.</p>
          )}
          <ul className="tx-list">
            {txs.map((t) => (
              <li key={t.tx_hash} className="tx-item">
                <span className="tx-item-main">
                  <a className="mono link" href={`#/tx/${t.tx_hash}`} title={t.tx_hash}>
                    {truncateMiddle(t.tx_hash, 18, 12)}
                  </a>
                  <span className="row-hint">
                    block{' '}
                    <a className="link" href={`#/block/${t.block_height}`}>
                      #{formatNumber(t.block_height)}
                    </a>{' '}
                    · {relativeTime(t.block_time, nowMs)}
                  </span>
                </span>
                <CopyButton value={t.tx_hash} label="transaction hash" />
              </li>
            ))}
          </ul>
        </Card>

        <Card title="UTxOs" badge={`${utxos.length} shown`}>
          {utxos.length === 0 && <p className="empty-note">No UTxOs.</p>}
          <ul className="utxo-list">
            {utxos.map((u) => (
              <li key={`${u.tx_hash}-${u.output_index}`} className="utxo-item">
                <div className="utxo-head">
                  <a
                    className="mono link"
                    href={`#/tx/${u.tx_hash}`}
                    title={u.tx_hash}
                  >
                    {truncateMiddle(u.tx_hash, 16, 10)}
                  </a>
                  <span className="row-hint">#{u.output_index}</span>
                </div>
                <AmountList amounts={u.amount} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Stake account                                                       */
/* ------------------------------------------------------------------ */

export function StakeView({ stake }: { stake: string }) {
  const { data, error, loading, retry } = useLoad(async () => {
    const [account, rewards, addresses] = await Promise.all([
      fetchAccount(stake),
      fetchAccountRewards(stake).catch(() => [] as AccountReward[]),
      fetchAccountAddresses(stake).catch(
        () => [] as { address: string }[],
      ),
    ]);
    return { account, rewards, addresses };
  }, [stake]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { account, rewards, addresses } = data;

  return (
    <>
      <ViewHeader
        kicker="Stake account"
        title={truncateMiddle(account.stake_address, 26, 16)}
        mono
        copyValue={account.stake_address}
      />
      <section className="hero-grid">
        <HeroStat
          label="Controlled amount"
          value={lovelaceToAdaCompact(account.controlled_amount)}
          sub={lovelaceToAda(account.controlled_amount)}
          accent
        />
        <HeroStat
          label="Withdrawable"
          value={lovelaceToAda(account.withdrawable_amount)}
        />
        <HeroStat
          label="Rewards earned"
          value={lovelaceToAda(account.rewards_sum)}
        />
        <HeroStat
          label="Status"
          value={account.registered ? 'Registered' : 'Not registered'}
          sub={account.active ? 'actively delegating' : 'not active'}
        />
      </section>

      <div className="grid-2">
        <Card title="Account details">
          <Row
            label="Stake address"
            value={truncateMiddle(account.stake_address, 22, 12)}
            mono
            copyValue={account.stake_address}
          />
          <Row label="Registered" value={account.registered ? 'Yes' : 'No'} />
          <Row label="Active" value={account.active ? 'Yes' : 'No'} />
          {account.active_epoch != null && (
            <Row
              label="Active since epoch"
              value={formatNumber(account.active_epoch)}
              href={`#/epoch/${account.active_epoch}`}
            />
          )}
          {account.pool_id && (
            <Row
              label="Delegated pool"
              value={truncateMiddle(account.pool_id, 18, 10)}
              mono
              copyValue={account.pool_id}
              href={`#/pool/${account.pool_id}`}
            />
          )}
          <Row
            label="Controlled amount"
            value={lovelaceToAda(account.controlled_amount)}
          />
          <Row label="Rewards sum" value={lovelaceToAda(account.rewards_sum)} />
          <Row
            label="Withdrawals sum"
            value={lovelaceToAda(account.withdrawals_sum)}
          />
          <Row
            label="Withdrawable"
            value={lovelaceToAda(account.withdrawable_amount)}
          />
        </Card>

        <Card title="Recent rewards" badge={`${rewards.length} shown`}>
          {rewards.length === 0 && (
            <p className="empty-note">No rewards recorded for this account.</p>
          )}
          <ul className="tx-list">
            {rewards.map((r, i) => (
              <li key={`${r.epoch}-${i}`} className="tx-item">
                <span className="tx-item-main">
                  <span>
                    Epoch{' '}
                    <a className="link" href={`#/epoch/${r.epoch}`}>
                      {formatNumber(r.epoch)}
                    </a>{' '}
                    · {r.type}
                  </span>
                  <span className="row-hint">
                    pool{' '}
                    <a className="mono link" href={`#/pool/${r.pool_id}`} title={r.pool_id}>
                      {truncateMiddle(r.pool_id, 12, 6)}
                    </a>
                  </span>
                </span>
                <strong>{lovelaceToAda(r.amount)}</strong>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Addresses" badge={`${addresses.length} shown`}>
        {addresses.length === 0 && <p className="empty-note">No addresses.</p>}
        <ul className="tx-list">
          {addresses.map((a) => (
            <li key={a.address} className="tx-item">
              <IdLink
                value={a.address}
                href={`#/address/${a.address}`}
                head={26}
                tail={14}
                label="address"
              />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Stake pools                                                         */
/* ------------------------------------------------------------------ */

export function PoolsView() {
  const [filter, setFilter] = useState('');
  const [showCount, setShowCount] = useState(50);
  const { data, error, loading, retry } = useLoad(fetchAllPools, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = filter.trim().toLowerCase();
    if (!q) return data;
    return data.filter(
      (p) =>
        p.pool_id.toLowerCase().includes(q) ||
        (p.metadata?.ticker ?? '').toLowerCase().includes(q) ||
        (p.metadata?.name ?? '').toLowerCase().includes(q),
    );
  }, [data, filter]);

  return (
    <>
      <ViewHeader kicker="Stake pools" title="Pool leaderboard" />
      {loading && !data && <SkeletonCards count={3} />}
      {error && !data && <ErrorState message={error} onRetry={retry} />}
      {data && (
        <Card
          title="Pools by live stake"
          badge={`${formatNumber(data.length)} pools`}
        >
          <input
            className="filter-input"
            type="search"
            placeholder="Filter by ticker, name, or pool id…"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setShowCount(50);
            }}
            aria-label="Filter pools"
          />
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Pool</th>
                  <th>Live stake</th>
                  <th>Saturation</th>
                  <th>Blocks</th>
                  <th>Margin</th>
                  <th>Fixed cost</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, showCount).map((p, i) => (
                  <tr key={p.pool_id}>
                    <td>{i + 1}</td>
                    <td>
                      <a className="link strong" href={`#/pool/${p.pool_id}`}>
                        {p.metadata?.ticker
                          ? `[${p.metadata.ticker}] ${p.metadata.name ?? ''}`
                          : truncateMiddle(p.pool_id, 14, 8)}
                      </a>
                      <div className="row-hint mono">
                        {truncateMiddle(p.pool_id, 16, 8)}
                      </div>
                    </td>
                    <td>{lovelaceToAdaCompact(p.live_stake)}</td>
                    <td>
                      <span className="sat-cell">
                        <span className="sat-track">
                          <span
                            className={
                              p.live_saturation > 1
                                ? 'sat-fill sat-over'
                                : 'sat-fill'
                            }
                            style={{
                              width: `${Math.min(100, p.live_saturation * 100)}%`,
                            }}
                          />
                        </span>
                        {(p.live_saturation * 100).toFixed(1)}%
                      </span>
                    </td>
                    <td>{formatNumber(p.blocks_minted)}</td>
                    <td>{(p.margin_cost * 100).toFixed(2)}%</td>
                    <td>{lovelaceToAda(p.fixed_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && (
            <p className="empty-note">No pools match “{filter}”.</p>
          )}
          {filtered.length > showCount && (
            <button
              type="button"
              className="expand-toggle"
              onClick={() => setShowCount((c) => c + 50)}
            >
              Show more ({formatNumber(filtered.length - showCount)} remaining)
            </button>
          )}
        </Card>
      )}
    </>
  );
}

export function PoolView({ poolId }: { poolId: string }) {
  const { data, error, loading, retry } = useLoad(async () => {
    const [pool, metadata, blocks, history, delegators] = await Promise.all([
      fetchPool(poolId),
      fetchPoolMetadata(poolId),
      fetchPoolBlocks(poolId).catch(() => [] as string[]),
      fetchPoolHistory(poolId).catch(() => [] as PoolHistory[]),
      fetchPoolDelegators(poolId).catch(
        () => [] as { address: string; live_stake: string }[],
      ),
    ]);
    return { pool, metadata, blocks, history, delegators };
  }, [poolId]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { pool, metadata, blocks, history, delegators } = data;
  const title = metadata?.ticker
    ? `[${metadata.ticker}] ${metadata.name ?? ''}`.trim()
    : truncateMiddle(pool.pool_id, 22, 12);

  return (
    <>
      <ViewHeader
        kicker="Stake pool"
        title={title}
        copyValue={pool.pool_id}
      >
        {metadata?.description && (
          <p className="view-description">{metadata.description}</p>
        )}
      </ViewHeader>

      <section className="hero-grid">
        <HeroStat
          label="Live stake"
          value={lovelaceToAdaCompact(pool.live_stake)}
          sub={`${(pool.live_saturation * 100).toFixed(1)}% saturated`}
          accent
        />
        <HeroStat
          label="Delegators"
          value={formatNumber(pool.live_delegators)}
        />
        <HeroStat
          label="Blocks minted"
          value={formatNumber(pool.blocks_minted)}
          sub={`${formatNumber(pool.blocks_epoch)} this epoch`}
        />
        <HeroStat
          label="Margin"
          value={`${(pool.margin_cost * 100).toFixed(2)}%`}
          sub={`fixed ${lovelaceToAda(pool.fixed_cost)}`}
        />
      </section>

      <div className="grid-2">
        <Card title="Pool details">
          <Row
            label="Pool id"
            value={truncateMiddle(pool.pool_id, 20, 12)}
            mono
            copyValue={pool.pool_id}
          />
          {metadata?.ticker && <Row label="Ticker" value={metadata.ticker} />}
          {metadata?.name && <Row label="Name" value={metadata.name} />}
          {metadata?.homepage && (
            <Row label="Homepage" value={metadata.homepage} />
          )}
          <Row label="Live stake" value={lovelaceToAda(pool.live_stake)} />
          <Row label="Active stake" value={lovelaceToAda(pool.active_stake)} />
          <Row
            label="Live saturation"
            value={`${(pool.live_saturation * 100).toFixed(2)}%`}
          />
          <Row label="Declared pledge" value={lovelaceToAda(pool.declared_pledge)} />
          <Row label="Live pledge" value={lovelaceToAda(pool.live_pledge)} />
          <Row label="Margin" value={`${(pool.margin_cost * 100).toFixed(2)}%`} />
          <Row label="Fixed cost" value={lovelaceToAda(pool.fixed_cost)} />
          <Row
            label="Reward account"
            value={truncateMiddle(pool.reward_account, 20, 12)}
            mono
            copyValue={pool.reward_account}
            href={`#/stake/${pool.reward_account}`}
          />
          <Row
            label="VRF key"
            value={truncateMiddle(pool.vrf_key, 18, 12)}
            mono
            copyValue={pool.vrf_key}
          />
        </Card>

        <Card title="Recent blocks minted" badge={`${blocks.length} shown`}>
          {blocks.length === 0 && (
            <p className="empty-note">No blocks minted yet.</p>
          )}
          <ul className="tx-list">
            {blocks.map((hash) => (
              <li key={hash} className="tx-item">
                <IdLink
                  value={hash}
                  href={`#/block/${hash}`}
                  head={20}
                  tail={12}
                  label="block hash"
                />
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Epoch history" badge="recent epochs">
          {history.length === 0 && <p className="empty-note">No history.</p>}
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Epoch</th>
                  <th>Blocks</th>
                  <th>Active stake</th>
                  <th>Delegators</th>
                  <th>Rewards</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.epoch}>
                    <td>
                      <a className="link" href={`#/epoch/${h.epoch}`}>
                        {formatNumber(h.epoch)}
                      </a>
                    </td>
                    <td>{formatNumber(h.blocks)}</td>
                    <td>{lovelaceToAdaCompact(h.active_stake)}</td>
                    <td>{formatNumber(h.delegators_count)}</td>
                    <td>{lovelaceToAda(h.rewards)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Top delegators" badge={`${delegators.length} shown`}>
          {delegators.length === 0 && (
            <p className="empty-note">No delegators.</p>
          )}
          <ul className="tx-list">
            {delegators.map((d) => (
              <li key={d.address} className="tx-item">
                <IdLink
                  value={d.address}
                  href={`#/stake/${d.address}`}
                  head={18}
                  tail={10}
                  label="stake address"
                />
                <strong>{lovelaceToAdaCompact(d.live_stake)}</strong>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Asset                                                               */
/* ------------------------------------------------------------------ */

export function AssetView({ unit }: { unit: string }) {
  const { data, error, loading, retry } = useLoad(async () => {
    const [asset, holders] = await Promise.all([
      fetchAsset(unit),
      fetchAssetAddresses(unit).catch(
        () => [] as { address: string; quantity: string }[],
      ),
    ]);
    return { asset, holders };
  }, [unit]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { asset, holders } = data;
  const { name } = splitAssetUnit(asset.asset);
  const displayName =
    asset.metadata?.name ?? asset.onchain_metadata?.name?.toString() ?? name;

  return (
    <>
      <ViewHeader
        kicker="Native asset"
        title={displayName ?? truncateMiddle(asset.asset, 22, 12)}
        copyValue={asset.asset}
      />
      <section className="hero-grid">
        <HeroStat
          label="Total quantity"
          value={formatQuantity(asset.quantity)}
          accent
        />
        <HeroStat
          label="Mint / burn events"
          value={formatNumber(asset.mint_or_burn_count)}
        />
        <HeroStat label="Holders shown" value={formatNumber(holders.length)} />
        <HeroStat
          label="Fingerprint"
          value={truncateMiddle(asset.fingerprint, 12, 8)}
          sub="CIP-14"
        />
      </section>

      <div className="grid-2">
        <Card title="Asset details">
          <Row
            label="Unit"
            value={truncateMiddle(asset.asset, 22, 14)}
            mono
            copyValue={asset.asset}
          />
          <Row
            label="Policy id"
            value={truncateMiddle(asset.policy_id, 22, 14)}
            mono
            copyValue={asset.policy_id}
          />
          {asset.asset_name && (
            <Row
              label="Asset name (hex)"
              value={truncateMiddle(asset.asset_name, 22, 14)}
              mono
              copyValue={asset.asset_name}
              hint={name ?? undefined}
            />
          )}
          <Row
            label="Fingerprint"
            value={asset.fingerprint}
            mono
            copyValue={asset.fingerprint}
          />
          <Row label="Quantity" value={formatQuantity(asset.quantity)} />
          <Row
            label="Initial mint tx"
            value={truncateMiddle(asset.initial_mint_tx_hash, 20, 12)}
            mono
            copyValue={asset.initial_mint_tx_hash}
            href={`#/tx/${asset.initial_mint_tx_hash}`}
          />
          {asset.metadata?.ticker && (
            <Row label="Ticker" value={asset.metadata.ticker} />
          )}
          {asset.metadata?.description && (
            <Row label="Description" value={asset.metadata.description} />
          )}
        </Card>

        <Card title="Holders" badge={`${holders.length} shown`}>
          {holders.length === 0 && <p className="empty-note">No holders.</p>}
          <ul className="tx-list">
            {holders.map((h) => (
              <li key={h.address} className="tx-item">
                <IdLink
                  value={h.address}
                  href={`#/address/${h.address}`}
                  head={18}
                  tail={10}
                  label="address"
                />
                <strong>{formatQuantity(h.quantity)}</strong>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {asset.onchain_metadata && (
        <Card title="On-chain metadata">
          <pre className="metadata-json">
            {JSON.stringify(asset.onchain_metadata, null, 2)}
          </pre>
        </Card>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Epoch                                                               */
/* ------------------------------------------------------------------ */

export function EpochView({ epochNumber }: { epochNumber: number }) {
  const nowMs = useNow();
  const { data, error, loading, retry } = useLoad(async () => {
    const [epoch, hashes] = await Promise.all([
      fetchEpoch(epochNumber),
      fetchEpochBlocks(epochNumber).catch(() => [] as string[]),
    ]);
    return { epoch, hashes };
  }, [epochNumber]);

  if (loading && !data) return <SkeletonCards />;
  if (error && !data) return <ErrorState message={error} onRetry={retry} />;
  if (!data) return null;
  const { epoch, hashes } = data;
  const progress = Math.min(
    100,
    Math.max(
      0,
      ((nowMs / 1000 - epoch.start_time) / (epoch.end_time - epoch.start_time)) *
        100,
    ),
  );
  const isCurrent = progress < 100 && nowMs / 1000 >= epoch.start_time;

  return (
    <>
      <ViewHeader kicker="Epoch" title={formatNumber(epoch.epoch)}>
        <div className="view-nav">
          <a className="chip-link" href={`#/epoch/${epoch.epoch - 1}`}>
            ← Epoch {formatNumber(epoch.epoch - 1)}
          </a>
          <a className="chip-link" href={`#/epoch/${epoch.epoch + 1}`}>
            Epoch {formatNumber(epoch.epoch + 1)} →
          </a>
        </div>
      </ViewHeader>

      <section className="hero-grid">
        <HeroStat
          label="Blocks"
          value={formatNumber(epoch.block_count)}
          accent
        />
        <HeroStat label="Transactions" value={formatNumber(epoch.tx_count)} />
        <HeroStat
          label="Active stake"
          value={
            epoch.active_stake ? lovelaceToAdaCompact(epoch.active_stake) : '—'
          }
        />
        <HeroStat
          label={isCurrent ? 'Ends in' : 'Status'}
          value={isCurrent ? durationUntil(epoch.end_time, nowMs) : 'Complete'}
          sub={isCurrent ? `${progress.toFixed(1)}% complete` : undefined}
        />
      </section>

      <div className="grid-2">
        <Card title="Epoch details">
          <Row label="Start" value={formatTimestamp(epoch.start_time)} />
          <Row label="End" value={formatTimestamp(epoch.end_time)} />
          <Row
            label="First block"
            value={formatTimestamp(epoch.first_block_time)}
          />
          <Row
            label="Last block"
            value={formatTimestamp(epoch.last_block_time)}
            hint={relativeTime(epoch.last_block_time, nowMs)}
          />
          {epoch.output && (
            <Row label="Output" value={lovelaceToAda(epoch.output)} />
          )}
          {epoch.fees && <Row label="Fees" value={lovelaceToAda(epoch.fees)} />}
          {epoch.active_stake && (
            <Row
              label="Active stake"
              value={lovelaceToAda(epoch.active_stake)}
            />
          )}
        </Card>

        <Card title="Latest blocks in epoch" badge={`${hashes.length} shown`}>
          {hashes.length === 0 && <p className="empty-note">No blocks.</p>}
          <ul className="tx-list">
            {hashes.map((hash) => (
              <li key={hash} className="tx-item">
                <IdLink
                  value={hash}
                  href={`#/block/${hash}`}
                  head={20}
                  tail={12}
                  label="block hash"
                />
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
