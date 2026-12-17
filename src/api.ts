import axios, { AxiosError } from 'axios';

/**
 * API service layer.
 *
 * The frontend only ever calls relative /api/* URLs. In local dev those are
 * handled by the Vite middleware in vite.config.ts; on Netlify they are
 * rewritten to the function in netlify/functions/api.ts. Both attach the
 * DEMETER_API_KEY server-side, so no credential exists in this bundle.
 *
 * Every endpoint used here was verified against the live Demeter Preview
 * API before being added to the proxy allowlists.
 */

export interface Block {
  /** Block creation time, Unix seconds. */
  time: number;
  height: number;
  hash: string;
  slot: number;
  epoch: number;
  epoch_slot: number;
  slot_leader: string;
  size: number;
  tx_count: number;
  output: string | null;
  fees: string | null;
  block_vrf: string | null;
  op_cert: string | null;
  op_cert_counter: string | null;
  previous_block: string | null;
  next_block: string | null;
  confirmations: number;
}

export interface LatestEpoch {
  epoch: number;
  start_time: number;
  end_time: number;
  first_block_time: number;
  last_block_time: number;
  block_count: number;
  tx_count: number;
  output: string | null;
  fees: string | null;
  active_stake: string | null;
}

export interface EpochParameters {
  epoch: number;
  min_fee_a: number;
  min_fee_b: number;
  max_block_size: number;
  max_tx_size: number;
  max_block_header_size: number;
  key_deposit: string;
  pool_deposit: string;
  e_max: number;
  n_opt: number;
  a0: number;
  rho: number;
  tau: number;
  decentralisation_param: number;
  protocol_major_ver: number;
  protocol_minor_ver: number;
  min_pool_cost: string;
  price_mem: number | null;
  price_step: number | null;
  max_tx_ex_mem: string | null;
  max_tx_ex_steps: string | null;
  max_block_ex_mem: string | null;
  max_block_ex_steps: string | null;
  max_val_size: string | null;
  collateral_percent: number | null;
  max_collateral_inputs: number | null;
  coins_per_utxo_size: string | null;
}

export interface NetworkInfo {
  supply: {
    max: string;
    total: string;
    circulating: string;
    locked: string;
    treasury: string;
    reserves: string;
  };
  stake: {
    live: string;
    active: string;
  };
}

export interface GenesisInfo {
  active_slots_coefficient: number;
  update_quorum: number;
  max_lovelace_supply: string;
  network_magic: number;
  epoch_length: number;
  system_start: number;
  slots_per_kes_period: number;
  slot_length: number;
  max_kes_evolutions: number;
  security_param: number;
}

export interface DashboardData {
  block: Block;
  epoch: LatestEpoch;
  parameters: EpochParameters;
  network: NetworkInfo;
  healthy: boolean;
  genesis: GenesisInfo;
  /** Transaction hashes in the latest block (often empty on Preview). */
  latestBlockTxs: string[];
  /** Most recent blocks in the current epoch, newest first, with detail. */
  recentBlocks: Block[];
  /** Transaction hashes from the most recent blocks that have any. */
  recentTxs: { hash: string; blockHeight: number; blockTime: number }[];
}

const client = axios.create({
  baseURL: '/api',
  timeout: 15_000,
  headers: { Accept: 'application/json' },
});

/** Turn an Axios failure into a short, human-readable message. */
export function describeError(err: unknown): string {
  if (err instanceof AxiosError) {
    const serverError = (err.response?.data as { error?: string } | undefined)
      ?.error;
    if (serverError) return serverError;
    if (err.response) {
      return `API request failed with status ${err.response.status} ${err.response.statusText}.`;
    }
    if (err.code === 'ECONNABORTED') {
      return 'API request timed out. Check your connection and try again.';
    }
    return 'Could not reach the API proxy. Is the dev server / Netlify function running?';
  }
  return err instanceof Error ? err.message : 'An unexpected error occurred.';
}

