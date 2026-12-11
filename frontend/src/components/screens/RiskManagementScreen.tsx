import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MemoryOverview, Position, RiskOverview } from '../../types';
import { formatINR } from '../../utils/format';

interface RiskManagementScreenProps {
  positions: Position[];
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

const BACKEND_HTTP = window.location.origin;

function formatTime(ts?: string | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RiskManagementScreen({ positions, onNotify }: RiskManagementScreenProps) {
  const [risk, setRisk] = useState<RiskOverview | null>(null);
  const [memory, setMemory] = useState<MemoryOverview | null>(null);
  const [resetting, setResetting] = useState(false);

  const fetchRiskAndShadow = useCallback(async () => {
    try {
      const [riskRes, memRes] = await Promise.all([
        fetch(`${BACKEND_HTTP}/api/v1/risk`),
        fetch(`${BACKEND_HTTP}/api/v1/memory`),
      ]);
      if (riskRes.ok) setRisk(await riskRes.json());
      if (memRes.ok) setMemory(await memRes.json());
    } catch {
      // silent retry
    }
  }, []);

  useEffect(() => {
    fetchRiskAndShadow();
    const timer = window.setInterval(fetchRiskAndShadow, 4000);
    return () => window.clearInterval(timer);
  }, [fetchRiskAndShadow]);

  const handleResetBreaker = async () => {
    setResetting(true);
    try {
      const res = await fetch(`${BACKEND_HTTP}/api/v1/risk/reset-breaker`, { method: 'POST' });
      if (res.ok) {
        onNotify('success', 'Circuit breaker reset.');
        await fetchRiskAndShadow();
      } else {
        onNotify('error', 'Failed to reset circuit breaker.');
      }
    } catch {
      onNotify('error', 'Failed to reach risk endpoint.');
    } finally {
      setResetting(false);
    }
  };

  const concentration = useMemo(() => {
    let niftyAlloc = 0;
    let bnfAlloc = 0;
    for (const p of positions) {
      const cap = p.capital_allocated ?? p.entry_price * p.quantity;
      if (p.underlying.toUpperCase().includes('BANK')) {
        bnfAlloc += cap;
      } else {
        niftyAlloc += cap;
      }
    }
    const total = niftyAlloc + bnfAlloc;
    if (total <= 0) return { niftyPct: 0, bnfPct: 0 };
    const niftyPct = (niftyAlloc / total) * 100;
    return { niftyPct, bnfPct: 100 - niftyPct };
  }, [positions]);

  const shadowSummary = useMemo(() => {
    const cfs = memory?.counterfactuals ?? [];
    let capitalSaved = 0;
    let missedAlpha = 0;
    for (const c of cfs) {
      const pnl = c.hypothetical_pnl ?? 0;
      if (pnl < 0) capitalSaved += Math.abs(pnl);
      if (pnl > 0) missedAlpha += pnl;
    }
    return {
      count: cfs.length,
      capitalSaved,
      missedAlpha,
      netEdge: capitalSaved - missedAlpha,
      rows: cfs,
    };
  }, [memory]);

  const totalEquity = risk?.total_equity ?? 500000;
  const reservedMargin = risk?.reserved_margin ?? 0;
  const marginUtilPct = totalEquity > 0 ? (reservedMargin / totalEquity) * 100 : 0;
  const riskAtStopPct = risk?.risk_at_stop_pct ?? 0;
  const breakerTripped = Boolean(risk?.circuit_breaker_tripped);

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Overall Risk Health Summary */}
      <section
        aria-label="Risk Health Summary"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-gutter-sm">
            <span
              className={`font-label text-label-sm px-2.5 py-0.5 rounded-sm ${
                breakerTripped
                  ? 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                  : 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
              }`}
            >
              {breakerTripped ? 'CIRCUIT BREAKER TRIPPED' : 'WITHIN LIMITS · ALL GATES CLEAR'}
            </span>
            {breakerTripped && (
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetBreaker}
                className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-surface-secondary dark:bg-dark-surface-elevated border border-light-border dark:border-dark-border text-light-on-surface dark:text-dark-on-surface"
              >
                {resetting ? 'Resetting...' : 'Reset Breaker'}
              </button>
            )}
          </div>
          <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            {breakerTripped
              ? risk?.circuit_breaker_reason || 'Autonomous entries halted by RiskEngineGate.'
              : `Market schedule: ${risk?.market_state || 'Checking'} · Deterministic risk guardrails active.`}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-gutter-md font-mono tabular-nums">
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Capital Exposure
            </span>
            <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
              {formatINR(reservedMargin)} ({marginUtilPct.toFixed(1)}%)
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Daily Loss Limit
            </span>
            <span className="text-mono-md text-light-profit dark:text-dark-profit">
              {formatINR(risk?.daily_loss_limit_inr ?? 20000)}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Drawdown Cap
            </span>
            <span className="text-mono-md text-light-loss dark:text-dark-loss">
              -{risk?.max_portfolio_drawdown_pct?.toFixed(2) ?? '5.00'}%
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Open Positions
            </span>
            <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
              {risk?.open_positions_count ?? positions.length} /{' '}
              {risk?.max_concurrent_positions ?? 3}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Risk at Stop
            </span>
            <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
              {formatINR(risk?.risk_at_stop_inr ?? 0)}
            </span>
          </div>
        </div>
      </section>

