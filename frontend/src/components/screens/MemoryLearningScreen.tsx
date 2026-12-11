import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MemoryOverview, Position } from '../../types';
import { formatINR } from '../../utils/format';

interface MemoryLearningScreenProps {
  closedPositions: Position[];
}

const BACKEND_HTTP = window.location.origin;

export function MemoryLearningScreen({ closedPositions }: MemoryLearningScreenProps) {
  const [memory, setMemory] = useState<MemoryOverview | null>(null);

  const fetchMemory = useCallback(async () => {
    try {
      const res = await fetch(`${BACKEND_HTTP}/api/v1/memory`);
      if (res.ok) {
        setMemory(await res.json());
      }
    } catch {
      // silent retry
    }
  }, []);

  useEffect(() => {
    fetchMemory();
    const timer = window.setInterval(fetchMemory, 6000);
    return () => window.clearInterval(timer);
  }, [fetchMemory]);

  const stats = useMemo(() => {
    const wins = closedPositions.filter((p) => p.realized_pnl > 0);
    const losses = closedPositions.filter((p) => p.realized_pnl <= 0);
    const winPct =
      closedPositions.length > 0 ? (wins.length / closedPositions.length) * 100 : 0;

    // Group closed trades by exit reason / underlying for real pattern breakdown
    const buckets = new Map<
      string,
      { label: string; count: number; wins: number; netPnl: number }
    >();
    for (const pos of closedPositions) {
      const key = `${pos.underlying} · ${pos.exit_reason || 'CLOSED'}`;
      const b = buckets.get(key) || { label: key, count: 0, wins: 0, netPnl: 0 };
      b.count += 1;
      if (pos.realized_pnl > 0) b.wins += 1;
      b.netPnl += pos.realized_pnl;
      buckets.set(key, b);
    }

    return {
      winsCount: wins.length,
      lossesCount: losses.length,
      winPct,
      patterns: Array.from(buckets.values()),
    };
  }, [closedPositions]);

  // Real MFE/MAE scatter points from closedPositions (normalized by stop/target distance)
  const scatterPoints = useMemo(() => {
    return closedPositions.slice(0, 24).map((pos) => {
      const riskDist = Math.max(0.1, Math.abs(pos.entry_price - pos.stop_loss));
      const targetDist = Math.max(0.1, Math.abs(pos.take_profit - pos.entry_price));
      const pnlPts = pos.current_price - pos.entry_price;
      const maeNorm = pnlPts < 0 ? Math.min(1, Math.abs(pnlPts) / riskDist) : 0.15;
      const mfeNorm = pnlPts > 0 ? Math.min(1, pnlPts / targetDist) : 0.15;
      const cx = Math.round(50 + maeNorm * 380);
      const cy = Math.round(170 - mfeNorm * 140);
      const won = pos.realized_pnl > 0;
      return { id: pos.id, cx, cy, won, label: pos.instrument };
    });
  }, [closedPositions]);

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Epistemic Post-Mortem Summary Strip */}
      <section
        aria-label="Epistemic Validation Summary"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md"
      >
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Post-Mortem Epistemic Validation
            </h2>
            <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle">
              LIVE TELEMETRY
            </span>
          </div>
          <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Tracks empirical win calibration, episodic vector memory cases, and realized trade attribution.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-gutter-md font-mono tabular-nums">
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Winning Trades
            </span>
            <span className="text-mono-lg text-light-profit dark:text-dark-profit">
              {stats.winsCount} ({stats.winPct.toFixed(1)}%)
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Losing Trades
            </span>
            <span className="text-mono-lg text-light-loss dark:text-dark-loss">
              {stats.lossesCount}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Episodic Cases
            </span>
            <span className="text-mono-lg text-light-on-surface dark:text-dark-on-surface">
              {memory?.episodic_cases_count ?? 0}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Vetoed Setups
            </span>
            <span className="text-mono-lg text-light-warning dark:text-dark-warning">
              {memory?.vetoed_decisions_count ?? 0}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Brier Score
            </span>
            <span className="text-mono-lg text-light-primary dark:text-dark-primary">
              {(memory?.brier_score ?? 0.25).toFixed(4)}
            </span>
          </div>
        </div>
      </section>

      {/* Calibration Chart & MFE/MAE Attribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        <section
          aria-label="Confidence Calibration Chart"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between gap-gutter-sm">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Bayesian Confidence Calibration
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                {memory?.calibration_samples ?? 0} calibration samples recorded in session
              </span>
            </div>
            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              Brier: {(memory?.brier_score ?? 0.25).toFixed(3)}
            </span>
          </header>

          <div className="w-full h-[220px] flex flex-col justify-center">
            <svg viewBox="0 0 480 200" className="w-full h-full overflow-visible">
              <line x1="40" y1="20" x2="460" y2="20" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
              <line x1="40" y1="60" x2="460" y2="60" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
              <line x1="40" y1="100" x2="460" y2="100" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
              <line x1="40" y1="140" x2="460" y2="140" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
              <line x1="40" y1="180" x2="460" y2="180" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />

              <text x="6" y="24" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]">
                0.80
              </text>
              <text x="6" y="104" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]">
                0.65
              </text>
              <text x="6" y="182" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]">
                0.50
              </text>

              <line
                x1="40"
                y1="180"
                x2="460"
                y2="20"
                className="stroke-light-on-surface-secondary dark:stroke-dark-on-surface-secondary"
                strokeWidth="1.25"
                strokeDasharray="4 4"
              />

              <text x="40" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.50
              </text>
              <text x="160" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.60
              </text>
              <text x="280" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.70
              </text>
              <text x="405" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.80
              </text>
            </svg>
          </div>
        </section>

        {/* MFE vs MAE Excursion Attribution */}
        <section
          aria-label="MFE and MAE Attribution"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Outcome Excursion Attribution
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Closed trade outcome distribution ({closedPositions.length} closed trades)
              </span>
            </div>
            <div className="flex items-center gap-gutter-sm font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-light-profit dark:bg-dark-profit" />
                Win
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-light-loss dark:bg-dark-loss" />
                Loss
              </span>
            </div>
          </header>

          <div className="w-full h-[220px]">
            {scatterPoints.length === 0 ? (
              <div className="h-full flex items-center justify-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                No closed trades yet to plot excursion attribution.
              </div>
            ) : (
              <svg viewBox="0 0 480 200" className="w-full h-full overflow-visible">
                <line x1="40" y1="20" x2="40" y2="180" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
                <line x1="40" y1="180" x2="460" y2="180" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" />
                <line x1="40" y1="100" x2="460" y2="100" className="stroke-light-border dark:stroke-dark-border" strokeWidth="1" strokeDasharray="3 3" />

                {scatterPoints.map((pt) => (
                  <circle
                    key={pt.id}
                    cx={pt.cx}
                    cy={pt.cy}
                    r="5"
                    className={
                      pt.won
                        ? 'fill-light-profit dark:fill-dark-profit'
                        : 'fill-light-loss dark:fill-dark-loss'
                    }
                  >
                    <title>{pt.label}</title>
                  </circle>
                ))}

                <text x="45" y="32" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                  Favourable ↑
                </text>
                <text x="385" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                  Adverse →
                </text>
              </svg>
            )}
          </div>
        </section>
      </div>

      {/* Pattern Performance & Recent Learning Events */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-start">
        <section
          aria-label="Pattern Performance"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Realized Breakdown by Outcome
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Closed Trades
            </span>
          </header>

          {stats.patterns.length === 0 ? (
            <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No closed trade buckets recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-mono-sm tabular-nums">
                <thead>
                  <tr className="border-b border-light-border dark:border-dark-border font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    <th scope="col" className="py-2 pr-3">Bucket</th>
                    <th scope="col" className="py-2 px-2 text-right">N</th>
                    <th scope="col" className="py-2 px-2 text-right">Win %</th>
                    <th scope="col" className="py-2 pl-2 text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {stats.patterns.map((p) => (
                    <tr key={p.label}>
                      <td className="py-2.5 pr-3 font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                        {p.label}
                      </td>
                      <td className="py-2.5 px-2 text-right">{p.count}</td>
                      <td className="py-2.5 px-2 text-right">
                        {((p.wins / p.count) * 100).toFixed(1)}%
                      </td>
                      <td
                        className={`py-2.5 pl-2 text-right ${
                          p.netPnl >= 0
                            ? 'text-light-profit dark:text-dark-profit'
                            : 'text-light-loss dark:text-dark-loss'
                        }`}
                      >
                        {p.netPnl >= 0 ? '+' : ''}
                        {formatINR(p.netPnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Recent Learning Events / Episodic Memory */}
        <section
          aria-label="Recent Learning Events"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Recent Post-Mortem &amp; Episodic Memory
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Vector Store ({memory?.episodic_cases_count ?? 0})
            </span>
          </header>

          {closedPositions.length === 0 && (memory?.episodic_cases.length ?? 0) === 0 ? (
            <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Post-mortem learning records populate automatically when trades close.
            </div>
          ) : (
            <ul className="divide-y divide-light-border dark:divide-dark-border">
              {closedPositions.slice(0, 4).map((pos) => {
                const won = pos.realized_pnl > 0;
                return (
                  <li key={pos.id} className="py-2.5 flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <div className="flex items-center gap-gutter-xs">
                        <span
                          className={`font-label text-label-sm px-2 py-0.5 rounded-sm ${
                            won
                              ? 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                              : 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                          }`}
                        >
                          {pos.exit_reason || (won ? 'WIN' : 'LOSS')}
                        </span>
                        <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                          {pos.instrument}
                        </span>
                      </div>
                      <span
                        className={`font-mono text-mono-sm ${
                          won
                            ? 'text-light-profit dark:text-dark-profit'
                            : 'text-light-loss dark:text-dark-loss'
                        }`}
                      >
                        {pos.realized_pnl >= 0 ? '+' : ''}
                        {formatINR(pos.realized_pnl)}
                      </span>
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Entry {formatINR(pos.entry_price)} → Exit {formatINR(pos.current_price)} · Fees{' '}
                      {formatINR(pos.total_fees)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
