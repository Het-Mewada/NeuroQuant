import { useState } from 'react';
import { Clock, LogOut, Radar } from 'lucide-react';
import type { Position } from '../types';
import { formatINR, formatSignedINR, formatTimeShort } from '../utils/format';

interface PositionsPanelProps {
  positions: Position[];
  closedPositions: Position[];
  exitingId: string | null;
  onExitPosition: (posId: string) => void;
}

function BracketRangeBar({
  stopLoss,
  current,
  takeProfit,
}: {
  stopLoss: number;
  current: number;
  takeProfit: number;
}) {
  const low = Math.min(stopLoss, takeProfit);
  const high = Math.max(stopLoss, takeProfit);
  const span = high - low || 1;
  const pct = Math.max(0, Math.min(100, ((current - low) / span) * 100));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '150px' }}>
      <div
        style={{
          position: 'relative',
          height: '5px',
          borderRadius: 'var(--radius-pill)',
          background: 'linear-gradient(90deg, rgba(251,113,133,0.38) 0%, rgba(255,255,255,0.1) 50%, rgba(52,211,153,0.42) 100%)',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: `${pct}%`,
            transform: 'translate(-50%, -50%)',
            width: '9px',
            height: '9px',
            borderRadius: '50%',
            backgroundColor: '#f4f5f7',
            border: '2px solid #07080a',
            boxShadow: '0 0 0 1px rgba(255,255,255,0.35)',
          }}
        />
      </div>
      <div
        className="font-mono tabular-nums"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '10.5px',
          color: 'var(--text-tertiary)',
        }}
      >
        <span style={{ color: 'var(--loss)' }}>SL {stopLoss.toFixed(1)}</span>
        <span style={{ color: 'var(--profit)' }}>TP {takeProfit.toFixed(1)}</span>
      </div>
    </div>
  );
}