export async function fetchDashboardData(): Promise<DashboardData> {
  const [block, epoch, parameters, network, health, genesis, txs] =
    await Promise.all([
      client.get<Block>('/blocks/latest'),
      client.get<LatestEpoch>('/epochs/latest'),
      client.get<EpochParameters>('/epochs/latest/parameters'),
      client.get<NetworkInfo>('/network'),
      client.get<{ is_healthy: boolean }>('/health'),
      client.get<GenesisInfo>('/genesis'),
      client.get<string[]>('/blocks/latest/txs'),
    ]);

  // Recent blocks depend on the current epoch number, so this follows.
  // Detail for each is fetched in parallel; failures degrade to an
  // empty list rather than failing the whole dashboard.
  let recentBlocks: Block[] = [];
  try {
    const recent = await client.get<string[]>(
      `/epochs/${epoch.data.epoch}/blocks`,
      { params: { count: 12, order: 'desc' } },
    );
    const settled = await Promise.allSettled(
      recent.data.map((hash) => fetchBlock(hash)),
    );
    recentBlocks = settled
      .filter(
        (r): r is PromiseFulfilledResult<Block> => r.status === 'fulfilled',
      )
      .map((r) => r.value)
      .sort((a, b) => b.height - a.height);
  } catch {
    recentBlocks = [];
  }

  // Recent transactions: pull tx hashes from the newest blocks that
  // contain any (Preview blocks are often empty).
  const recentTxs: DashboardData['recentTxs'] = [];
  try {
    const withTxs = recentBlocks.filter((b) => b.tx_count > 0).slice(0, 4);
    const lists = await Promise.allSettled(
      withTxs.map(async (b) => ({
        block: b,
        hashes: (await client.get<string[]>(`/blocks/${b.hash}/txs`)).data,
      })),
    );
    for (const r of lists) {
      if (r.status !== 'fulfilled') continue;
      for (const hash of r.value.hashes) {
        recentTxs.push({
          hash,
          blockHeight: r.value.block.height,
          blockTime: r.value.block.time,
        });
      }
    }
  } catch {
    /* recent txs are best-effort */
  }

  return {
    block: block.data,
    epoch: epoch.data,
    parameters: parameters.data,
    network: network.data,
    healthy: health.data.is_healthy,
    genesis: genesis.data,
    latestBlockTxs: txs.data,
    recentBlocks,
    recentTxs: recentTxs.slice(0, 10),
  };
}

/** Latest block only — the 3D constellation's heartbeat poll. */
export const fetchLatestBlock = () => get<Block>('/blocks/latest');
export const fetchLatestEpoch = () => get<LatestEpoch>('/epochs/latest');
export const fetchNetwork = () => get<NetworkInfo>('/network');

/** Fetch one block's full detail (used by the expandable recent-blocks list). */
export async function fetchBlock(hash: string): Promise<Block> {
  const res = await client.get<Block>(`/blocks/${hash}`);
  return res.data;
}

/* ------------------------------------------------------------------ */
/* Detail-view types and fetchers. Every endpoint below was verified   */
/* against the live Demeter Preview API before being allowlisted.     */
/* ------------------------------------------------------------------ */

export interface Amount {
  unit: string;
  quantity: string;
}

export interface Tx {
  hash: string;
  block: string;
  block_height: number;
  block_time: number;
  slot: number;
  index: number;
  output_amount: Amount[];
  fees: string;
  deposit: string;
  size: number;
  invalid_before: string | null;
  invalid_hereafter: string | null;
  utxo_count: number;
  withdrawal_count: number;
  mir_cert_count: number;
  delegation_count: number;
  stake_cert_count: number;
  pool_update_count: number;
  pool_retire_count: number;
  asset_mint_or_burn_count: number;
  redeemer_count: number;
  valid_contract: boolean;
  treasury_donation: string;
}

export interface TxUtxo {
  address: string;
  amount: Amount[];
  output_index: number;
  data_hash: string | null;
  inline_datum: string | null;
  reference_script_hash: string | null;
  collateral: boolean;
  reference: boolean;
  tx_hash?: string;
  consumed_by_tx?: string | null;
}

export interface TxUtxos {
  hash: string;
  inputs: TxUtxo[];
  outputs: TxUtxo[];
}

export interface TxMetadata {
  label: string;
  json_metadata: unknown;
}

export interface AddressInfo {
  address: string;
  amount: Amount[];
  stake_address: string | null;
  type: string;
  script: boolean;
}

export interface AddressUtxo {
  tx_hash: string;
  tx_index: number;
  output_index: number;
  amount: Amount[];
  block: string;
  data_hash: string | null;
  inline_datum: string | null;
  reference_script_hash: string | null;
}

export interface AddressTx {
  tx_hash: string;
  tx_index: number;
  block_height: number;
  block_time: number;
}

export interface Account {
  stake_address: string;
  active: boolean;
  registered: boolean;
  active_epoch: number | null;
  controlled_amount: string;
  rewards_sum: string;
  withdrawals_sum: string;
  reserves_sum: string;
  treasury_sum: string;
  withdrawable_amount: string;
  pool_id: string | null;
  drep_id: string | null;
}

export interface AccountReward {
  epoch: number;
  amount: string;
  pool_id: string;
  type: string;
}

export interface Pool {
  pool_id: string;
  hex: string;
  vrf_key: string;
  blocks_minted: number;
  blocks_epoch: number;
  live_stake: string;
  live_size: number;
  live_saturation: number;
  live_delegators: number;
  active_stake: string;
  active_size: number;
  active_saturation: number;
  declared_pledge: string;
  live_pledge: string;
  margin_cost: number;
  fixed_cost: string;
  reward_account: string;
  owners: string[];
  registration: string[];
  retirement: string[];
}

export interface PoolMetadata {
  pool_id: string;
  hex: string;
  url: string | null;
  hash: string | null;
  ticker: string | null;
  name: string | null;
  description: string | null;
  homepage: string | null;
}

export interface PoolExtended {
  pool_id: string;
  hex: string;
  active_stake: string;
  live_stake: string;
  live_saturation: number;
  blocks_minted: number;
  declared_pledge: string;
  margin_cost: number;
  fixed_cost: string;
  metadata: {
    ticker?: string | null;
    name?: string | null;
    description?: string | null;
    homepage?: string | null;
  } | null;
}

