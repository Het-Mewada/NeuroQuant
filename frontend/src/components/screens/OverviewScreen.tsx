import { useEffect, useMemo, useState } from 'react';
import { Terminal } from 'lucide-react';
import type {
  AccountSummary,
  Decision,
  EquityPoint,
  Position,
  ScreenId,
} from '../../types';
import { formatINR } from '../../utils/format';

interface OverviewScreenProps {
  summary: AccountSummary | null;
  positions: Position[];
  closedPositions: Position[];
  decisions: Decision[];
  equityHistory: EquityPoint[];
  vix: number;
  vixChangePct: number;
  wsConnected: boolean;
  onNavigate: (screen: ScreenId) => void;
}

type ChartRange = '1D' | '1W' | '1M' | '3M' | 'ALL';

const BACKEND_HTTP = window.location.origin;
const DEFAULT_PAPER_CAPITAL = 500000;

function formatShortTime(ts?: string | null): string {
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

function formatShortDate(ts?: string | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
  });
}

function getActionBadgeClass(action: string): string {
  const upper = action.toUpperCase();
  if (upper.includes('VETO') || upper.includes('REJECT') || upper.includes('BLOCK')) {
    return 'bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle';
  }
  if (upper.includes('ENTRY') || upper.includes('BUY') || upper.includes('ENTER')) {
    return 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle';
  }
  if (upper.includes('REGIME')) {
    return 'bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle';
  }
  return 'bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface';
}

