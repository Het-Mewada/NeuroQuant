import { ArrowUpRight, Layers, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import type { AccountSummary } from '../types';
import { formatINR, formatSignedINR } from '../utils/format';

interface PortfolioHeroProps {
  summary: AccountSummary | null;
  equityHistory: number[];
  ledgerCount: number;
  openPositionsCount: number;
  onNavigateLedger: () => void;
}

function MiniSparkline({ data, positive }: { data: number[]; positive: boolean }) {
  const values = data.length >= 2 ? data : [500000, 500000];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 132;
  const height = 38;

  const points = values.map((val, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const y = height - 4 - ((val - min) / span) * (height - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePath = `M ${points.join(' L ')}`;
  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;
  const strokeColor = positive ? '#34d399' : '#fb7185';
  const gradId = positive ? 'nqSparkProfit' : 'nqSparkLoss';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ overflow: 'visible', flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PortfolioHero({
  summary,
  equityHistory,
  ledgerCount,
  openPositionsCount,
  onNavigateLedger,
}: PortfolioHeroProps) {
  const totalEquity = summary?.total_equity ?? 500000;
  const availableCash = summary?.available_cash ?? 500000;
  const reservedMargin = summary?.reserved_margin ?? 0;
  const unrealized = summary?.unrealized_pnl ?? 0;
  const realized = summary?.realized_pnl ?? 0;
  const netSessionPnl = unrealized + realized;

  const deployedBase = Math.max(availableCash + reservedMargin, 1);
  const marginPct = Math.min(100, Math.round((reservedMargin / deployedBase) * 100));

  return (
    <section className="nq-hero-grid" aria-label="Account summary metrics">
      {/* Primary Equity Anchor */}
      <div
        className="nq-card"
        style={{
          padding: '20px 22px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
          <div>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                letterSpacing: '0.07em',
                textTransform: 'uppercase',
                color: 'var(--text-tertiary)',
              }}
            >
              Total Virtual Equity
            </span>
            <div
              className="font-display tabular-nums"
              style={{
                fontSize: '30px',
                fontWeight: 700,
                color: 'var(--text-primary)',
                marginTop: '6px',
                lineHeight: 1.1,
              }}
            >
              {formatINR(totalEquity)}
            </div>
          </div>

          <MiniSparkline data={equityHistory} positive={netSessionPnl >= 0} />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
          <div
            style={{
              height: '4px',
              width: '100%',
              borderRadius: 'var(--radius-pill)',
              backgroundColor: 'rgba(255, 255, 255, 0.06)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${marginPct}%`,
                background: 'linear-gradient(90deg, var(--accent-indigo), var(--profit))',
                borderRadius: 'var(--radius-pill)',
                transition: 'width 300ms ease',
              }}
            />
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '11.5px',
              color: 'var(--text-tertiary)',
            }}
          >
            <span>{ledgerCount > 0 ? `${ledgerCount} ledger entries synced` : 'Simulated INR portfolio'}</span>
            <span className="font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {marginPct}% margin deployed
            </span>
          </div>
        </div>
      </div>

      {/* Available Free Cash */}
      <div
        className="nq-card-flat"
        style={{
          padding: '20px 22px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: 'var(--text-tertiary)',
            }}
          >
            Available Cash
          </span>
          <Wallet size={15} color="var(--text-tertiary)" />
        </div>

        <div
          className="font-display tabular-nums"
          style={{
            fontSize: '24px',
            fontWeight: 600,
            color: 'var(--text-primary)',
          }}
        >
          {formatINR(availableCash)}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '11.5px', color: 'var(--text-tertiary)' }}>Ready for allocation</span>
          <button
            type="button"
            onClick={onNavigateLedger}
            className="transition-ui"
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '11.5px',
              fontWeight: 600,
              color: 'var(--accent-indigo)',
              cursor: 'pointer',
            }}
          >
            Fund / Withdraw <ArrowUpRight size={12} />
          </button>
        </div>
      </div>

      {/* Reserved Margin */}
      <div
        className="nq-card-flat"
        style={{
          padding: '20px 22px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: 'var(--text-tertiary)',
            }}
          >
            Reserved Margin
          </span>
          <Layers size={15} color="var(--text-tertiary)" />
        </div>

        <div
          className="font-display tabular-nums"
          style={{
            fontSize: '24px',
            fontWeight: 600,
            color: 'var(--text-primary)',
          }}
        >
          {formatINR(reservedMargin)}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px' }}>
          <span style={{ color: 'var(--text-tertiary)' }}>Active exposure</span>
          <span
            className="font-mono tabular-nums"
            style={{
              color: openPositionsCount > 0 ? 'var(--text-primary)' : 'var(--text-tertiary)',
              fontWeight: 500,
            }}
          >
            {openPositionsCount} {openPositionsCount === 1 ? 'position' : 'positions'}
          </span>
        </div>
      </div>

      {/* Session P&L Summary */}
      <div
        className="nq-card-flat"
        style={{
          padding: '20px 22px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: 'var(--text-tertiary)',
            }}
          >
            Unrealized MTM
          </span>
          {unrealized >= 0 ? (
            <TrendingUp size={15} color="var(--profit)" />
          ) : (
            <TrendingDown size={15} color="var(--loss)" />
          )}
        </div>

        <div
          className="font-display tabular-nums"
          style={{
            fontSize: '24px',
            fontWeight: 600,
            color: unrealized >= 0 ? 'var(--profit)' : 'var(--loss)',
          }}
        >
          {formatSignedINR(unrealized)}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: '8px',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: '11.5px',
          }}
        >
          <span style={{ color: 'var(--text-tertiary)' }}>Net Realized (post-STT)</span>
          <span
            className="font-mono tabular-nums"
            style={{
              fontWeight: 600,
              color: realized >= 0 ? 'var(--profit)' : 'var(--loss)',
            }}
          >
            {formatSignedINR(realized)}
          </span>
        </div>
      </div>
    </section>
  );
}
