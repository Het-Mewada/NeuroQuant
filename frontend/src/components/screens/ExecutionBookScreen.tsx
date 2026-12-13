import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { OrderRecord, Position } from '../../types';
import { formatINR } from '../../utils/format';

interface ExecutionBookScreenProps {
  positions: Position[];
  closedPositions: Position[];
  orders: OrderRecord[];
  marketState: string;
  vix: number;
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

type BookTab = 'all' | 'open' | 'closed' | 'orders';

const BACKEND_HTTP = window.location.origin;

function formatDuration(openedAt: string, closedAt?: string | null): string {
  const start = new Date(openedAt).getTime();
  const end = closedAt ? new Date(closedAt).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return '—';
  const mins = Math.floor((end - start) / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
}

function getStatusPillClass(status: string, exitReason?: string | null): string {
  const s = status.toUpperCase();
  const reason = (exitReason || '').toUpperCase();
  if (s === 'OPEN') {
    return 'bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle';
  }
  if (reason.includes('TARGET') || reason.includes('PROFIT')) {
    return 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle';
  }
  if (reason.includes('STOP')) {
    return 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle';
  }
  return 'bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface';
}

export function ExecutionBookScreen({
  positions,
  closedPositions,
  orders,
  marketState,
  vix,
  onRefresh,
  onNotify,
}: ExecutionBookScreenProps) {
  const [tab, setTab] = useState<BookTab>('all');
  const [search, setSearch] = useState('');
  const [instFilter, setInstFilter] = useState<'ALL' | 'NIFTY' | 'BANKNIFTY'>('ALL');
  const [pnlFilter, setPnlFilter] = useState<'ALL' | 'PROFIT' | 'LOSS'>('ALL');
  const [inspected, setSelectedPos] = useState<Position | null>(null);
  const selectedPos = [...positions, ...closedPositions].find(pos => pos.id === inspected?.id) ?? inspected;
  const [exitingId, setExitingId] = useState<string | null>(null);

  const allPositions = useMemo(
    () => [...positions, ...closedPositions],
    [positions, closedPositions]
  );

  const openUnrealized = useMemo(
    () => positions.reduce((acc, p) => acc + p.unrealized_pnl, 0),
    [positions]
  );
  const closedNet = useMemo(
    () => closedPositions.reduce((acc, p) => acc + p.realized_pnl, 0),
    [closedPositions]
  );

  const filteredPositions = useMemo(() => {
    const base =
      tab === 'open' ? positions : tab === 'closed' ? closedPositions : allPositions;
    const q = search.trim().toLowerCase();
    return base.filter((p) => {
      if (instFilter !== 'ALL' && !p.underlying.toUpperCase().includes(instFilter)) {
        return false;
      }
      const pnl = p.status.toUpperCase() === 'OPEN' ? p.unrealized_pnl : p.realized_pnl;
      if (pnlFilter === 'PROFIT' && pnl <= 0) return false;
      if (pnlFilter === 'LOSS' && pnl >= 0) return false;
      if (
        q &&
        !p.instrument.toLowerCase().includes(q) &&
        !p.id.toLowerCase().includes(q) &&
        !(p.exit_reason || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [tab, positions, closedPositions, allPositions, search, instFilter, pnlFilter]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (instFilter !== 'ALL' && !o.instrument.toUpperCase().includes(instFilter)) {
        return false;
      }
      if (q && !o.instrument.toLowerCase().includes(q) && !o.id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [orders, search, instFilter]);

  const handleManualExit = async (positionId: string) => {
    setExitingId(positionId);
    try {
      const res = await fetch(`${BACKEND_HTTP}/api/v1/positions/${positionId}/exit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: 'default_user' }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onNotify('error', err.detail || 'Failed to exit position');
      } else {
        onNotify('success', 'Position closed and settled in the ledger.');
        setSelectedPos(null);
        await onRefresh();
      }
    } catch {
      onNotify('error', 'Failed to reach exit endpoint.');
    } finally {
      setExitingId(null);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setInstFilter('ALL');
    setPnlFilter('ALL');
  };

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Book Summary & View Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md">
        <div
          role="tablist"
          aria-label="Position view"
          className="inline-flex items-center p-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border self-start"
        >
          {(
            [
              { id: 'all', label: `All Positions (${allPositions.length})` },
              { id: 'open', label: `Open (${positions.length})` },
              { id: 'closed', label: `Closed (${closedPositions.length})` },
              { id: 'orders', label: `Orders (${orders.length})` },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-label-lg transition-colors duration-state-change ${
                  active
                    ? 'bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                    : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-gutter-lg">
          <div className="flex items-baseline gap-gutter-sm">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Open Unrealised
            </span>
            <span
              className={`font-mono text-mono-md tabular-nums ${
                openUnrealized >= 0
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }`}
            >
              {openUnrealized >= 0 ? '+' : ''}
              {formatINR(openUnrealized)}
            </span>
          </div>
          <div className="flex items-baseline gap-gutter-sm">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Closed Net
            </span>
            <span
              className={`font-mono text-mono-md tabular-nums ${
                closedNet >= 0
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }`}
            >
              {closedNet >= 0 ? '+' : ''}
              {formatINR(closedNet)}
            </span>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <section
        aria-label="Trade Filters"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-sm flex flex-wrap items-center gap-gutter-sm"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-light-on-surface-secondary dark:text-dark-on-surface-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by contract, trade ID, or exit reason..."
            className="w-full pl-9 pr-3 py-1.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-secondary dark:placeholder:text-dark-on-surface-secondary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
          />
        </div>

        <select
          aria-label="Instrument filter"
          value={instFilter}
          onChange={(e) => setInstFilter(e.target.value as 'ALL' | 'NIFTY' | 'BANKNIFTY')}
          className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface dark:text-dark-on-surface py-1.5 pl-3 pr-8"
        >
          <option value="ALL">All Instruments</option>
          <option value="NIFTY">NIFTY 50</option>
          <option value="BANKNIFTY">BANK NIFTY</option>
        </select>

        {tab !== 'orders' && (
          <select
            aria-label="P&L filter"
            value={pnlFilter}
            onChange={(e) => setPnlFilter(e.target.value as 'ALL' | 'PROFIT' | 'LOSS')}
            className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface dark:text-dark-on-surface py-1.5 pl-3 pr-8"
          >
            <option value="ALL">All P&amp;L</option>
            <option value="PROFIT">Profitable Only</option>
            <option value="LOSS">Loss Only</option>
          </select>
        )}
      </section>

      {/* Financial Execution Table */}
      {tab !== 'orders' ? (
        filteredPositions.length === 0 ? (
          <section
            aria-label="No matching trades"
            className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-lg flex flex-col md:flex-row md:items-center justify-between gap-gutter-md"
          >
            <div className="flex flex-col gap-1 max-w-xl">
              <div className="flex items-center gap-gutter-sm">
                <span className="w-2 h-2 rounded-full bg-light-primary dark:bg-dark-primary" />
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  No trades match the selected filters
                </h2>
              </div>
              <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Market status is{' '}
                <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">
                  {marketState}
                </strong>{' '}
                (India VIX {vix > 0 ? vix.toFixed(2) : '—'}). Autonomous trades appear here as soon as Risk Gate approves an entry.
              </p>
            </div>
            {(search || instFilter !== 'ALL' || pnlFilter !== 'ALL') && (
              <button
                type="button"
                onClick={resetFilters}
                className="self-start md:self-auto px-gutter-md py-gutter-sm rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
              >
                Reset Filters
              </button>
            )}
          </section>
        ) : (
          <section
            aria-label="Execution Book Table"
            className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg overflow-hidden"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-light-surface-secondary dark:bg-dark-surface-secondary border-b border-light-border dark:border-dark-border">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Contract
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Side
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Qty
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Entry
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      LTP / Exit
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Stop-Loss
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Target
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      P&amp;L (INR)
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Fees
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Duration
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border font-mono text-mono-sm tabular-nums">
                  {filteredPositions.map((pos) => {
                    const isOpen = pos.status.toUpperCase() === 'OPEN';
                    const pnl = isOpen ? pos.unrealized_pnl : pos.realized_pnl;
                    return (
                      <tr
                        key={pos.id}
                        tabIndex={0}
                        onClick={() => setSelectedPos(pos)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedPos(pos);
                          }
                        }}
                        className="cursor-pointer hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary transition-colors duration-state-change"
                      >
                        <td className="px-3 py-3 text-light-on-surface dark:text-dark-on-surface font-medium">
                          {pos.instrument}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`px-1.5 py-0.5 rounded-sm ${
                              pos.direction.toUpperCase() === 'LONG'
                                ? 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                                : 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                            }`}
                          >
                            {pos.direction}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right text-light-on-surface dark:text-dark-on-surface">
                          {pos.quantity}
                        </td>
                        <td className="px-3 py-3 text-right text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                          {formatINR(pos.entry_price)}
                        </td>
                        <td className="px-3 py-3 text-right text-light-on-surface dark:text-dark-on-surface">
                          {formatINR(pos.current_price)}
                        </td>
                        <td className="px-3 py-3 text-right text-light-loss dark:text-dark-loss">
                          {formatINR(pos.stop_loss)}
                        </td>
                        <td className="px-3 py-3 text-right text-light-profit dark:text-dark-profit">
                          {formatINR(pos.take_profit)}
                        </td>
                        <td
                          className={`px-3 py-3 text-right ${
                            pnl >= 0
                              ? 'text-light-profit dark:text-dark-profit'
                              : 'text-light-loss dark:text-dark-loss'
                          }`}
                        >
                          {pnl >= 0 ? '+' : ''}
                          {formatINR(pnl)}
                        </td>
                        <td className="px-3 py-3 text-right text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                          {formatINR(pos.total_fees)}
                        </td>
                        <td className="px-3 py-3 text-right text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                          {formatDuration(pos.opened_at, pos.closed_at)}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`font-label text-label-sm px-2 py-0.5 rounded-sm ${getStatusPillClass(
                              pos.status,
                              pos.exit_reason
                            )}`}
                          >
                            {isOpen ? 'OPEN' : pos.exit_reason || 'CLOSED'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )
      ) : (
        <section
          aria-label="Order History Table"
          className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg overflow-hidden"
        >
          {filteredOrders.length === 0 ? (
            <div className="p-gutter-lg text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No orders recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-light-surface-secondary dark:bg-dark-surface-secondary border-b border-light-border dark:border-dark-border">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Contract
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Side
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Qty
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Fill Price
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Slippage
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right">
                      Fees
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border font-mono text-mono-sm tabular-nums">
                  {filteredOrders.map((ord) => (
                    <tr key={ord.id}>
                      <td className="px-3 py-3 text-light-on-surface dark:text-dark-on-surface">
                        {ord.instrument}
                      </td>
                      <td className="px-3 py-3 text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {ord.side} · {ord.order_type}
                      </td>
                      <td className="px-3 py-3 text-right text-light-on-surface dark:text-dark-on-surface">
                        {ord.quantity}
                      </td>
                      <td className="px-3 py-3 text-right text-light-on-surface dark:text-dark-on-surface">
                        {formatINR(ord.price)}
                      </td>
                      <td className="px-3 py-3 text-right text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {formatINR(ord.slippage_paid)}
                      </td>
                      <td className="px-3 py-3 text-right text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {formatINR(ord.fee_incurred)}
                      </td>
                      <td className="px-3 py-3">
                        <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface">
                          {ord.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Trade Inspector Modal / Slide-over */}
      {selectedPos && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Trade Inspector"
          onClick={() => setSelectedPos(null)}
          className="fixed inset-0 z-50 flex justify-end bg-dark-background/70"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-light-surface dark:bg-dark-surface border-l border-light-border dark:border-dark-border p-gutter-lg flex flex-col justify-between overflow-y-auto"
          >
            <div className="flex flex-col gap-gutter-md">
              <header className="flex items-center justify-between pb-gutter-sm border-b border-light-border dark:border-dark-border">
                <div className="flex flex-col">
                  <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Position Inspector
                  </span>
                  <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    {selectedPos.instrument}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPos(null)}
                  aria-label="Close inspector"
                  className="p-1.5 rounded-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </header>

              <dl className="divide-y divide-light-border dark:divide-dark-border">
                <div className="py-2.5 flex justify-between">
                  <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Position ID
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {selectedPos.id.slice(0, 12)}…
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Status
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {selectedPos.status}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Quantity &amp; Direction
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {selectedPos.direction} · {selectedPos.quantity}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Entry → Current/Exit
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {formatINR(selectedPos.entry_price)} → {formatINR(selectedPos.current_price)}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Stop-Loss / Target
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {formatINR(selectedPos.stop_loss)} / {formatINR(selectedPos.take_profit)}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Total Friction &amp; Taxes
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {formatINR(selectedPos.total_fees)}
                  </dd>
                </div>
                {selectedPos.exit_reason && (
                  <div className="py-2.5 flex justify-between gap-gutter-sm">
                    <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Exit Reason
                    </dt>
                    <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface text-right">
                      {selectedPos.exit_reason}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {selectedPos.status === 'OPEN' && (
              <p className="font-mono text-mono-sm">
                Last option mark · {selectedPos.marked_at
                  ? new Date(selectedPos.marked_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST'
                  : 'Awaiting a verified quote'}
              </p>
            )}
            {selectedPos.status === 'OPEN' && selectedPos.instrument.split('_').length === 3 && (
              <form key={selectedPos.id} className="grid gap-2" onSubmit={async event => {
                event.preventDefault();
                const date = new FormData(event.currentTarget).get('expiry');
                const [name, strike, kind] = selectedPos.instrument.split('_');
                try {
                  const response = await fetch('/api/v1/positions/' + selectedPos.id + '/resolve-contract', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: [name, date, strike, kind].join('_') }),
                  });
                  const data = await response.json();
                  if (!response.ok) { onNotify('error', data.detail); return; }
                  await onRefresh();
                  onNotify('success', 'Contract expiry linked.');
                } catch { onNotify('error', 'Could not verify the contract.'); }
              }}>
                <label htmlFor="legacy-expiry">Original contract expiry</label>
                <input type="date" id="legacy-expiry" name="expiry" required />
                <button type="submit">Link verified expiry</button>
              </form>
            )}

            {selectedPos.status.toUpperCase() === 'OPEN' && (
              <button
                type="button"
                disabled={exitingId === selectedPos.id}
                onClick={() => handleManualExit(selectedPos.id)}
                className="w-full py-2.5 rounded bg-light-loss-subtle dark:bg-dark-loss-subtle border border-light-loss dark:border-dark-loss text-light-on-loss-subtle dark:text-dark-on-loss-subtle font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                {exitingId === selectedPos.id ? 'Exiting Position...' : 'Manual Exit Position'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
