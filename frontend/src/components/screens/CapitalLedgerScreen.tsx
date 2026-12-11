import { useMemo, useState } from 'react';
import { ArrowUpRight, Plus, Search, X } from 'lucide-react';
import type { AccountSummary, LedgerTx } from '../../types';
import { formatINR } from '../../utils/format';

interface CapitalLedgerScreenProps {
  summary: AccountSummary | null;
  ledger: LedgerTx[];
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

const BACKEND_HTTP = window.location.origin;

function formatISTDateTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function CapitalLedgerScreen({
  summary,
  ledger,
  onRefresh,
  onNotify,
}: CapitalLedgerScreenProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [modalMode, setModalMode] = useState<'deposit' | 'withdraw' | null>(null);
  const [amountInput, setAmountInput] = useState('50000');
  const [submitting, setSubmitting] = useState(false);

  const totals = useMemo(() => {
    let deposits = 0;
    let withdrawals = 0;
    for (const tx of ledger) {
      const t = tx.tx_type.toUpperCase();
      if (t.includes('DEPOSIT') || t.includes('INITIAL')) {
        deposits += Math.abs(tx.amount);
      } else if (t.includes('WITHDRAW')) {
        withdrawals += Math.abs(tx.amount);
      }
    }
    const netReturns = (summary?.realized_pnl ?? 0) + (summary?.unrealized_pnl ?? 0);
    return { deposits, withdrawals, netReturns };
  }, [ledger, summary]);

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledger.filter((tx) => {
      const t = tx.tx_type.toUpperCase();
      if (typeFilter === 'DEPOSIT' && !t.includes('DEPOSIT') && !t.includes('INITIAL')) return false;
      if (typeFilter === 'WITHDRAWAL' && !t.includes('WITHDRAW')) return false;
      if (typeFilter === 'MARGIN' && !t.includes('MARGIN')) return false;
      if (typeFilter === 'PNL' && !t.includes('PNL') && !t.includes('REALIZED') && !t.includes('FEE')) {
        return false;
      }
      if (
        q &&
        !tx.id.toLowerCase().includes(q) &&
        !tx.tx_type.toLowerCase().includes(q) &&
        !tx.idempotency_key.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [ledger, search, typeFilter]);

  const handleCapitalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalMode) return;
    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('error', 'Enter a valid positive virtual amount.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`${BACKEND_HTTP}/api/v1/capital/${modalMode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: amt, account_id: 'default_user' }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onNotify('error', err.detail || `Capital ${modalMode} failed`);
      } else {
        onNotify(
          'success',
          `${modalMode === 'deposit' ? 'Deposited' : 'Withdrew'} ${formatINR(amt)} virtual capital.`
        );
        setModalMode(null);
        await onRefresh();
      }
    } catch {
      onNotify('error', 'Failed to reach capital ledger endpoint.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Virtual Capital Account Summary */}
      <section
        aria-label="Virtual Capital Summary"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Virtual Account Balance
              </span>
              <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle">
                PAPER CAPITAL · NOT REAL FUNDS
              </span>
            </div>
            <span className="font-display text-display-lg-mobile md:text-display-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatINR(summary?.total_equity ?? 500000)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => {
                setAmountInput('50000');
                setModalMode('deposit');
              }}
              className="inline-flex items-center gap-1.5 px-gutter-md py-gutter-sm rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-lg hover:opacity-90 transition-colors duration-state-change"
            >
              <Plus className="w-4 h-4" />
              <span>Deposit Virtual Capital</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAmountInput('25000');
                setModalMode('withdraw');
              }}
              className="inline-flex items-center gap-1.5 px-gutter-md py-gutter-sm rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface dark:text-dark-on-surface font-label text-label-lg hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors duration-state-change"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Withdraw Virtual Capital</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-gutter-md pt-gutter-md border-t border-light-border dark:border-dark-border font-mono tabular-nums">
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Available Cash
            </span>
            <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
              {formatINR(summary?.available_cash ?? 500000)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Reserved Margin
            </span>
            <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
              {formatINR(summary?.reserved_margin ?? 0)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Total Deposits
            </span>
            <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
              {formatINR(totals.deposits)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Total Withdrawals
            </span>
            <span className="text-mono-md text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              {formatINR(totals.withdrawals)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Net Trading Returns
            </span>
            <span
              className={`text-mono-md ${
                totals.netReturns >= 0
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }`}
            >
              {totals.netReturns >= 0 ? '+' : ''}
              {formatINR(totals.netReturns)}
            </span>
          </div>
        </div>
      </section>

      {/* Ledger Filters */}
      <div className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-sm flex flex-wrap items-center gap-gutter-sm">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-light-on-surface-secondary dark:text-dark-on-surface-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search transaction ID, type, or idempotency key..."
            className="w-full pl-9 pr-3 py-1.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-secondary dark:placeholder:text-dark-on-surface-secondary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
          />
        </div>
        <select
          aria-label="Transaction type filter"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface dark:text-dark-on-surface py-1.5 pl-3 pr-8"
        >
          <option value="ALL">All Types</option>
          <option value="DEPOSIT">Virtual Deposit</option>
          <option value="WITHDRAWAL">Virtual Withdrawal</option>
          <option value="MARGIN">Margin Lock / Release</option>
          <option value="PNL">Realised P&amp;L / Fees</option>
        </select>
      </div>

      {/* Double-Entry Ledger Table */}
      <section
        aria-label="Double-Entry Capital Ledger"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg overflow-hidden"
      >
        {filteredLedger.length === 0 ? (
          <div className="p-gutter-lg text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            No double-entry ledger transactions match the active filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-mono-sm tabular-nums">
              <thead className="bg-light-surface-secondary dark:bg-dark-surface-secondary border-b border-light-border dark:border-dark-border font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                <tr>
                  <th scope="col" className="px-3 py-2.5">Txn ID</th>
                  <th scope="col" className="px-3 py-2.5">Timestamp</th>
                  <th scope="col" className="px-3 py-2.5">Type</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Debit</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Credit</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Running Bal.</th>
                  <th scope="col" className="px-3 py-2.5">Idempotency Key</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-border dark:divide-dark-border">
                {filteredLedger.map((tx) => {
                  const isCredit = tx.amount >= 0;
                  return (
                    <tr key={tx.id}>
                      <td className="px-3 py-2.5 text-light-on-surface dark:text-dark-on-surface">
                        {tx.id.slice(0, 10)}
                      </td>
                      <td className="px-3 py-2.5 text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {formatISTDateTime(tx.created_at)}
                      </td>
                      <td className="px-3 py-2.5 font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                        {tx.tx_type}
                      </td>
                      <td className="px-3 py-2.5 text-right text-light-loss dark:text-dark-loss">
                        {!isCredit ? formatINR(Math.abs(tx.amount)) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right text-light-profit dark:text-dark-profit">
                        {isCredit ? formatINR(tx.amount) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right text-light-on-surface dark:text-dark-on-surface">
                        {formatINR(tx.balance_after)}
                      </td>
                      <td className="px-3 py-2.5 text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {tx.idempotency_key}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Deposit / Withdraw Modal */}
      {modalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={modalMode === 'deposit' ? 'Deposit Virtual Capital' : 'Withdraw Virtual Capital'}
          onClick={() => setModalMode(null)}
          className="fixed inset-0 z-50 flex items-center justify-center px-gutter-md bg-dark-background/70"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCapitalSubmit}
            className="w-full max-w-md rounded-lg bg-light-surface-elevated dark:bg-dark-surface-elevated border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-gutter-md"
          >
            <header className="flex items-center justify-between">
              <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {modalMode === 'deposit' ? 'Deposit Virtual Capital' : 'Withdraw Virtual Capital'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close modal"
                className="p-1 text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="cap-amount"
                className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
              >
                Amount (INR · Paper Capital Only)
              </label>
              <input
                id="cap-amount"
                type="number"
                min="1"
                step="100"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-gutter-sm">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-gutter-md py-gutter-sm rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-gutter-md py-gutter-sm rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-lg disabled:opacity-60"
              >
                {submitting ? 'Settling...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