export function PositionsPanel({
  positions,
  closedPositions,
  exitingId,
  onExitPosition,
}: PositionsPanelProps) {
  const [view, setView] = useState<'open' | 'history'>('open');

  return (
    <div className="nq-card" style={{ overflow: 'hidden' }}>
      {/* Panel Header */}
      <div
        style={{
          padding: '16px 22px',
          borderBottom: '1px solid var(--border-hairline)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
          <h2
            className="font-display"
            style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
          >
            Simulated Execution Book
          </h2>

          {/* Segmented View Toggle */}
          <div
            style={{
              display: 'inline-flex',
              padding: '3px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              gap: '2px',
            }}
          >
            <button
              type="button"
              onClick={() => setView('open')}
              className="transition-ui"
              style={{
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                backgroundColor: view === 'open' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                color: view === 'open' ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}
            >
              Open ({positions.length})
            </button>
            <button
              type="button"
              onClick={() => setView('history')}
              className="transition-ui"
              style={{
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                backgroundColor: view === 'history' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                color: view === 'history' ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}
            >
              Closed ({closedPositions.length})
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '11.5px',
            color: 'var(--text-tertiary)',
          }}
        >
          <Clock size={13} />
          <span>Auto-exits on SL / TP / 15:15 IST square-off</span>
        </div>
      </div>

      {/* Open Positions */}
      {view === 'open' && (
        <>
          {positions.length === 0 ? (
            <div
              style={{
                padding: '64px 24px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '12px',
                  backgroundColor: 'rgba(129, 140, 248, 0.08)',
                  border: '1px solid rgba(129, 140, 248, 0.2)',
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <Radar size={20} color="var(--accent-indigo)" />
              </div>
              <div className="font-display" style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
                Awaiting High-Conviction Structural Edge
              </div>
              <p
                style={{
                  margin: 0,
                  maxWidth: '480px',
                  fontSize: '13px',
                  color: 'var(--text-tertiary)',
                  lineHeight: 1.6,
                }}
              >
                No open positions right now. The autonomous arbiter evaluates 1-minute candle closes and opens paper
                contracts only when calibrated probability and Kelly sizing clear the Risk Gate.
              </p>
            </div>
          ) : (
            <div className="nq-table-wrap">
              <table className="nq-table">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Instrument</th>
                    <th style={{ textAlign: 'left' }}>Side</th>
                    <th style={{ textAlign: 'right' }}>Qty</th>
                    <th style={{ textAlign: 'right' }}>Entry</th>
                    <th style={{ textAlign: 'right' }}>Live LTP</th>
                    <th style={{ textAlign: 'left' }}>Risk Bracket</th>
                    <th style={{ textAlign: 'right' }}>Unrealized P&L</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((pos) => {
                    const isLong = pos.direction === 'LONG';
                    const isPnlPos = pos.unrealized_pnl >= 0;
                    const isExiting = exitingId === pos.id;
                    return (
                      <tr key={pos.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{pos.instrument}</div>
                          <div className="font-mono" style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                            {pos.underlying} · {formatTimeShort(pos.opened_at)}
                          </div>
                        </td>
                        <td>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '3px 8px',
                              borderRadius: 'var(--radius-sm)',
                              fontSize: '11px',
                              fontWeight: 600,
                              letterSpacing: '0.04em',
                              backgroundColor: isLong ? 'var(--profit-soft)' : 'var(--loss-soft)',
                              border: `1px solid ${isLong ? 'var(--profit-border)' : 'var(--loss-border)'}`,
                              color: isLong ? 'var(--profit)' : 'var(--loss)',
                            }}
                          >
                            {pos.direction}
                          </span>
                        </td>
                        <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                          {pos.quantity}
                        </td>
                        <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                          {formatINR(pos.entry_price)}
                        </td>
                        <td
                          className="font-mono tabular-nums"
                          style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-primary)' }}
                        >
                          {formatINR(pos.current_price)}
                        </td>
                        <td>
                          <BracketRangeBar
                            stopLoss={pos.stop_loss}
                            current={pos.current_price}
                            takeProfit={pos.take_profit}
                          />
                        </td>
                        <td
                          className="font-mono tabular-nums"
                          style={{
                            textAlign: 'right',
                            fontWeight: 600,
                            color: isPnlPos ? 'var(--profit)' : 'var(--loss)',
                          }}
                        >
                          {formatSignedINR(pos.unrealized_pnl)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            disabled={isExiting}
                            onClick={() => onExitPosition(pos.id)}
                            className="transition-ui"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '5px 11px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--loss-soft)',
                              border: '1px solid var(--loss-border)',
                              color: 'var(--loss)',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: isExiting ? 'wait' : 'pointer',
                              opacity: isExiting ? 0.6 : 1,
                            }}
                          >
                            <LogOut size={12} />
                            {isExiting ? 'Closing...' : 'Close'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Closed History */}
      {view === 'history' && (
        <>
          {closedPositions.length === 0 ? (
            <div style={{ padding: '56px 24px', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '13px' }}>
              No closed paper trades recorded yet in this database session.
            </div>
          ) : (
            <div className="nq-table-wrap">
              <table className="nq-table">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Instrument</th>
                    <th style={{ textAlign: 'left' }}>Side</th>
                    <th style={{ textAlign: 'right' }}>Qty</th>
                    <th style={{ textAlign: 'right' }}>Entry</th>
                    <th style={{ textAlign: 'right' }}>Exit</th>
                    <th style={{ textAlign: 'right' }}>Fees & STT</th>
                    <th style={{ textAlign: 'left' }}>Exit Reason</th>
                    <th style={{ textAlign: 'right' }}>Realized P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {closedPositions.map((pos) => {
                    const isLong = pos.direction === 'LONG';
                    const isWin = pos.realized_pnl >= 0;
                    return (
                      <tr key={pos.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{pos.instrument}</div>
                          <div className="font-mono" style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                            Closed {formatTimeShort(pos.closed_at)}
                          </div>
                        </td>
                        <td>
                          <span
                            style={{
                              padding: '2px 7px',
                              borderRadius: 'var(--radius-sm)',
                              fontSize: '11px',
                              fontWeight: 600,
                              backgroundColor: isLong ? 'var(--profit-soft)' : 'var(--loss-soft)',
                              color: isLong ? 'var(--profit)' : 'var(--loss)',
                            }}
                          >
                            {pos.direction}
                          </span>
                        </td>
                        <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                          {pos.quantity}
                        </td>
                        <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                          {formatINR(pos.entry_price)}
                        </td>
                        <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-primary)' }}>
                          {formatINR(pos.current_price)}
                        </td>
                        <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-tertiary)' }}>
                          {formatINR(pos.total_fees)}
                        </td>
                        <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                          {pos.exit_reason || 'SQUARE_OFF'}
                        </td>
                        <td
                          className="font-mono tabular-nums"
                          style={{
                            textAlign: 'right',
                            fontWeight: 600,
                            color: isWin ? 'var(--profit)' : 'var(--loss)',
                          }}
                        >
                          {formatSignedINR(pos.realized_pnl)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
