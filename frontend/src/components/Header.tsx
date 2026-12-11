import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { formatIndex, formatMarketState } from '../utils/format';

interface HeaderProps {
  niftySpot: number;
  niftyDelta: number;
  bankNiftySpot: number;
  bankNiftyDelta: number;
  marketState?: string;
  wsConnected: boolean;
}

function TickerPill({
  label,
  value,
  delta,
}: {
  label: string;
  value: number;
  delta: number;
}) {
  const isUp = delta > 0.001;
  const isDown = delta < -0.001;
  const deltaColor = isUp ? 'var(--profit)' : isDown ? 'var(--loss)' : 'var(--text-tertiary)';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '5px 12px',
        borderRadius: 'var(--radius-pill)',
        backgroundColor: 'rgba(255, 255, 255, 0.025)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <span
        style={{
          fontSize: '10.5px',
          fontWeight: 600,
          letterSpacing: '0.07em',
          color: 'var(--text-tertiary)',
        }}
      >
        {label}
      </span>
      <span
        className="font-mono tabular-nums"
        style={{
          fontSize: '12.5px',
          fontWeight: 600,
          color: 'var(--text-primary)',
        }}
      >
        {formatIndex(value)}
      </span>
      <span
        className="font-mono tabular-nums"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '2px',
          fontSize: '11px',
          fontWeight: 500,
          color: deltaColor,
        }}
      >
        {isUp ? (
          <ArrowUpRight size={12} />
        ) : isDown ? (
          <ArrowDownRight size={12} />
        ) : (
          <Minus size={11} />
        )}
        {delta !== 0 ? `${delta > 0 ? '+' : ''}${delta.toFixed(2)}` : '0.00'}
      </span>
    </div>
  );
}

export function Header({
  niftySpot,
  niftyDelta,
  bankNiftySpot,
  bankNiftyDelta,
  marketState,
  wsConnected,
}: HeaderProps) {
  const isActiveMarket = marketState === 'ACTIVE_TRADING';

  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        backgroundColor: 'rgba(7, 8, 10, 0.78)',
        borderBottom: '1px solid var(--border-hairline)',
      }}
    >
      <div
        className="nq-container"
        style={{
          minHeight: '62px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
          flexWrap: 'wrap',
          paddingTop: '8px',
          paddingBottom: '8px',
        }}
      >
        {/* Brand Identity */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            aria-hidden="true"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              background:
                'linear-gradient(135deg, rgba(129, 140, 248, 0.22) 0%, rgba(52, 211, 153, 0.14) 100%)',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              display: 'grid',
              placeItems: 'center',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16)',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 16L9.5 10.5L13.5 14.5L20 7.5"
                stroke="#F4F5F7"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="20" cy="7.5" r="2" fill="#34D399" />
            </svg>
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
            <span
              className="font-display"
              style={{
                fontSize: '16px',
                fontWeight: 700,
                color: 'var(--text-primary)',
                letterSpacing: '-0.02em',
              }}
            >
              NeuroQuant
            </span>
            <span
              style={{
                fontSize: '10.5px',
                fontWeight: 600,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: 'var(--text-tertiary)',
                padding: '2px 7px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'rgba(255, 255, 255, 0.035)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              NSE Derivatives
            </span>
          </div>
        </div>

        {/* Live Telemetry Strip */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <TickerPill label="NIFTY 50" value={niftySpot} delta={niftyDelta} />
          <TickerPill label="BANK NIFTY" value={bankNiftySpot} delta={bankNiftyDelta} />

          <div
            style={{
              height: '18px',
              width: '1px',
              backgroundColor: 'var(--border-hairline)',
              margin: '0 2px',
            }}
          />

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '5px 11px',
              borderRadius: 'var(--radius-pill)',
              border: `1px solid ${isActiveMarket ? 'var(--profit-border)' : 'var(--warning-border)'}`,
              backgroundColor: isActiveMarket ? 'var(--profit-soft)' : 'var(--warning-soft)',
              fontSize: '11.5px',
              fontWeight: 600,
              color: isActiveMarket ? 'var(--profit)' : 'var(--warning)',
            }}
          >
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: isActiveMarket ? 'var(--profit)' : 'var(--warning)',
              }}
            />
            <span>{formatMarketState(marketState)}</span>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 10px',
              borderRadius: 'var(--radius-pill)',
              border: '1px solid var(--border-subtle)',
              backgroundColor: 'rgba(255, 255, 255, 0.02)',
              fontSize: '11.5px',
              fontWeight: 500,
              color: wsConnected ? 'var(--text-secondary)' : 'var(--loss)',
            }}
          >
            <span
              className={wsConnected ? 'animate-pulse-live' : undefined}
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: wsConnected ? 'var(--profit)' : 'var(--loss)',
                boxShadow: wsConnected ? '0 0 8px rgba(52, 211, 153, 0.7)' : 'none',
              }}
            />
            <span>{wsConnected ? 'Stream Live' : 'Reconnecting'}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
