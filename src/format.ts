/* Formatting helpers shared across views. */

export function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

export function formatTimestamp(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function truncateMiddle(value: string, head = 14, tail = 10): string {
  return value.length > head + tail + 1
    ? `${value.slice(0, head)}…${value.slice(-tail)}`
    : value;
}

/** Lovelace string -> full ADA string with thousands separators. */
export function lovelaceToAda(lovelace: string): string {
  const ada = Number(lovelace) / 1_000_000;
  return `${ada.toLocaleString('en-US', { maximumFractionDigits: 6 })} ADA`;
}

/** Lovelace string -> compact ADA (e.g. 1.76B ADA) for headline stats. */
export function lovelaceToAdaCompact(lovelace: string): string {
  const ada = Number(lovelace) / 1_000_000;
  return `${ada.toLocaleString('en-US', {
    notation: 'compact',
    maximumFractionDigits: 2,
  })} ADA`;
}

export function relativeTime(unixSeconds: number, nowMs: number): string {
  const diff = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);
  if (diff < 5) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ${diff % 60}s ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function durationUntil(unixSeconds: number, nowMs: number): string {
  const diff = Math.max(0, unixSeconds - Math.floor(nowMs / 1000));
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Decode a hex asset name to printable UTF-8, or null if not printable. */
export function decodeAssetName(assetNameHex: string): string | null {
  if (!assetNameHex) return null;
  try {
    const bytes = new Uint8Array(
      assetNameHex.match(/.{1,2}/g)?.map((b) => parseInt(b, 16)) ?? [],
    );
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return /^[\x20-\x7e]+$/.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** Split an asset unit (policy id + asset name hex) into its parts. */
export function splitAssetUnit(unit: string): {
  policyId: string;
  assetNameHex: string;
  name: string | null;
} {
  const policyId = unit.slice(0, 56);
  const assetNameHex = unit.slice(56);
  return { policyId, assetNameHex, name: decodeAssetName(assetNameHex) };
}

export function formatQuantity(quantity: string): string {
  try {
    return BigInt(quantity).toLocaleString('en-US');
  } catch {
    return quantity;
  }
}
