import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import type { LedgerTx } from '../types';
import { formatINR, formatSignedINR, formatTimeShort } from '../utils/format';

interface LedgerPanelProps {
  ledger: LedgerTx[];
  onCapitalAction: (mode: 'deposit' | 'withdraw', amount: number) => Promise<void>;
}

const PRESET_AMOUNTS = [25000, 50000, 100000, 500000];

export function LedgerPanel({ ledger, onCapitalAction }: LedgerPanelProps) {
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [amountInput, setAmountInput] = useState<string>('50000');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = parseFloat(amountInput);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    setSubmitting(true);
    try {
      await onCapitalAction(mode, numeric);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="nq-split-grid">
      {/* Virtual Capital Controls */}
      <form className="nq-card" style={{ padding: '22px' }} onSubmit={handleSubmit}>
        <h2
          className="font-display"
          style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
        >
          Virtual Capital Desk
        </h2>
        <p style={{ margin: '4px 0 18px', fontSize: '12px', color: 'var(--text-tertiary)' }}>
          Double-entry simulated INR account funding & margin sweeps
        </p>

        {/* Deposit / Withdraw Switcher */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            padding: '3px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            gap: '4px',
            marginBottom: '16px',
          }}
        >
          <button
            type="button"
            onClick={() => setMode('deposit')}
            className="transition-ui"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              border: 'none',
              borderRadius: '4px',
              padding: '7px 10px',
              fontSize: '12.5px',
              fontWeight: 600,
              cursor: 'pointer',
              backgroundColor: mode === 'deposit' ? 'rgba(52, 211, 153, 0.14)' : 'transparent',
              color: mode === 'deposit' ? 'var(--profit)' : 'var(--text-tertiary)',
            }}
          >
            <ArrowDownLeft size={14} /> Deposit
          </button>
          <button
            type="button"
            onClick={() => setMode('withdraw')}
            className="transition-ui"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              border: 'none',
              borderRadius: '4px',
              padding: '7px 10px',
              fontSize: '12.5px',
              fontWeight: 600,
              cursor: 'pointer',
              backgroundColor: mode === 'withdraw' ? 'rgba(251, 113, 133, 0.14)' : 'transparent',
              color: mode === 'withdraw' ? 'var(--loss)' : 'var(--text-tertiary)',
            }}
          >
            <ArrowUpRight size={14} /> Withdraw
          </button>
        </div>

        {/* Amount Input */}
        <label
          htmlFor="capital-amount"
          style={{
            display: 'block',
            fontSize: '11.5px',
            fontWeight: 600,
            color: 'var(--text-secondary)',
            marginBottom: '6px',
          }}
        >
          Amount (INR)
        </label>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            backgroundColor: 'var(--bg-inset)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-sm)',
            padding: '0 12px',
          }}
        >
          <span className="font-mono" style={{ color: 'var(--text-tertiary)', fontSize: '14px' }}>
            ₹
          </span>
          <input
            id="capital-amount"
            type="number"
            min="1"
            step="any"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            className="font-mono tabular-nums"
            style={{
              width: '100%',
              background: 'transparent',
              border: 'none',
              padding: '10px 8px',
              color: 'var(--text-primary)',
              fontSize: '14px',
              fontWeight: 600,
              outline: 'none',
            }}
          />
        </div>

        {/* Quick Preset Chips */}
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px' }}>
          {PRESET_AMOUNTS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setAmountInput(String(preset))}
              className="font-mono transition-ui"
              style={{
                padding: '4px 9px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
                fontSize: '11px',
                cursor: 'pointer',
              }}
            >
              ₹{(preset / 1000).toFixed(0)}k
            </button>
          ))}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="transition-ui"
          style={{
            width: '100%',
            marginTop: '18px',
            padding: '10px 16px',
            borderRadius: 'var(--radius-sm)',
            border: 'none',
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--accent-contrast)',
            fontSize: '13px',
            fontWeight: 700,
            cursor: submitting ? 'wait' : 'pointer',
            opacity: submitting ? 0.7 : 1,
          }}
        >
          {submitting
            ? 'Processing...'
            : mode === 'deposit'
              ? 'Deposit Virtual Capital'
              : 'Withdraw Virtual Capital'}
        </button>
      </form>

      {/* Double-Entry Transaction History */}
      <div className="nq-card" style={{ overflow: 'hidden' }}>
        <div
          style={{
            padding: '16px 22px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <h2
            className="font-display"
            style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
          >
            Double-Entry Ledger
          </h2>
          <span className="font-mono" style={{ fontSize: '11.5px', color: 'var(--text-tertiary)' }}>
            {ledger.length} entries
          </span>
        </div>

        {ledger.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '13px' }}>
            No ledger transactions recorded yet.
          </div>
        ) : (
          <div className="nq-table-wrap">
            <table className="nq-table">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Type</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th style={{ textAlign: 'right' }}>Balance After</th>
                  <th style={{ textAlign: 'left' }}>Time</th>
                  <th style={{ textAlign: 'left' }}>Idempotency Key</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((tx) => {
                  const isPositive = tx.amount >= 0;
                  return (
                    <tr key={tx.id}>
                      <td>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 'var(--radius-sm)',
                            fontSize: '11px',
                            fontWeight: 600,
                            backgroundColor: 'rgba(255, 255, 255, 0.04)',
                            border: '1px solid var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {tx.tx_type}
                        </span>
                      </td>
                      <td
                        className="font-mono tabular-nums"
                        style={{
                          textAlign: 'right',
                          fontWeight: 600,
                          color: isPositive ? 'var(--profit)' : 'var(--loss)',
                        }}
                      >
                        {formatSignedINR(tx.amount)}
                      </td>
                      <td className="font-mono tabular-nums" style={{ textAlign: 'right', color: 'var(--text-primary)' }}>
                        {formatINR(tx.balance_after)}
                      </td>
                      <td className="font-mono" style={{ fontSize: '11.5px', color: 'var(--text-tertiary)' }}>
                        {formatTimeShort(tx.created_at)}
                      </td>
                      <td
                        className="font-mono"
                        style={{
                          fontSize: '11px',
                          color: 'var(--text-tertiary)',
                          maxWidth: '210px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={tx.idempotency_key}
                      >
                        {tx.idempotency_key}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
