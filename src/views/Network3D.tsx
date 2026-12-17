import { useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchAllPools,
  fetchLatestBlock,
  fetchLatestEpoch,
  fetchNetwork,
  type Block,
  type LatestEpoch,
  type NetworkInfo,
} from '../api';
import {
  formatNumber,
  lovelaceToAdaCompact,
  relativeTime,
  truncateMiddle,
} from '../format';
import { navigate, useNow } from '../router';
import {
  Constellation,
  type ConstellationPool,
  type HoverEvent,
} from '../three/constellation';

/**
 * The Pool Constellation: an immersive 3D view of the Preview network.
 * Pools are glowing orbs (size = live stake, colour = saturation) in a
 * spiral galaxy; every new block pulses from the core and flares its
 * slot-leader pool. Clicking a pool opens its explorer detail page.
 *
 * This module (and three.js with it) is lazy-loaded from App.tsx so the
 * main explorer bundle stays lean.
 */

const POOL_COUNT = 240;
const BLOCK_POLL_MS = 12_000;

interface BlockEvent {
  height: number;
  txCount: number;
  leaderTicker: string | null;
  leaderPoolId: string;
  at: number;
}

export default function Network3D() {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Constellation | null>(null);
  const poolsRef = useRef<ConstellationPool[]>([]);
  const lastHeightRef = useRef<number | null>(null);
  const pollingRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [hover, setHover] = useState<HoverEvent | null>(null);
  const [block, setBlock] = useState<Block | null>(null);
  const [epoch, setEpoch] = useState<LatestEpoch | null>(null);
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [poolTotal, setPoolTotal] = useState(0);
  const [labelsOn, setLabelsOn] = useState(true);
  const [blockEvent, setBlockEvent] = useState<BlockEvent | null>(null);
  const nowMs = useNow();

  // Scene lifecycle + initial data load.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let scene: Constellation | null = null;
    let cancelled = false;

    try {
      scene = new Constellation(mount, {
        reducedMotion: window.matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches,
        onHover: setHover,
        onSelect: (pool) => navigate(`/pool/${pool.poolId}`),
      });
      sceneRef.current = scene;
    } catch {
      setWebglFailed(true);
      setLoading(false);
      return;
    }

    // HUD stats land first; the pool galaxy follows when paging finishes.
    (async () => {
      try {
        const [latestBlock, latestEpoch, networkInfo] = await Promise.all([
          fetchLatestBlock(),
          fetchLatestEpoch(),
          fetchNetwork(),
        ]);
        if (cancelled || !scene) return;
        scene.setEpochProgress(
          (Date.now() / 1000 - latestEpoch.start_time) /
            (latestEpoch.end_time - latestEpoch.start_time),
        );
        lastHeightRef.current = latestBlock.height;
        setBlock(latestBlock);
        setEpoch(latestEpoch);
        setNetwork(networkInfo);
      } catch (err) {
        if (!cancelled) setError(describeError(err));
      }
    })();

    (async () => {
      try {
        const allPools = await fetchAllPools();
        if (cancelled || !scene) return;
        const pools: ConstellationPool[] = allPools
          .filter((p) => BigInt(p.live_stake) > 0n)
          .slice(0, POOL_COUNT)
          .map((p) => ({
            poolId: p.pool_id,
            ticker: p.metadata?.ticker ?? null,
            name: p.metadata?.name ?? null,
            liveStakeAda: Number(p.live_stake) / 1_000_000,
            saturation: p.live_saturation,
            blocksMinted: p.blocks_minted,
          }));
        poolsRef.current = pools;
        setPoolTotal(allPools.length);
        scene.setPools(pools);
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(describeError(err));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      scene?.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Live heartbeat: poll for new blocks; pulse the constellation.
  useEffect(() => {
    const tick = async () => {
      if (pollingRef.current || document.hidden) return;
      pollingRef.current = true;
      try {
        const latest = await fetchLatestBlock();
        setBlock(latest);
        setError(null);
        if (
          lastHeightRef.current !== null &&
          latest.height > lastHeightRef.current
        ) {
          const leader = poolsRef.current.find(
            (p) => p.poolId === latest.slot_leader,
          );
          sceneRef.current?.pulseBlock(latest.slot_leader, latest.tx_count);
          setBlockEvent({
            height: latest.height,
            txCount: latest.tx_count,
            leaderTicker: leader?.ticker ?? null,
            leaderPoolId: latest.slot_leader,
            at: Date.now(),
          });
          // Epoch progress ring + HUD stats ride along with block events.
          const [latestEpoch, networkInfo] = await Promise.all([
            fetchLatestEpoch(),
            fetchNetwork(),
          ]);
          setEpoch(latestEpoch);
          setNetwork(networkInfo);
          sceneRef.current?.setEpochProgress(
            (Date.now() / 1000 - latestEpoch.start_time) /
              (latestEpoch.end_time - latestEpoch.start_time),
          );
        }
        lastHeightRef.current = latest.height;
      } catch (err) {
        // Keep the scene and last good HUD data; just surface the error.
        setError(describeError(err));
      } finally {
        pollingRef.current = false;
      }
    };
    const id = setInterval(() => void tick(), BLOCK_POLL_MS);
    return () => clearInterval(id);
  }, []);

  // Auto-dismiss the new-block banner.
  useEffect(() => {
    if (!blockEvent) return;
    const id = setTimeout(() => setBlockEvent(null), 9000);
    return () => clearTimeout(id);
  }, [blockEvent]);

  const toggleLabels = () => {
    const next = !labelsOn;
    setLabelsOn(next);
    sceneRef.current?.setLabelsVisible(next);
  };

  if (webglFailed) {
    return (
      <section className="card error-state">
        <h2>3D view unavailable</h2>
        <p>
          Your browser could not start WebGL, which the Pool Constellation
          needs. The rest of the explorer works as usual.
        </p>
        <a className="chip-link" href="#/pools">
          Browse stake pools instead →
        </a>
      </section>
    );
  }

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
      : null;

  return (
    <section className="network3d" aria-label="3D stake pool constellation">
      <div className="network3d-stage" ref={mountRef}>
        {/* HUD: title + live stats */}
        <div className="network3d-hud network3d-hud-top">
          <div className="network3d-title">
            <h2>Pool Constellation</h2>
            <p>
              Top {Math.min(POOL_COUNT, poolTotal || POOL_COUNT)} of{' '}
              {poolTotal ? formatNumber(poolTotal) : '…'} Preview stake
              pools, live
            </p>
          </div>
          <div className="network3d-stats">
            <div className="network3d-stat">
              <span className="network3d-stat-label">Epoch</span>
              <strong>
                {epoch ? formatNumber(epoch.epoch) : '…'}
                {epochProgress != null &&
                  ` · ${epochProgress.toFixed(1)}%`}
              </strong>
            </div>
            <div className="network3d-stat">
              <span className="network3d-stat-label">Block</span>
              <strong>
                {block ? `#${formatNumber(block.height)}` : '…'}
              </strong>
              <span className="network3d-stat-sub">
                {block ? relativeTime(block.time, nowMs) : ''}
              </span>
            </div>
            <div className="network3d-stat">
              <span className="network3d-stat-label">Slot</span>
              <strong>{block ? formatNumber(block.slot) : '…'}</strong>
            </div>
            <div className="network3d-stat">
              <span className="network3d-stat-label">Active stake</span>
              <strong>
                {network
                  ? lovelaceToAdaCompact(network.stake.active)
                  : '…'}
              </strong>
            </div>
          </div>
        </div>

        {/* New block banner */}
        {blockEvent && (
          <a
            className="network3d-event"
            href={`#/block/${blockEvent.height}`}
          >
            <span className="network3d-event-dot" aria-hidden="true" />
            Block #{formatNumber(blockEvent.height)} forged
            {blockEvent.leaderTicker
              ? ` by ${blockEvent.leaderTicker}`
              : ''}{' '}
            · {blockEvent.txCount} tx{blockEvent.txCount === 1 ? '' : 's'}
          </a>
        )}

        {/* Legend + controls */}
        <div className="network3d-hud network3d-hud-bottom">
          <div className="network3d-legend">
            <span>Orb size = live stake · colour = saturation</span>
            <div
              className="network3d-gradient"
              role="img"
              aria-label="Saturation gradient from low (cyan) to fully saturated (amber)"
            />
            <div className="network3d-legend-scale">
              <span>low</span>
              <span>100%+</span>
            </div>
            <span className="network3d-legend-note">
              Core ring = epoch progress · pulse = new block
            </span>
          </div>
          <div className="network3d-controls">
            <span className="network3d-hint">
              Drag to orbit · scroll / pinch to zoom · click a pool
            </span>
            <div className="network3d-buttons">
              <button type="button" onClick={toggleLabels}>
                {labelsOn ? 'Hide labels' : 'Show labels'}
              </button>
              <button
                type="button"
                onClick={() => sceneRef.current?.resetView()}
              >
                Reset view
              </button>
            </div>
          </div>
        </div>

        {/* Hover tooltip */}
        {hover && (
          <div
            className="network3d-tooltip"
            style={{ left: hover.x + 16, top: hover.y + 16 }}
            role="status"
          >
            <strong>
              {hover.pool.ticker ?? truncateMiddle(hover.pool.poolId, 12, 6)}
            </strong>
            {hover.pool.name && hover.pool.name !== hover.pool.ticker && (
              <span className="network3d-tooltip-name">{hover.pool.name}</span>
            )}
            <span>
              {hover.pool.liveStakeAda.toLocaleString('en-US', {
                maximumFractionDigits: 0,
              })}{' '}
              ADA live stake
            </span>
            <span>
              {(hover.pool.saturation * 100).toFixed(1)}% saturated ·{' '}
              {formatNumber(hover.pool.blocksMinted)} blocks minted
            </span>
            <span className="network3d-tooltip-cta">Click to open pool →</span>
          </div>
        )}

        {loading && (
          <div className="network3d-loading" role="status">
            <div className="network3d-spinner" aria-hidden="true" />
            <p>Charting the constellation from live chain data…</p>
          </div>
        )}
        {error && (
          <p className="network3d-error" role="alert">
            {error}
            {block && ' Showing the most recently retrieved data.'}
          </p>
        )}
      </div>
      <p className="network3d-caption">
        Every orb is a real Preview stake pool. When a new block lands, the
        core pulses, its slot-leader pool flares, and one particle per
        transaction streams out to it.
      </p>
    </section>
  );
}
