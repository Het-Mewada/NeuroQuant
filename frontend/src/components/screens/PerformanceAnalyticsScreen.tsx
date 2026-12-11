import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AnalyticsOverview, Position } from '../../types';
import { formatINR } from '../../utils/format';

interface PerformanceAnalyticsScreenProps {
  closedPositions: Position[];
}

const BACKEND_HTTP = window.location.origin;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function PerformanceAnalyticsScreen({ closedPositions }: PerformanceAnalyticsScreenProps) {
  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [instFilter, setInstFilter] = useState<'ALL' | 'NIFTY' | 'BANKNIFTY'>('ALL');

  const fetchAnalytics = useCallback(async () => {
    try {
      const res = await fetch(`${BACKEND_HTTP}/api/v1/analytics`);
      if (res.ok) setAnalytics(await res.json());
    } catch {
      // silent retry
    }
  }, []);

  useEffect(() => {
    fetchAnalytics();
    const timer = window.setInterval(fetchAnalytics, 6000);
    return () => window.clearInterval(timer);
  }, [fetchAnalytics]);

  const filteredClosed = useMemo(() => {
    if (instFilter === 'ALL') return closedPositions;
    return closedPositions.filter((p) => p.underlying.toUpperCase().includes(instFilter));
  }, [closedPositions, instFilter]);

  // Real equity & underwater drawdown geometry from closed trades
  const curveChart = useMemo(() => {
    const pts = analytics?.realized_curve ?? [];
    if (pts.length === 0) return null;

    const width = 650;
    const eqTop = 20;
    const eqBottom = 115;
    const eqHeight = eqBottom - eqTop;
    const vals = pts.map((p) => p.equity);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const pad = Math.max(500, (maxV - minV) * 0.15);
    const yMin = minV - pad;
    const yMax = maxV + pad;
    const span = yMax - yMin || 1;

    let peak = vals[0];
    const eqPoints: string[] = [];
    const ddPoints: string[] = [];

    pts.forEach((p, idx) => {
      const x = pts.length === 1 ? width : Math.round((idx / (pts.length - 1)) * width);
      const y = Math.round(eqBottom - ((p.equity - yMin) / span) * eqHeight);
      eqPoints.push(`${idx === 0 ? 'M' : 'L'} ${x} ${y}`);

      if (p.equity > peak) peak = p.equity;
      const ddPct = peak > 0 ? ((peak - p.equity) / peak) * 100 : 0;
      const ddY = Math.round(145 + Math.min(35, ddPct * 4));
      ddPoints.push(`${idx === 0 ? 'M' : 'L'} ${x} ${ddY}`);
    });

    return {
      eqPath: pts.length === 1 ? `M 0 ${eqPoints[0].split(' ')[2]} L ${width} ${eqPoints[0].split(' ')[2]}` : eqPoints.join(' '),
      ddPath: pts.length === 1 ? `M 0 145 L ${width} 145` : ddPoints.join(' '),
      startLabel: new Date(pts[0].timestamp).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      endLabel: new Date(pts[pts.length - 1].timestamp).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
    };
  }, [analytics]);

  // Real P&L distribution histogram buckets
  const histogram = useMemo(() => {
    const buckets = [
      { label: '≤-5k', count: 0, profit: false },
      { label: '-5k..0', count: 0, profit: false },
      { label: '0..2k', count: 0, profit: true },
      { label: '2k..5k', count: 0, profit: true },
      { label: '>5k', count: 0, profit: true },
    ];
    for (const p of filteredClosed) {
      const v = p.realized_pnl;
      if (v <= -5000) buckets[0].count += 1;
      else if (v <= 0) buckets[1].count += 1;
      else if (v <= 2000) buckets[2].count += 1;
      else if (v <= 5000) buckets[3].count += 1;
      else buckets[4].count += 1;
    }
    const maxCount = Math.max(1, ...buckets.map((b) => b.count));
    return buckets.map((b) => ({
      ...b,
      heightPx: b.count === 0 ? 4 : Math.max(14, Math.round((b.count / maxCount) * 120)),
    }));
  }, [filteredClosed]);

  // Real monthly P&L map
  const monthlyReturns = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of filteredClosed) {
      const d = new Date(p.closed_at || p.opened_at);
      if (!Number.isNaN(d.getTime())) {
        const m = d.getMonth();
        map.set(m, (map.get(m) ?? 0) + p.realized_pnl);
      }
    }
    return MONTHS.map((name, idx) => ({
      name,
      pnl: map.get(idx) ?? null,
    }));
  }, [filteredClosed]);

  const netRealized = analytics?.net_realized_pnl ?? 0;

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Filter Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-sm">
          <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle">
            SIMULATED RETURNS · REAL EXECUTION LEDGER
          </span>
          <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            {analytics?.total_closed_trades ?? 0} Closed Trades
          </span>
        </div>
        <select
          aria-label="Instrument filter"
          value={instFilter}
          onChange={(e) => setInstFilter(e.target.value as 'ALL' | 'NIFTY' | 'BANKNIFTY')}
          className="rounded bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface dark:text-dark-on-surface py-1.5 pl-3 pr-8 self-start sm:self-auto"
        >
          <option value="ALL">All Instruments</option>
          <option value="NIFTY">NIFTY 50</option>
          <option value="BANKNIFTY">BANK NIFTY</option>
        </select>
      </div>

      {/* Quantitative Metrics Strip */}
      <section
        aria-label="Performance Summary"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-gutter-md font-mono tabular-nums"
      >
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Net Realised
          </span>
          <span
            className={`text-mono-md ${
              netRealized >= 0
                ? 'text-light-profit dark:text-dark-profit'
                : 'text-light-loss dark:text-dark-loss'
            }`}
          >
            {netRealized >= 0 ? '+' : ''}
            {formatINR(netRealized)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Win Rate
          </span>
          <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
            {(analytics?.win_rate_pct ?? 0).toFixed(1)}%
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Profit Factor
          </span>
          <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
            {(analytics?.profit_factor ?? 0).toFixed(2)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Avg Win
          </span>
          <span className="text-mono-md text-light-profit dark:text-dark-profit">
            +{formatINR(analytics?.avg_win ?? 0)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Avg Loss
          </span>
          <span className="text-mono-md text-light-loss dark:text-dark-loss">
            -{formatINR(analytics?.avg_loss ?? 0)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Total Fees
          </span>
          <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
            {formatINR(analytics?.total_fees ?? 0)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Max Drawdown
          </span>
          <span className="text-mono-md text-light-loss dark:text-dark-loss">
            -{(analytics?.max_drawdown_pct ?? 0).toFixed(2)}%
          </span>
        </div>
        <div className="flex flex-col">
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Total Slippage
          </span>
          <span className="text-mono-md text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            {formatINR(analytics?.total_slippage ?? 0)}
          </span>
        </div>
      </section>

      {/* Equity & Drawdown + P&L Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        <section
          aria-label="Equity and Drawdown Chart"
          className="lg:col-span-8 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Realized Equity Curve &amp; Underwater Drawdown
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              {analytics?.realized_curve.length ?? 0} settled points
            </span>
          </header>

          {!curveChart ? (
            <div className="h-[220px] flex items-center justify-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No closed trades settled yet to plot realized equity curve.
            </div>
          ) : (
            <div className="w-full h-[220px] flex flex-col justify-between">
              <svg viewBox="0 0 700 185" preserveAspectRatio="none" className="w-full flex-1 overflow-visible">
                <line x1="0" y1="25" x2="650" y2="25" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
                <line x1="0" y1="70" x2="650" y2="70" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
                <line x1="0" y1="115" x2="650" y2="115" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
                <path
                  d={curveChart.eqPath}
                  fill="none"
                  className="stroke-light-primary dark:stroke-dark-primary"
                  strokeWidth="2"
                />

                <line x1="0" y1="145" x2="650" y2="145" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
                <text x="658" y="148" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]">
                  DD 0%
                </text>
                <text x="658" y="176" className="fill-light-loss dark:fill-dark-loss font-mono text-[10px]">
                  -{(analytics?.max_drawdown_pct ?? 0).toFixed(1)}%
                </text>
                <path
                  d={curveChart.ddPath}
                  fill="none"
                  className="stroke-light-loss dark:stroke-dark-loss"
                  strokeWidth="1.5"
                />
              </svg>
              <div className="flex items-center justify-between pr-12 pt-1 font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                <span>{curveChart.startLabel}</span>
                <span>{curveChart.endLabel}</span>
              </div>
            </div>
          )}
        </section>

        {/* P&L Distribution */}
        <section
          aria-label="P&L Distribution"
          className="lg:col-span-4 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col justify-between gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              P&amp;L Distribution
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              {analytics?.winning_trades ?? 0}W / {analytics?.losing_trades ?? 0}L
            </span>
          </header>

          <div className="flex items-end justify-between gap-2 h-[160px] pt-4 border-b border-light-border dark:border-dark-border">
            {histogram.map((b) => (
              <div key={b.label} className="flex-1 flex flex-col items-center gap-1">
                <span className="font-mono text-[10px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  {b.count}
                </span>
                <div
                  style={{ height: `${b.heightPx}px` }}
                  className={`w-full rounded-t-sm ${
                    b.count === 0
                      ? 'bg-light-surface-secondary dark:bg-dark-surface-secondary'
                      : b.profit
                        ? 'bg-light-profit dark:bg-dark-profit'
                        : 'bg-light-loss dark:bg-dark-loss'
                  }`}
                />
                <span className="font-mono text-[11px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  {b.label}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Monthly Returns & Breakdown by Instrument */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        <section
          aria-label="Monthly Returns Heatmap"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Monthly Realized P&amp;L
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              INR Net
            </span>
          </header>

          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 font-mono text-mono-sm tabular-nums">
            {monthlyReturns.map((m) => {
              const cls =
                m.pnl === null
                  ? 'bg-light-surface-secondary dark:bg-dark-surface-secondary text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                  : m.pnl >= 0
                    ? 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                    : 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle';
              return (
                <div key={m.name} className={`p-2 rounded text-center ${cls}`}>
                  <div className="text-[11px] opacity-80">{m.name}</div>
                  <div className="text-[11px]">
                    {m.pnl === null ? '—' : formatINR(m.pnl)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section
          aria-label="Performance Breakdown"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Performance by Underlying
          </h2>
          {(analytics?.by_underlying.length ?? 0) === 0 ? (
            <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No closed trades recorded by underlying yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-mono-sm tabular-nums">
                <thead>
                  <tr className="border-b border-light-border dark:border-dark-border font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    <th scope="col" className="py-2 pr-3">Underlying</th>
                    <th scope="col" className="py-2 px-2 text-right">Trades</th>
                    <th scope="col" className="py-2 px-2 text-right">Win %</th>
                    <th scope="col" className="py-2 px-2 text-right">Fees</th>
                    <th scope="col" className="py-2 pl-2 text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {analytics!.by_underlying.map((row) => (
                    <tr key={row.underlying}>
                      <td className="py-2 pr-3 font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                        {row.underlying}
                      </td>
                      <td className="py-2 px-2 text-right">{row.trades}</td>
                      <td className="py-2 px-2 text-right">
                        {row.trades > 0 ? ((row.wins / row.trades) * 100).toFixed(1) : '0.0'}%
                      </td>
                      <td className="py-2 px-2 text-right">{formatINR(row.fees)}</td>
                      <td
                        className={`py-2 pl-2 text-right ${
                          row.net_pnl >= 0
                            ? 'text-light-profit dark:text-dark-profit'
                            : 'text-light-loss dark:text-dark-loss'
                        }`}
                      >
                        {row.net_pnl >= 0 ? '+' : ''}
                        {formatINR(row.net_pnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