export function OverviewScreen({
  summary,
  positions,
  closedPositions,
  decisions,
  equityHistory,
  vix,
  vixChangePct,
  wsConnected,
  onNavigate,
}: OverviewScreenProps) {
  const [range, setRange] = useState<ChartRange>('1D');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [persistedSeries, setPersistedSeries] = useState<EquityPoint[]>([]);

  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      try {
        const res = await fetch(`${BACKEND_HTTP}/api/v1/equity-history?range=${range}`);
        if (res.ok && active) {
          setPersistedSeries(await res.json());
        }
      } catch {
        // silent fallback to live session history
      }
    };
    loadHistory();
    const timer = window.setInterval(loadHistory, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [range]);

  const investedCapital = summary?.net_invested_capital ?? DEFAULT_PAPER_CAPITAL;
  const totalEquity = summary?.total_equity ?? investedCapital;
  const availableCash = summary?.available_cash ?? investedCapital;
  const reservedMargin = summary?.reserved_margin ?? 0;
  const unrealizedPnl = summary?.unrealized_pnl ?? 0;
  const realizedPnl = summary?.realized_pnl ?? 0;
  const totalPnl = unrealizedPnl + realizedPnl;
  const totalPnlPct = investedCapital > 0 ? (totalPnl / investedCapital) * 100 : 0;
  const utilizationPct = totalEquity > 0 ? (reservedMargin / totalEquity) * 100 : 0;

  // Compute real portfolio risk at stop-loss across open positions
  const portfolioRiskAtStop = useMemo(() => {
    return positions.reduce((acc, pos) => {
      const stopDist = Math.abs(pos.entry_price - pos.stop_loss);
      return acc + stopDist * pos.quantity;
    }, 0);
  }, [positions]);
  const portfolioRiskPct = totalEquity > 0 ? (portfolioRiskAtStop / totalEquity) * 100 : 0;

  // Compute real capital exposure by underlying
  const exposure = useMemo(() => {
    let niftyMargin = 0;
    let bnfMargin = 0;
    for (const pos of positions) {
      const alloc = pos.capital_allocated ?? pos.entry_price * pos.quantity;
      if (pos.underlying.toUpperCase().includes('BANK')) {
        bnfMargin += alloc;
      } else {
        niftyMargin += alloc;
      }
    }
    const base = totalEquity > 0 ? totalEquity : 1;
    const niftyPct = Math.min(100, (niftyMargin / base) * 100);
    const bnfPct = Math.min(100 - niftyPct, (bnfMargin / base) * 100);
    const cashPct = Math.max(0, 100 - niftyPct - bnfPct);
    return { niftyPct, bnfPct, cashPct };
  }, [positions, totalEquity]);

  // Combine persisted SQLite snapshots with live session points
  const filteredSeries = useMemo(() => {
    const merged = [...persistedSeries];
    const lastTs = merged[merged.length - 1]?.timestamp ?? 0;
    for (const pt of equityHistory) {
      if (pt.timestamp > lastTs) {
        merged.push(pt);
      }
    }
    if (merged.length === 0) {
      return [{ timestamp: 0, equity: totalEquity }];
    }
    return merged;
  }, [persistedSeries, equityHistory, totalEquity]);

  // Compute SVG path coordinates from real equityHistory
  const chartGeometry = useMemo(() => {
    const width = 705;
    const topY = 30;
    const bottomY = 195;
    const height = bottomY - topY;

    const values = filteredSeries.map((p) => p.equity);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const pad = Math.max(1000, (maxVal - minVal) * 0.15);
    const yMin = minVal - pad;
    const yMax = maxVal + pad;
    const ySpan = yMax - yMin || 1;

    const coords = filteredSeries.map((pt, idx) => {
      const x =
        filteredSeries.length === 1
          ? width
          : Math.round((idx / (filteredSeries.length - 1)) * width);
      const y = Math.round(bottomY - ((pt.equity - yMin) / ySpan) * height);
      return { x, y, pt };
    });

    const linePath =
      coords.length === 1
        ? `M 0 ${coords[0].y} L ${width} ${coords[0].y}`
        : coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');

    const areaPath =
      coords.length === 1
        ? `M 0 ${coords[0].y} L ${width} ${coords[0].y} L ${width} ${bottomY} L 0 ${bottomY} Z`
        : `${linePath} L ${coords[coords.length - 1].x} ${bottomY} L ${coords[0].x} ${bottomY} Z`;

    const firstEq = filteredSeries[0]?.equity ?? totalEquity;
    const lastEq = filteredSeries[filteredSeries.length - 1]?.equity ?? totalEquity;
    const periodDeltaPct = firstEq > 0 ? ((lastEq - firstEq) / firstEq) * 100 : 0;

    const ticks = [0, 1, 2, 3].map((i) => {
      const val = yMax - (i / 3) * ySpan;
      const y = Math.round(topY + (i / 3) * height);
      return { y, label: `₹${(val / 100000).toFixed(2)}L` };
    });

    return { coords, linePath, areaPath, periodDeltaPct, ticks };
  }, [filteredSeries, totalEquity]);

  const latestDecision = decisions[0] ?? null;
  const recentDecisions = decisions.slice(0, 4);
  const recentTrades = useMemo(() => {
    return [...positions, ...closedPositions].slice(0, 4);
  }, [positions, closedPositions]);

  const hoveredPoint =
    hoverIdx !== null && chartGeometry.coords[hoverIdx]
      ? chartGeometry.coords[hoverIdx]
      : null;

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Hero Portfolio Equity & Capital Summary Strip */}
      <section
        aria-label="Portfolio Summary"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg"
      >
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-gutter-lg">
          {/* Dominant Equity Focal Point */}
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Total Virtual Equity
              </span>
              <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle">
                Simulated · Paper Capital
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-gutter-md">
              <span className="font-display text-display-lg-mobile md:text-display-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatINR(totalEquity)}
              </span>
              <div className="flex items-center gap-gutter-xs">
                <span
                  className={`font-mono text-mono-lg tabular-nums ${
                    totalPnl >= 0
                      ? 'text-light-profit dark:text-dark-profit'
                      : 'text-light-loss dark:text-dark-loss'
                  }`}
                >
                  {totalPnl >= 0 ? '+' : ''}
                  {formatINR(totalPnl)} ({totalPnlPct >= 0 ? '+' : ''}
                  {totalPnlPct.toFixed(2)}%)
                </span>
                <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  net P&amp;L
                </span>
              </div>
            </div>
          </div>

          {/* Secondary Portfolio Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-gutter-lg gap-y-gutter-md pt-gutter-md xl:pt-0 border-t xl:border-t-0 border-light-border dark:border-dark-border">
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Available Cash
              </span>
              <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatINR(availableCash)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Reserved Margin
              </span>
              <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatINR(reservedMargin)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Unrealised P&amp;L
              </span>
              <span
                className={`font-mono text-mono-md tabular-nums ${
                  unrealizedPnl >= 0
                    ? 'text-light-profit dark:text-dark-profit'
                    : 'text-light-loss dark:text-dark-loss'
                }`}
              >
                {unrealizedPnl >= 0 ? '+' : ''}
                {formatINR(unrealizedPnl)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Realised P&amp;L
              </span>
              <span
                className={`font-mono text-mono-md tabular-nums ${
                  realizedPnl >= 0
                    ? 'text-light-profit dark:text-dark-profit'
                    : 'text-light-loss dark:text-dark-loss'
                }`}
              >
                {realizedPnl >= 0 ? '+' : ''}
                {formatINR(realizedPnl)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Capital Utilisation
              </span>
              <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {utilizationPct.toFixed(1)}%
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Open Positions
              </span>
              <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {summary?.open_positions_count ?? positions.length}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Primary 12-Column Grid: Equity Curve (8 cols) + AI Portfolio Manager (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        {/* Portfolio Performance Chart */}
        <section
          aria-label="Portfolio Performance Chart"
          className="lg:col-span-8 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col justify-between gap-gutter-md"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-gutter-sm">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Portfolio Performance
                </h2>
                <span
                  className={`font-mono text-mono-md tabular-nums ${
                    chartGeometry.periodDeltaPct >= 0
                      ? 'text-light-profit dark:text-dark-profit'
                      : 'text-light-loss dark:text-dark-loss'
                  }`}
                >
                  {chartGeometry.periodDeltaPct >= 0 ? '+' : ''}
                  {chartGeometry.periodDeltaPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-center gap-gutter-md">
                <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  <span className="w-2.5 h-0.5 bg-light-primary dark:bg-dark-primary inline-block" />
                  NeuroQuant Equity ({filteredSeries.length} samples)
                </span>
              </div>
            </div>

            {/* Timeframe Segmented Control */}
            <div
              role="tablist"
              aria-label="Chart time range"
              className="inline-flex items-center p-0.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border self-start sm:self-auto"
            >
              {(['1D', '1W', '1M', '3M', 'ALL'] as const).map((r) => {
                const active = range === r;
                return (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setRange(r)}
                    className={`px-2.5 py-1 rounded-sm font-mono text-mono-sm transition-colors duration-state-change ${
                      active
                        ? 'bg-light-surface dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                        : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive SVG Equity Curve */}
          <div
            className="relative w-full h-[260px] select-none flex flex-col justify-between"
            onMouseMove={(e) => {
              if (chartGeometry.coords.length === 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const idx = Math.round(relX * (chartGeometry.coords.length - 1));
              setHoverIdx(idx);
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <svg viewBox="0 0 760 225" preserveAspectRatio="none" className="w-full flex-1 overflow-visible">
              <defs>
                <linearGradient id="equity-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {chartGeometry.ticks.map((t, i) => (
                <g key={i}>
                  <line
                    x1="0"
                    y1={t.y}
                    x2="705"
                    y2={t.y}
                    className="stroke-light-border dark:stroke-dark-border"
                    strokeWidth="1"
                  />
                  <text
                    x="712"
                    y={t.y + 3}
                    className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]"
                  >
                    {t.label}
                  </text>
                </g>
              ))}

              <path
                d={chartGeometry.areaPath}
                fill="url(#equity-grad)"
                className="text-light-primary dark:text-dark-primary"
              />
              <path
                d={chartGeometry.linePath}
                fill="none"
                className="stroke-light-primary dark:stroke-dark-primary"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />

              {hoveredPoint && (
                <>
                  <line
                    x1={hoveredPoint.x}
                    y1="10"
                    x2={hoveredPoint.x}
                    y2="215"
                    className="stroke-light-on-surface-secondary dark:stroke-dark-on-surface-secondary"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={hoveredPoint.x}
                    cy={hoveredPoint.y}
                    r="4"
                    className="fill-light-primary dark:fill-dark-primary stroke-light-surface dark:stroke-dark-surface"
                    strokeWidth="2"
                  />
                </>
              )}
            </svg>

            {hoveredPoint && (
              <div className="pointer-events-none absolute top-2 left-4 z-10 px-3 py-2 rounded bg-light-surface-elevated dark:bg-dark-surface-elevated border border-light-border dark:border-dark-border">
                <div className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary mb-1">
                  {new Date(hoveredPoint.pt.timestamp).toLocaleTimeString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                    hour12: false,
                  })}{' '}
                  IST
                </div>
                <div className="flex items-center justify-between gap-gutter-md">
                  <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Equity
                  </span>
                  <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {formatINR(hoveredPoint.pt.equity)}
                  </span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pr-12 pt-2 font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary tabular-nums">
              <span>
                {formatShortTime(new Date(filteredSeries[0]?.timestamp ?? Date.now()).toISOString())}
              </span>
              <span>
                {formatShortTime(
                  new Date(
                    filteredSeries[filteredSeries.length - 1]?.timestamp ?? Date.now()
                  ).toISOString()
                )}
              </span>
            </div>
          </div>
        </section>

        {/* AI Portfolio Manager Panel */}
        <section
          aria-label="AI Portfolio Manager"
          className="lg:col-span-4 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col justify-between gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                AI Portfolio Manager
              </h2>
              <span
                role="status"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary" />
                <span className="font-label text-label-sm">
                  {wsConnected ? 'LIVE · SCANNING' : 'POLLING'}
                </span>
              </span>
            </header>

            {/* Latest Decision Summary */}
            <div className="p-gutter-sm rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Latest Decision
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  {latestDecision ? formatShortTime(latestDecision.timestamp) : '—'}
                </span>
              </div>
              <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface text-pretty">
                {latestDecision
                  ? `${latestDecision.action} ${latestDecision.instrument}: ${
                      latestDecision.veto_reason ||
                      latestDecision.rationale ||
                      'Executed by arbiter'
                    }`
                  : 'No AI decisions recorded yet. Waiting for market cycle.'}
              </p>
            </div>

            {/* Structured Manager Telemetry */}
            <dl className="divide-y divide-light-border dark:divide-dark-border">
              <div className="py-2 flex items-center justify-between gap-gutter-sm">
                <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Market Regime
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface text-right">
                  {latestDecision?.regime || 'Awaiting telemetry'}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-gutter-sm">
                <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Market State
                </dt>
                <dd className="font-mono text-mono-sm text-light-profit dark:text-dark-profit text-right">
                  {summary?.market_state || 'Connecting'}
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-gutter-sm">
                <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Active Positions
                </dt>
                <dd className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface text-right">
                  {positions.length} Open ({formatINR(reservedMargin)} Margin)
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-gutter-sm">
                <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Market Coverage
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface text-right">
                  NIFTY 50, BANK NIFTY
                </dd>
              </div>
            </dl>
          </div>

          <footer className="pt-gutter-sm border-t border-light-border dark:border-dark-border flex items-center justify-between gap-gutter-sm">
            <button
              type="button"
              onClick={() => onNavigate('terminal')}
              className="inline-flex items-center gap-1.5 font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Open AI Terminal</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('decision-intelligence')}
              className="font-label text-label-lg text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface"
            >
              Decision Log →
            </button>
          </footer>
        </section>
      </div>

      {/* Lower Workspace Grid: Exposure (4 cols) + Recent AI Decisions (4 cols) + Recent Trades (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        {/* Portfolio Exposure & Market Snapshot */}
        <section
          aria-label="Market Overview and Exposure"
          className="lg:col-span-4 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col justify-between gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Capital &amp; Index Exposure
              </h2>
              <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                {utilizationPct.toFixed(1)}% Deployed
              </span>
            </header>

            {/* Stacked Capital Allocation Bar */}
            <div className="flex flex-col gap-gutter-xs">
              <div className="h-2.5 w-full rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary overflow-hidden flex">
                <div
                  style={{ width: `${exposure.niftyPct}%` }}
                  className="bg-light-primary dark:bg-dark-primary"
                  title="NIFTY 50 Options"
                />
                <div
                  style={{ width: `${exposure.bnfPct}%` }}
                  className="bg-light-profit dark:bg-dark-profit"
                  title="BANK NIFTY Options"
                />
              </div>
              <div className="flex items-center justify-between font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                <span>NIFTY {exposure.niftyPct.toFixed(1)}%</span>
                <span>BANKNIFTY {exposure.bnfPct.toFixed(1)}%</span>
                <span>Cash {exposure.cashPct.toFixed(1)}%</span>
              </div>
            </div>

            {/* Market Micro-Indicators */}
            <dl className="divide-y divide-light-border dark:divide-dark-border border-t border-light-border dark:border-dark-border">
              <div className="py-2 flex items-center justify-between gap-gutter-sm">
                <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  India VIX
                </dt>
                <dd className="flex items-baseline gap-gutter-sm font-mono tabular-nums">
                  <span className="text-mono-md text-light-on-surface dark:text-dark-on-surface">
                    {vix.toFixed(2)}
                  </span>
                  <span
                    className={`text-mono-sm ${
                      vixChangePct <= 0
                        ? 'text-light-profit dark:text-dark-profit'
                        : 'text-light-loss dark:text-dark-loss'
                    }`}
                  >
                    {vixChangePct >= 0 ? '+' : ''}
                    {vixChangePct.toFixed(2)}%
                  </span>
                </dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-gutter-sm">
                <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Active Contracts
                </dt>
                <dd className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {positions.length}
                </dd>
              </div>
            </dl>
          </div>

          <div className="pt-gutter-sm border-t border-light-border dark:border-dark-border flex items-center justify-between">
            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Portfolio Risk at Stop
            </span>
            <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatINR(portfolioRiskAtStop)} ({portfolioRiskPct.toFixed(2)}%)
            </span>
          </div>
        </section>

        {/* Recent AI Decisions Feed */}
        <section
          aria-label="Recent AI Decisions"
          className="lg:col-span-4 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Recent AI Decisions
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('decision-intelligence')}
              className="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline"
            >
              View all
            </button>
          </header>

          {recentDecisions.length === 0 ? (
            <div className="py-8 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No AI decisions recorded yet.
            </div>
          ) : (
            <ul className="divide-y divide-light-border dark:divide-dark-border">
              {recentDecisions.map((dec) => (
                <li key={dec.id} className="py-2.5 flex items-start justify-between gap-gutter-sm">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <div className="flex items-center gap-gutter-xs">
                      <span
                        className={`font-label text-label-sm px-1.5 py-0.5 rounded-sm ${getActionBadgeClass(
                          dec.action
                        )}`}
                      >
                        {dec.action}
                      </span>
                      <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface truncate">
                        {dec.instrument}
                      </span>
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary truncate">
                      {dec.veto_reason || dec.rationale || dec.regime}
                    </p>
                  </div>
                  <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-secondary dark:text-dark-on-surface-secondary shrink-0">
                    {formatShortTime(dec.timestamp)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Recent Simulated Trades Table */}
        <section
          aria-label="Recent Simulated Trades"
          className="lg:col-span-4 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Recent Simulated Trades
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('execution-book')}
              className="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline"
            >
              Execution Book
            </button>
          </header>

          {recentTrades.length === 0 ? (
            <div className="py-8 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No simulated trades recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto -mx-gutter-md px-gutter-md">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-light-border dark:border-dark-border">
                    <th
                      scope="col"
                      className="py-2 pr-2 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
                    >
                      Contract
                    </th>
                    <th
                      scope="col"
                      className="py-2 px-2 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right"
                    >
                      Qty
                    </th>
                    <th
                      scope="col"
                      className="py-2 pl-2 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right"
                    >
                      P&amp;L
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {recentTrades.map((pos) => {
                    const isOpen = pos.status.toUpperCase() === 'OPEN';
                    const pnl = isOpen ? pos.unrealized_pnl : pos.realized_pnl;
                    return (
                      <tr key={pos.id}>
                        <td className="py-2.5 pr-2">
                          <div className="flex flex-col">
                            <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                              {pos.instrument}
                            </span>
                            <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                              {pos.status} · {formatShortDate(pos.opened_at)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right align-top">
                          <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                            {pos.quantity}
                          </span>
                        </td>
                        <td className="py-2.5 pl-2 text-right align-top">
                          <span
                            className={`font-mono text-mono-sm tabular-nums ${
                              pnl >= 0
                                ? 'text-light-profit dark:text-dark-profit'
                                : 'text-light-loss dark:text-dark-loss'
                            }`}
                          >
                            {pnl >= 0 ? '+' : ''}
                            {formatINR(pnl)}
                          </span>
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
    </div>
  );
}
