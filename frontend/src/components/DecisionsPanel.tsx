import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { Decision } from '../types';
import { getDecisionExpectedR, getDecisionProbability, formatTimeShort } from '../utils/format';

interface DecisionsPanelProps {
  decisions: Decision[];
}

export function DecisionsPanel({ decisions }: DecisionsPanelProps) {
  const [filter, setFilter] = useState<'all' | 'entries' | 'holds'>('all');

  const filtered = decisions.filter((d) => {
    if (filter === 'entries') return d.action.includes('ENTER');
    if (filter === 'holds') return !d.action.includes('ENTER');
    return true;
  });

  return (
    <div className="nq-card" style={{ padding: '20px 22px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '18px',
        }}
      >
        <div>
          <h2
            className="font-display"
            style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
          >
            Decision Intelligence Stream
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: '12px', color: 'var(--text-tertiary)' }}>
            Real-time Bayesian probability calibration, regime classification, and Risk Gate rationale
          </p>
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
          {(
            [
              { id: 'all', label: 'All Events' },
              { id: 'entries', label: 'Entries' },
              { id: 'holds', label: 'Holds & Vetoes' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className="transition-ui"
              style={{
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                backgroundColor: filter === item.id ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                color: filter === item.id ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div
          style={{
            padding: '54px 20px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
            color: 'var(--text-tertiary)',
          }}
        >
          <Sparkles size={18} color="var(--accent-indigo)" />
          <span style={{ fontSize: '13px' }}>No decision evaluations match this filter yet.</span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {filtered.slice(0, 20).map((dec, idx) => {
            const prob = getDecisionProbability(dec);
            const expR = getDecisionExpectedR(dec);
            const isLong = dec.action === 'ENTER_LONG';
            const isShort = dec.action === 'ENTER_SHORT';
            const isEntry = isLong || isShort;

            const badgeBg = isLong
              ? 'var(--profit-soft)'
              : isShort
                ? 'var(--loss-soft)'
                : 'rgba(255, 255, 255, 0.04)';
            const badgeBorder = isLong
              ? 'var(--profit-border)'
              : isShort
                ? 'var(--loss-border)'
                : 'var(--border-subtle)';
            const badgeColor = isLong
              ? 'var(--profit)'
              : isShort
                ? 'var(--loss)'
                : 'var(--text-secondary)';

            return (
              <div
                key={dec.id || idx}
                style={{
                  padding: '14px 16px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid var(--border-subtle)',
                  borderLeft: `3px solid ${
                    isLong ? 'var(--profit)' : isShort ? 'var(--loss)' : 'rgba(255, 255, 255, 0.14)'
                  }`,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span
                      className="font-display"
                      style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}
                    >
                      {dec.instrument}
                    </span>

                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '11px',
                        fontWeight: 600,
                        letterSpacing: '0.03em',
                        backgroundColor: badgeBg,
                        border: `1px solid ${badgeBorder}`,
                        color: badgeColor,
                      }}
                    >
                      {dec.action.replace('_', ' ')}
                    </span>

                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-pill)',
                        fontSize: '11px',
                        color: 'var(--text-tertiary)',
                        backgroundColor: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {dec.regime}
                    </span>

                    <span className="font-mono" style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                      {formatTimeShort(dec.timestamp)}
                    </span>
                  </div>

                  {/* Calibration & Expected R */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>P(Win)</span>
                      <div
                        style={{
                          width: '54px',
                          height: '4px',
                          borderRadius: 'var(--radius-pill)',
                          backgroundColor: 'rgba(255, 255, 255, 0.07)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(0, prob * 100))}%`,
                            height: '100%',
                            backgroundColor: isEntry ? 'var(--accent-indigo)' : 'var(--text-tertiary)',
                          }}
                        />
                      </div>
                      <span
                        className="font-mono tabular-nums"
                        style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}
                      >
                        {(prob * 100).toFixed(1)}%
                      </span>
                    </div>

                    <div
                      className="font-mono tabular-nums"
                      style={{
                        fontSize: '12px',
                        fontWeight: 600,
                        color: expR >= 0 ? 'var(--profit)' : 'var(--loss)',
                      }}
                    >
                      {expR >= 0 ? '+' : ''}
                      {expR.toFixed(2)}R
                    </div>
                  </div>
                </div>

                {(dec.rationale || dec.veto_reason) && (
                  <p
                    style={{
                      margin: '8px 0 0',
                      fontSize: '12.5px',
                      color: 'var(--text-secondary)',
                      lineHeight: 1.55,
                    }}
                  >
                    {dec.rationale || dec.veto_reason}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