      {/* Risk Utilisation Bars & Gate Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        <section
          aria-label="Risk Utilisation Bars"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Exposure &amp; Threshold Utilisation
          </h2>

          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between font-mono text-mono-sm tabular-nums">
                <span className="font-body text-light-on-surface dark:text-dark-on-surface">
                  Margin Utilisation
                </span>
                <span className="text-light-on-surface dark:text-dark-on-surface">
                  {marginUtilPct.toFixed(1)}%
                </span>
              </div>
              <div className="h-2 w-full rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, marginUtilPct)}%` }}
                  className="h-full bg-light-primary dark:bg-dark-primary"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between font-mono text-mono-sm tabular-nums">
                <span className="font-body text-light-on-surface dark:text-dark-on-surface">
                  Portfolio Risk at Stop
                </span>
                <span className="text-light-profit dark:text-dark-profit">
                  {riskAtStopPct.toFixed(2)}% / {risk?.max_daily_loss_pct?.toFixed(2) ?? '4.00'}% Daily Cap
                </span>
              </div>
              <div className="h-2 w-full rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary overflow-hidden">
                <div
                  style={{
                    width: `${Math.min(
                      100,
                      (riskAtStopPct / Math.max(0.1, risk?.max_daily_loss_pct ?? 4)) * 100
                    )}%`,
                  }}
                  className="h-full bg-light-profit dark:bg-dark-profit"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between font-mono text-mono-sm tabular-nums">
                <span className="font-body text-light-on-surface dark:text-dark-on-surface">
                  Position Concentration (NIFTY vs BANKNIFTY)
                </span>
                <span className="text-light-on-surface dark:text-dark-on-surface">
                  {concentration.niftyPct.toFixed(0)}% / {concentration.bnfPct.toFixed(0)}%
                </span>
              </div>
              <div className="h-2 w-full rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary overflow-hidden flex">
                <div
                  style={{ width: `${concentration.niftyPct}%` }}
                  className="h-full bg-light-primary dark:bg-dark-primary"
                />
                <div
                  style={{ width: `${concentration.bnfPct}%` }}
                  className="h-full bg-light-profit dark:bg-dark-profit"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Risk Gate Configuration */}
        <section
          aria-label="Risk Gate Configuration"
          className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Pre-Trade Risk Gates &amp; Sizing Constraints
            </h2>
            <span className="font-mono text-mono-sm text-light-profit dark:text-dark-profit">
              Active
            </span>
          </header>

