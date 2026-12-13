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

  const postMortems = useMemo(() => memory?.post_mortems ?? [], [memory]);
  const calibrationBins = useMemo(() => memory?.calibration_bins ?? [], [memory]);

  const stats = useMemo(() => {
    const cleanSkillWins = postMortems.filter((p) => p.verdict === 'LOW_ADVERSE_EXCURSION_WIN').length;
    const luckyWins = postMortems.filter((p) => p.verdict === 'HIGH_ADVERSE_EXCURSION_WIN').length;
    const wins = closedPositions.filter((p) => p.realized_pnl > 0);
    const losses = closedPositions.filter((p) => p.realized_pnl <= 0);
    const winPct =
      closedPositions.length > 0 ? (wins.length / closedPositions.length) * 100 : 0;

    // Group by post-mortem verdict or exit reason
    const buckets = new Map<
      string,
      { label: string; count: number; wins: number; netPnl: number }
    >();
    if (postMortems.length > 0) {
      for (const pm of postMortems) {
        const b = buckets.get(pm.verdict) || { label: pm.verdict, count: 0, wins: 0, netPnl: 0 };
        b.count += 1;
        if (pm.won) b.wins += 1;
        b.netPnl += pm.realized_pnl;
        buckets.set(pm.verdict, b);
      }
    } else {
      for (const pos of closedPositions) {
        const key = `${pos.underlying} · ${pos.exit_reason || 'CLOSED'}`;
        const b = buckets.get(key) || { label: key, count: 0, wins: 0, netPnl: 0 };
        b.count += 1;
        if (pos.realized_pnl > 0) b.wins += 1;
        b.netPnl += pos.realized_pnl;
        buckets.set(key, b);
      }
    }

    return {
      cleanSkillWins,
      luckyWins,
      winsCount: wins.length,
      lossesCount: losses.length,
      winPct,
      patterns: Array.from(buckets.values()),
    };
  }, [closedPositions, postMortems]);

  // Real Calibration Curve SVG coordinates from calibration_bins
  const calibrationChart = useMemo(() => {
    if (calibrationBins.length === 0) return null;
    const pts = calibrationBins.map((b) => {
      const clampedPred = Math.max(0.05, Math.min(0.95, b.avg_predicted));
      const clampedEmp = Math.max(0.0, Math.min(1.0, b.empirical_win_rate));
      const x = Math.round(40 + ((clampedPred - 0.05) / 0.9) * 420);
      const y = Math.round(180 - clampedEmp * 160);
      return { x, y, bin: b };
    });
    const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    return { pts, path };
  }, [calibrationBins]);

  // Real MFE/MAE scatter points from postMortems (real intratrade mae_ratio & mfe_ratio)
  const scatterPoints = useMemo(() => {
    if (postMortems.length > 0) {
      return postMortems.slice(0, 30).map((pm) => {
        const maeNorm = Math.min(1.2, Math.max(0.0, pm.mae_ratio));
        const mfeNorm = Math.min(1.2, Math.max(0.0, pm.mfe_ratio));
        const cx = Math.round(50 + (maeNorm / 1.2) * 390);
        const cy = Math.round(170 - (mfeNorm / 1.2) * 140);
        const tone =
          pm.verdict === 'HIGH_ADVERSE_EXCURSION_WIN'
            ? 'lucky'
            : pm.won
              ? 'skill'
              : 'loss';
        return { id: pm.id, cx, cy, tone, label: `${pm.instrument} (${pm.verdict})` };
      });
    }
    return [];
  }, [postMortems]);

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
              Trade outcomes
            </h2>
            <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle">
              RECENT EXITS
            </span>
          </div>
          <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Groups outcomes by how far each position moved in its favour and against it.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-gutter-md font-mono tabular-nums">
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Low-excursion wins
            </span>
            <span className="text-mono-lg text-light-profit dark:text-dark-profit">
              {postMortems.length ? stats.cleanSkillWins : '—'}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              High-excursion wins
            </span>
            <span className="text-mono-lg text-light-warning dark:text-dark-warning">
              {stats.luckyWins}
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
              {memory?.calibration_samples ? memory.brier_score?.toFixed(4) ?? '—' : '—'}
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
                Forecasts and observed win rates
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Predicted probability vs. empirical win rate ({memory?.calibration_samples ?? 0} samples)
              </span>
            </div>
            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              ECE: {memory?.calibration_samples ? (memory.ece?.toFixed(3) ?? '—') : '—'}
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
                1.00
              </text>
              <text x="6" y="104" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]">
                0.50
              </text>
              <text x="6" y="182" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]">
                0.00
              </text>

              {/* Ideal 45-degree diagonal */}
              <line
                x1="40"
                y1="180"
                x2="460"
                y2="20"
                className="stroke-light-on-surface-secondary dark:stroke-dark-on-surface-secondary"
                strokeWidth="1.25"
                strokeDasharray="4 4"
              />

              {/* Real empirical calibration curve */}
              {calibrationChart && (
                <>
                  {calibrationChart.pts.length > 1 && (
                    <path
                      d={calibrationChart.path}
                      fill="none"
                      className="stroke-light-primary dark:stroke-dark-primary"
                      strokeWidth="2"
                    />
                  )}
                  {calibrationChart.pts.map((pt, i) => (
                    <circle
                      key={i}
                      cx={pt.x}
                      cy={pt.y}
                      r="4"
                      className="fill-light-primary dark:fill-dark-primary"
                    >
                      <title>
                        Pred: {pt.bin.avg_predicted.toFixed(2)} | Win: {(pt.bin.empirical_win_rate * 100).toFixed(1)}% ({pt.bin.count})
                      </title>
                    </circle>
                  ))}
                </>
              )}

              <text x="40" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.05
              </text>
              <text x="240" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.50
              </text>
              <text x="435" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                0.95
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
                MFE vs. MAE Trade Attribution
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Intratrade favourable vs. adverse excursion ratios ({postMortems.length} audited)
              </span>
            </div>
            <div className="flex items-center gap-gutter-sm font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-light-profit dark:bg-dark-profit" />
                Low excursion
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-light-warning dark:bg-dark-warning" />
                High excursion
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
                No post-mortem audited trades yet to plot MFE/MAE attribution.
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
                      pt.tone === 'skill'
                        ? 'fill-light-profit dark:fill-dark-profit'
                        : pt.tone === 'lucky'
                          ? 'fill-light-warning dark:fill-dark-warning'
                          : 'fill-light-loss dark:fill-dark-loss'
                    }
                  >
                    <title>{pt.label}</title>
                  </circle>
                ))}

                <text x="45" y="32" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                  MFE Ratio ↑
                </text>
                <text x="380" y="196" className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[11px]">
                  MAE Ratio →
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
              Attribution Breakdown
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Post-Mortem Verdicts
            </span>
          </header>

          {stats.patterns.length === 0 ? (
            <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No closed trade attribution buckets recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-mono-sm tabular-nums">
                <thead>
                  <tr className="border-b border-light-border dark:border-dark-border font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    <th scope="col" className="py-2 pr-3">Verdict / Bucket</th>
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

          {postMortems.length === 0 ? (
            <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Post-mortem learning records populate automatically when trades close.
            </div>
          ) : (
            <ul className="divide-y divide-light-border dark:divide-dark-border">
              {postMortems.slice(0, 4).map((pm) => (
                <li key={pm.id} className="py-2.5 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs">
                      <span
                        className={`font-label text-label-sm px-2 py-0.5 rounded-sm ${
                          pm.verdict === 'HIGH_ADVERSE_EXCURSION_WIN'
                            ? 'bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle'
                            : pm.won
                              ? 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                              : 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                        }`}
                      >
                        {pm.verdict}
                      </span>
                      <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                        {pm.instrument}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-mono-sm ${
                        pm.won
                          ? 'text-light-profit dark:text-dark-profit'
                          : 'text-light-loss dark:text-dark-loss'
                      }`}
                    >
                      {pm.realized_pnl >= 0 ? '+' : ''}
                      {formatINR(pm.realized_pnl)}
                    </span>
                  </div>
                  <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    {pm.insight}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
