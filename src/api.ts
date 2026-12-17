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
  /** Most recent block hashes in the current epoch, newest first. */
  recentBlockHashes: string[];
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

  // Recent blocks depend on the current epoch number, so this one follows.
  // If it fails the dashboard still renders with an empty list.
  let recentBlockHashes: string[] = [];
  try {
    const recent = await client.get<string[]>(
      `/epochs/${epoch.data.epoch}/blocks`,
      { params: { count: 8, order: 'desc' } },
    );
    recentBlockHashes = recent.data;
  } catch {
    recentBlockHashes = [];
  }

  return {
    block: block.data,
    epoch: epoch.data,
    parameters: parameters.data,
    network: network.data,
    healthy: health.data.is_healthy,
    genesis: genesis.data,
    latestBlockTxs: txs.data,
    recentBlockHashes,
  };
}

/** Fetch one block's full detail (used by the expandable recent-blocks list). */
export async function fetchBlock(hash: string): Promise<Block> {
  const res = await client.get<Block>(`/blocks/${hash}`);
  return res.data;
}