export interface PoolHistory {
  epoch: number;
  blocks: number;
  active_stake: string;
  active_size: number;
  delegators_count: number;
  rewards: string;
  fees: string;
}

export interface Asset {
  asset: string;
  policy_id: string;
  asset_name: string | null;
  fingerprint: string;
  quantity: string;
  initial_mint_tx_hash: string;
  mint_or_burn_count: number;
  onchain_metadata: Record<string, unknown> | null;
  metadata: {
    name?: string;
    ticker?: string;
    description?: string;
    decimals?: number;
  } | null;
}

async function get<T>(
  path: string,
  params?: Record<string, string | number>,
): Promise<T> {
  const res = await client.get<T>(path, { params });
  return res.data;
}

export const fetchBlockTxs = (hash: string) =>
  get<string[]>(`/blocks/${hash}/txs`);
export const fetchTx = (hash: string) => get<Tx>(`/txs/${hash}`);
export const fetchTxUtxos = (hash: string) =>
  get<TxUtxos>(`/txs/${hash}/utxos`);
export const fetchTxMetadata = (hash: string) =>
  get<TxMetadata[]>(`/txs/${hash}/metadata`);
export const fetchAddress = (address: string) =>
  get<AddressInfo>(`/addresses/${address}`);
export const fetchAddressUtxos = (address: string) =>
  get<AddressUtxo[]>(`/addresses/${address}/utxos`, {
    count: 25,
    order: 'desc',
  });
export const fetchAddressTxs = (address: string) =>
  get<AddressTx[]>(`/addresses/${address}/transactions`, {
    count: 25,
    order: 'desc',
  });
export const fetchAccount = (stake: string) =>
  get<Account>(`/accounts/${stake}`);
export const fetchAccountRewards = (stake: string) =>
  get<AccountReward[]>(`/accounts/${stake}/rewards`, {
    count: 10,
    order: 'desc',
  });
export const fetchAccountAddresses = (stake: string) =>
  get<{ address: string }[]>(`/accounts/${stake}/addresses`, { count: 25 });
export const fetchPool = (poolId: string) => get<Pool>(`/pools/${poolId}`);
export const fetchPoolMetadata = (poolId: string) =>
  get<PoolMetadata>(`/pools/${poolId}/metadata`).catch(() => null);
export const fetchPoolBlocks = (poolId: string) =>
  get<string[]>(`/pools/${poolId}/blocks`, { count: 10, order: 'desc' });
export const fetchPoolHistory = (poolId: string) =>
  get<PoolHistory[]>(`/pools/${poolId}/history`, {
    count: 8,
    order: 'desc',
  });
export const fetchPoolDelegators = (poolId: string) =>
  get<{ address: string; live_stake: string }[]>(
    `/pools/${poolId}/delegators`,
    { count: 10, order: 'desc' },
  );
export const fetchAsset = (unit: string) => get<Asset>(`/assets/${unit}`);
export const fetchAssetAddresses = (unit: string) =>
  get<{ address: string; quantity: string }[]>(`/assets/${unit}/addresses`, {
    count: 10,
    order: 'desc',
  });
export const fetchEpoch = (epoch: number) =>
  get<LatestEpoch>(`/epochs/${epoch}`);
export const fetchEpochBlocks = (epoch: number) =>
  get<string[]>(`/epochs/${epoch}/blocks`, { count: 25, order: 'desc' });

/**
 * All stake pools (Preview has ~750), paged through /pools/extended and
 * sorted by live stake descending. Fetched once per visit to the pools
 * view — never on the 30s home refresh.
 */
export async function fetchAllPools(): Promise<PoolExtended[]> {
  const all: PoolExtended[] = [];
  // Pages fetched in parallel batches — sequential paging of ~750 pools
  // was the slowest load in the app.
  for (let start = 1; start <= 20; start += 8) {
    const pages = Array.from(
      { length: Math.min(8, 21 - start) },
      (_, i) => start + i,
    );
    const batches = await Promise.all(
      pages.map((page) =>
        get<PoolExtended[]>('/pools/extended', { count: 100, page }),
      ),
    );
    let done = false;
    for (const batch of batches) {
      all.push(...batch);
      if (batch.length < 100) done = true;
    }
    if (done) break;
  }
  return all.sort((a, b) => {
    const diff = BigInt(b.live_stake) - BigInt(a.live_stake);
    return diff > 0n ? 1 : diff < 0n ? -1 : 0;
  });
}

/**
 * Resolve a 64-hex search term, which could be a block or a tx hash.
 * Returns the route to navigate to, or null if neither exists.
 */
export async function resolveHashRoute(
  hash: string,
): Promise<string | null> {
  const [tx, block] = await Promise.allSettled([
    fetchTx(hash),
    fetchBlock(hash),
  ]);
  if (tx.status === 'fulfilled') return `/tx/${hash}`;
  if (block.status === 'fulfilled') return `/block/${hash}`;
  return null;
}
