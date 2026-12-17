import { useRef, useState } from 'react';
import type { Amount } from './api';
import {
  formatQuantity,
  lovelaceToAda,
  splitAssetUnit,
  truncateMiddle,
} from './format';

export function CopyButton({
  value,
  label,
}: {
  value: string;
  label: string;
}) {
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

export interface RowProps {
  label: string;
  value: string;
  mono?: boolean;
  copyValue?: string;
  hint?: string;
  href?: string;
}

export function Row({ label, value, mono, copyValue, hint, href }: RowProps) {
  const valueEl = href ? (
    <a
      className={mono ? 'row-value mono link' : 'row-value link'}
      href={href}
      title={copyValue ?? value}
    >
      {value}
    </a>
  ) : (
    <span
      className={mono ? 'row-value mono' : 'row-value'}
      title={copyValue ?? value}
    >
      {value}
    </span>
  );
  return (
    <div className="row">
      <span className="row-label">{label}</span>
      <span className="row-value-wrap">
        {valueEl}
        {hint && <span className="row-hint">{hint}</span>}
        {copyValue && <CopyButton value={copyValue} label={label} />}
      </span>
    </div>
  );
}

export function HeroStat({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className={accent ? 'hero-stat hero-stat-accent' : 'hero-stat'}>
      <span className="hero-stat-label">{label}</span>
      <span className="hero-stat-value">{value}</span>
      {sub && <span className="hero-stat-sub">{sub}</span>}
    </div>
  );
}

export function Card({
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

/** Clickable truncated hash/id with copy button. */
export function IdLink({
  value,
  href,
  head = 16,
  tail = 10,
  label = 'value',
}: {
  value: string;
  href: string;
  head?: number;
  tail?: number;
  label?: string;
}) {
  return (
    <span className="id-link">
      <a className="mono link" href={href} title={value}>
        {truncateMiddle(value, head, tail)}
      </a>
      <CopyButton value={value} label={label} />
    </span>
  );
}

/** ADA + native asset amounts, assets clickable through to asset detail. */
export function AmountList({ amounts }: { amounts: Amount[] }) {
  const ada = amounts.find((a) => a.unit === 'lovelace');
  const assets = amounts.filter((a) => a.unit !== 'lovelace');
  return (
    <span className="amount-list">
      {ada && <span className="amount-ada">{lovelaceToAda(ada.quantity)}</span>}
      {assets.map((a) => {
        const { name } = splitAssetUnit(a.unit);
        return (
          <a
            key={a.unit}
            className="asset-chip"
            href={`#/asset/${a.unit}`}
            title={a.unit}
          >
            {formatQuantity(a.quantity)} {name ?? truncateMiddle(a.unit, 8, 6)}
          </a>
        );
      })}
    </span>
  );
}

export function SkeletonCards({ count = 2 }: { count?: number }) {
  return (
    <div className="skeleton-wrap" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card skeleton skeleton-card" />
      ))}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <section className="card error-state" role="alert">
      <h2>Couldn’t load this</h2>
      <p>{message}</p>
      <button type="button" className="refresh-button" onClick={onRetry}>
        Retry
      </button>
    </section>
  );
}

export function ViewHeader({
  kicker,
  title,
  mono,
  copyValue,
  children,
}: {
  kicker: string;
  title: string;
  mono?: boolean;
  copyValue?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="view-header">
      <a className="back-link" href="#/">
        ← Dashboard
      </a>
      <p className="view-kicker">{kicker}</p>
      <h2 className={mono ? 'view-title mono' : 'view-title'} title={copyValue ?? title}>
        {title}
        {copyValue && <CopyButton value={copyValue} label={kicker} />}
      </h2>
      {children}
    </div>
  );
}
