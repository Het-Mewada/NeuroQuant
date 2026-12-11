import { useMemo, useState } from 'react';
import type { OptionContract } from '../types';
import { formatIndex, formatINR } from '../utils/format';

interface OptionsChainPanelProps {
  underlying: 'NIFTY' | 'BANKNIFTY';
  spot: number;
  vix: number;
  chain: OptionContract[];
  onChangeUnderlying: (next: 'NIFTY' | 'BANKNIFTY') => void;
}

export function OptionsChainPanel({
  underlying,
  spot,
  vix,
  chain,
  onChangeUnderlying,
}: OptionsChainPanelProps) {
  const [layout, setLayout] = useState<'matrix' | 'flat'>('matrix');

  const strikeRows = useMemo(() => {
    const map = new Map<number, { strike: number; ce?: OptionContract; pe?: OptionContract }>();
    for (const c of chain) {
      const existing = map.get(c.strike) || { strike: c.strike };
      if (c.option_type === 'OPTION_CE') existing.ce = c;
      else existing.pe = c;
      map.set(c.strike, existing);
    }
    return Array.from(map.values()).sort((a, b) => a.strike - b.strike);
  }, [chain]);

  const atmStrike = useMemo(() => {
    if (strikeRows.length === 0) return null;
    return strikeRows.reduce((best, row) =>
      Math.abs(row.strike - spot) < Math.abs(best.strike - spot) ? row : best
    ).strike;
  }, [strikeRows, spot]);

  return (
    <div className="nq-card" style={{ overflow: 'hidden' }}>
      {/* Header Controls */}
      <div
        style={{
          padding: '16px 22px',
          borderBottom: '1px solid var(--border-hairline)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
          <h2
            className="font-display"
            style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
          >
            Options Chain & Greeks
          </h2>

          {/* Underlying Switcher */}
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
            {(['NIFTY', 'BANKNIFTY'] as const).map((idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onChangeUnderlying(idx)}
                className="transition-ui"
                style={{
                  border: 'none',
                  borderRadius: '4px',
                  padding: '4px 10px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: underlying === idx ? 'rgba(255, 255, 255, 0.09)' : 'transparent',
                  color: underlying === idx ? 'var(--text-primary)' : 'var(--text-tertiary)',
                }}
              >
                {idx === 'NIFTY' ? 'NIFTY 50' : 'BANK NIFTY'}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div
            className="font-mono tabular-nums"
            style={{
              fontSize: '11.5px',
              color: 'var(--text-secondary)',
              padding: '4px 10px',
              borderRadius: 'var(--radius-pill)',
              backgroundColor: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            Spot {formatIndex(spot)} · VIX {vix.toFixed(2)}%
          </div>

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
              onClick={() => setLayout('matrix')}
              className="transition-ui"
              style={{
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '11.5px',
                fontWeight: 600,
                cursor: 'pointer',
                backgroundColor: layout === 'matrix' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                color: layout === 'matrix' ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}
            >
              Straddle Matrix
            </button>
            <button
              type="button"
              onClick={() => setLayout('flat')}
              className="transition-ui"
              style={{
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '11.5px',
                fontWeight: 600,
                cursor: 'pointer',
                backgroundColor: layout === 'flat' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                color: layout === 'flat' ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}
            >
              Greeks List
            </button>
          </div>
        </div>
      </div>

      {/* Matrix View */}
      {layout === 'matrix' ? (
        <div className="nq-table-wrap">
          <table className="nq-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'right' }}>Call Θ</th>
                <th style={{ textAlign: 'right' }}>Call Δ</th>
                <th style={{ textAlign: 'right' }}>Call IV</th>
                <th style={{ textAlign: 'right', color: 'var(--profit)' }}>Call LTP</th>
                <th
                  style={{
                    textAlign: 'center',
                    backgroundColor: 'rgba(255, 255, 255, 0.025)',
                    color: 'var(--text-primary)',
                  }}
                >
                  Strike
                </th>
                <th style={{ textAlign: 'right', color: 'var(--loss)' }}>Put LTP</th>
                <th style={{ textAlign: 'right' }}>Put IV</th>
                <th style={{ textAlign: 'right' }}>Put Δ</th>
                <th style={{ textAlign: 'right' }}>Put Θ</th>
              </tr>
            </thead>
            <tbody>
              {strikeRows.map((row) => {
                const isAtm = row.strike === atmStrike;
                return (
                  <tr
                    key={row.strike}
                    style={{
                      backgroundColor: isAtm ? 'rgba(129, 140, 248, 0.06)' : undefined,
                    }}
                  >
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-tertiary)' }}>
                      {row.ce ? row.ce.theta.toFixed(2) : '—'}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--profit)' }}>
                      {row.ce ? row.ce.delta.toFixed(3) : '—'}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                      {row.ce ? `${row.ce.iv.toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className="font-mono tabular-nums"
                      style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-primary)' }}
                    >
                      {row.ce ? formatINR(row.ce.ltp) : '—'}
                    </td>
                    <td
                      className="font-mono tabular-nums"
                      style={{
                        textAlign: 'center',
                        fontWeight: 700,
                        backgroundColor: 'rgba(255, 255, 255, 0.03)',
                        color: isAtm ? 'var(--accent-indigo)' : 'var(--text-primary)',
                      }}
                    >
                      {row.strike}
                      {isAtm && (
                        <span
                          style={{
                            marginLeft: '6px',
                            fontSize: '9.5px',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            backgroundColor: 'var(--accent-indigo-soft)',
                            color: 'var(--accent-indigo)',
                          }}
                        >
                          ATM
                        </span>
                      )}
                    </td>
                    <td
                      className="font-mono tabular-nums"
                      style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-primary)' }}
                    >
                      {row.pe ? formatINR(row.pe.ltp) : '—'}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                      {row.pe ? `${row.pe.iv.toFixed(1)}%` : '—'}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--loss)' }}>
                      {row.pe ? row.pe.delta.toFixed(3) : '—'}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-tertiary)' }}>
                      {row.pe ? row.pe.theta.toFixed(2) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* Flat Detailed Greeks List */
        <div className="nq-table-wrap">
          <table className="nq-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Type</th>
                <th style={{ textAlign: 'right' }}>Strike</th>
                <th style={{ textAlign: 'right' }}>LTP</th>
                <th style={{ textAlign: 'right' }}>Bid / Ask</th>
                <th style={{ textAlign: 'right' }}>IV</th>
                <th style={{ textAlign: 'right' }}>Delta (Δ)</th>
                <th style={{ textAlign: 'right' }}>Gamma (Γ)</th>
                <th style={{ textAlign: 'right' }}>Theta (Θ)</th>
                <th style={{ textAlign: 'right' }}>Vega (ν)</th>
              </tr>
            </thead>
            <tbody>
              {chain.map((c, idx) => {
                const isCall = c.option_type === 'OPTION_CE';
                return (
                  <tr key={`${c.symbol}-${idx}`}>
                    <td>
                      <span
                        style={{
                          padding: '2px 7px',
                          borderRadius: 'var(--radius-sm)',
                          fontSize: '11px',
                          fontWeight: 600,
                          backgroundColor: isCall ? 'var(--profit-soft)' : 'var(--loss-soft)',
                          color: isCall ? 'var(--profit)' : 'var(--loss)',
                        }}
                      >
                        {isCall ? 'CALL' : 'PUT'}
                      </span>
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {c.strike}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatINR(c.ltp)}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-tertiary)' }}>
                      {formatINR(c.bid)} / {formatINR(c.ask)}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                      {c.iv.toFixed(1)}%
                    </td>
                    <td
                      className="font-mono tabular-nums"
                      style={{ textAlign: 'right', color: c.delta >= 0 ? 'var(--profit)' : 'var(--loss)' }}
                    >
                      {c.delta.toFixed(3)}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                      {c.gamma.toFixed(5)}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--loss)' }}>
                      {c.theta.toFixed(2)}
                    </td>
                    <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                      {c.vega.toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