          <dl className="divide-y divide-light-border dark:divide-dark-border font-mono text-mono-sm tabular-nums">
            <div className="py-2 flex justify-between">
              <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Max Daily Loss Halt
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {risk?.max_daily_loss_pct?.toFixed(2) ?? '4.00'}% ({formatINR(risk?.daily_loss_limit_inr ?? 20000)})
              </dd>
            </div>
            <div className="py-2 flex justify-between">
              <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Single-Trade Risk Cap
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {risk?.max_trade_risk_pct?.toFixed(2) ?? '2.00'}% ({formatINR(risk?.single_trade_limit_inr ?? 10000)})
              </dd>
            </div>
            <div className="py-2 flex justify-between">
              <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Max Concurrent Positions
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {risk?.open_positions_count ?? positions.length} Active /{' '}
                {risk?.max_concurrent_positions ?? 3} Limit
              </dd>
            </div>
            <div className="py-2 flex justify-between">
              <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Minimum Reward : Risk Ratio
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {risk?.min_reward_risk_ratio?.toFixed(2) ?? '1.50'} : 1
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Counterfactual Shadow Engine */}
      <section
        aria-label="Counterfactual Shadow Engine"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md pb-gutter-sm border-b border-light-border dark:border-dark-border">
          <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Counterfactual Shadow Engine
              </h2>
              <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle">
                HYPOTHETICAL · NOT REALISED
              </span>
            </div>
            <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Tracks simulated market trajectories of vetoed setups to measure whether risk gates add net filtering edge.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-md font-mono tabular-nums">
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Vetoed Tracked
              </span>
              <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
                {shadowSummary.count} Resolved
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Hyp. Capital Saved
              </span>
              <span className="text-mono-md text-light-profit dark:text-dark-profit">
                +{formatINR(shadowSummary.capitalSaved)}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Missed Hyp. Alpha
              </span>
              <span className="text-mono-md text-light-loss dark:text-dark-loss">
                -{formatINR(shadowSummary.missedAlpha)}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Net Filter Edge (Hyp.)
              </span>
              <span className="text-mono-md text-light-primary dark:text-dark-primary">
                {shadowSummary.netEdge >= 0 ? '+' : ''}
                {formatINR(shadowSummary.netEdge)}
              </span>
            </div>
          </div>
        </div>

        {shadowSummary.rows.length === 0 ? (
          <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            No resolved counterfactual shadow evaluations recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-mono-sm tabular-nums">
              <thead>
                <tr className="border-b border-light-border dark:border-dark-border font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  <th scope="col" className="py-2 pr-3">Evaluated</th>
                  <th scope="col" className="py-2 px-3">Rejected Contract</th>
                  <th scope="col" className="py-2 px-3 text-right">Shadow Entry</th>
                  <th scope="col" className="py-2 px-3 text-right">Shadow Exit</th>
                  <th scope="col" className="py-2 px-3 text-right">Duration</th>
                  <th scope="col" className="py-2 pl-3 text-right">Hyp. Impact</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-border dark:divide-dark-border">
                {shadowSummary.rows.map((cf) => {
                  const pnl = cf.hypothetical_pnl ?? 0;
                  const saved = pnl < 0;
                  return (
                    <tr key={cf.id}>
                      <td className="py-2.5 pr-3 text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {formatTime(cf.evaluated_at)}
                      </td>
                      <td className="py-2.5 px-3 text-light-on-surface dark:text-dark-on-surface">
                        {cf.instrument}
                      </td>
                      <td className="py-2.5 px-3 text-right">{formatINR(cf.shadow_entry_price)}</td>
                      <td className="py-2.5 px-3 text-right">
                        {cf.shadow_exit_price !== null && cf.shadow_exit_price !== undefined
                          ? formatINR(cf.shadow_exit_price)
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right">{cf.tracking_duration_sec}s</td>
                      <td
                        className={`py-2.5 pl-3 text-right ${
                          saved
                            ? 'text-light-profit dark:text-dark-profit'
                            : 'text-light-loss dark:text-dark-loss'
                        }`}
                      >
                        {pnl >= 0 ? '+' : ''}
                        {pnl.toFixed(2)} pts ({cf.hypothetical_pnl_pct?.toFixed(2) ?? '0.00'}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
