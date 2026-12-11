import { useCallback, useEffect, useMemo, useState } from 'react';
import { OctagonAlert, Pause, Play } from 'lucide-react';
import type {
  CandleBar,
  Decision,
  EngineStatus,
  OrderRecord,
  PatternScanResponse,
  Position,
  ScreenId,
} from '../../types';
import { formatINR } from '../../utils/format';

interface TerminalScreenProps {
  engineStatus: EngineStatus | null;
  positions: Position[];
  orders: OrderRecord[];
  decisions: Decision[];
  vix: number;
  niftySpot: number;
  bankNiftySpot: number;
  onRefreshEngine: () => Promise<void>;
  onNavigate: (screen: ScreenId) => void;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

const BACKEND_HTTP = window.location.origin;

function formatISTTime(ts?: string | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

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

export function TerminalScreen({
  engineStatus,
  positions,
  orders,
  decisions,
  vix,
  niftySpot,
  bankNiftySpot,
  onRefreshEngine,
  onNavigate,
  onNotify,
}: TerminalScreenProps) {
  const [selectedInstrument, setSelectedInstrument] = useState<'NIFTY' | 'BANKNIFTY'>('NIFTY');
  const [interval, setInterval] = useState<'1m' | '5m' | '15m' | '1h'>('5m');
  const [showVwap, setShowVwap] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showRegime, setShowRegime] = useState(true);
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [patternScan, setPatternScan] = useState<PatternScanResponse | null>(null);
  const [loadingCandles, setLoadingCandles] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const fetchCandles = useCallback(async () => {
    setLoadingCandles(true);
    try {
      const [cRes, pRes] = await Promise.all([
        fetch(
          `${BACKEND_HTTP}/api/v1/candles?instrument=${selectedInstrument}&interval=${interval}&limit=32`
        ),
        fetch(
          `${BACKEND_HTTP}/api/v1/patterns?instrument=${selectedInstrument}&interval=${interval}&limit=40`
        ),
      ]);
      if (cRes.ok) {
        const data = await cRes.json();
        setCandles(data.candles || []);
      }
      if (pRes.ok) {
        setPatternScan(await pRes.json());
      }
    } catch {
      // keep existing candles
    } finally {
      setLoadingCandles(false);
    }
  }, [selectedInstrument, interval]);

  useEffect(() => {
    fetchCandles();
    const t = window.setInterval(fetchCandles, 15000);
    return () => window.clearInterval(t);
  }, [fetchCandles]);

  const handleEngineAction = async (endpoint: 'pause' | 'resume' | 'emergency-stop') => {
    setActionBusy(true);
    try {
      const res = await fetch(`${BACKEND_HTTP}/api/v1/engine/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: endpoint === 'emergency-stop' ? JSON.stringify({ flatten: true }) : undefined,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onNotify('error', err.detail || `Engine ${endpoint} failed`);
      } else {
        onNotify(
          endpoint === 'emergency-stop' ? 'error' : 'info',
          endpoint === 'resume'
            ? 'Autonomous engine resumed.'
            : endpoint === 'pause'
              ? 'New autonomous entries paused.'
              : 'Emergency stop activated and open positions flattened.'
        );
        await onRefreshEngine();
      }
    } catch {
      onNotify('error', 'Failed to reach engine control endpoint.');
    } finally {
      setActionBusy(false);
    }
  };

  const activePosition = useMemo(
    () => positions.find((p) => p.underlying.toUpperCase() === selectedInstrument) ?? null,
    [positions, selectedInstrument]
  );

  const latestDecision = useMemo(() => {
    return (
      decisions.find((d) => d.instrument.toUpperCase().includes(selectedInstrument)) ??
      decisions[0] ??
      null
    );
  }, [decisions, selectedInstrument]);

  const spot = selectedInstrument === 'NIFTY' ? niftySpot : bankNiftySpot;
  const activeCandle =
    hoverIdx !== null && candles[hoverIdx]
      ? candles[hoverIdx]
      : candles[candles.length - 1] ?? null;

  const firstOpen = candles[0]?.open ?? spot;
  const lastClose = candles[candles.length - 1]?.close ?? spot;
  const sessionDelta = lastClose - firstOpen;
  const sessionDeltaPct = firstOpen > 0 ? (sessionDelta / firstOpen) * 100 : 0;

  // Compute SVG geometry from real candles
  const chart = useMemo(() => {
    if (candles.length === 0) return null;
    const width = 695;
    const topY = 28;
    const bottomY = 248;
    const height = bottomY - topY;

    const prices = candles.flatMap((c) => [
      c.high,
      c.low,
      showVwap ? c.vwap : c.close,
      showEma ? c.ema20 : c.close,
    ]);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const pad = Math.max(1, (maxP - minP) * 0.12);
    const yMin = minP - pad;
    const yMax = maxP + pad;
    const ySpan = yMax - yMin || 1;

    const maxVol = Math.max(1, ...candles.map((c) => c.volume));
    const slotW = width / candles.length;
    const bodyW = Math.max(4, Math.min(14, Math.floor(slotW * 0.58)));

    const toY = (price: number) => Math.round(bottomY - ((price - yMin) / ySpan) * height);

    const bars = candles.map((c, idx) => {
      const cx = Math.round(idx * slotW + slotW / 2);
      const yHigh = toY(c.high);
      const yLow = toY(c.low);
      const yOpen = toY(c.open);
      const yClose = toY(c.close);
      const bullish = c.close >= c.open;
      const rectY = Math.min(yOpen, yClose);
      const rectH = Math.max(2, Math.abs(yClose - yOpen));
      const volH = Math.max(2, Math.round((c.volume / maxVol) * 44));
      return {
        cx,
        bodyW,
        yHigh,
        yLow,
        rectY,
        rectH,
        bullish,
        volH,
        volY: 312 - volH,
        vwapY: toY(c.vwap),
        emaY: toY(c.ema20),
      };
    });

    const vwapPath = bars.map((b, i) => `${i === 0 ? 'M' : 'L'} ${b.cx} ${b.vwapY}`).join(' ');
    const emaPath = bars.map((b, i) => `${i === 0 ? 'M' : 'L'} ${b.cx} ${b.emaY}`).join(' ');
    const ticks = [0, 1, 2, 3].map((i) => {
      const val = yMax - (i / 3) * ySpan;
      const y = Math.round(topY + (i / 3) * height);
      return { y, label: val.toFixed(2) };
    });

    return { bars, vwapPath, emaPath, ticks };
  }, [candles, showVwap, showEma]);

  const isStopped = Boolean(engineStatus?.emergency_stopped || engineStatus?.circuit_breaker_tripped);
  const isPaused = Boolean(engineStatus?.entries_paused);
  const statusLabel = isStopped
    ? 'ENGINE HALTED · EMERGENCY STOP'
    : isPaused
      ? 'ENTRIES PAUSED · MONITORING'
      : 'ENGINE ACTIVE · MONITORING';

  const calProb =
    latestDecision?.calibrated_probability ?? latestDecision?.calibrated_prob ?? 0;
  const probPct = Math.max(0, Math.min(100, Math.round(calProb * 100)));
  const threshold = engineStatus?.confidence_floor ?? 0.65;
  const edge = calProb - threshold;
  const biasLabel = !latestDecision
    ? 'AWAITING'
    : latestDecision.action.includes('LONG')
      ? 'BULLISH BIAS'
      : latestDecision.action.includes('SHORT')
        ? 'BEARISH BIAS'
        : 'NEUTRAL / FILTER';

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Autonomous Engine Control Strip */}
      <section
        aria-label="Autonomous Engine Controls"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg px-gutter-md py-gutter-sm flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md"
      >
        <div className="flex flex-wrap items-center gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <span
              role="status"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm shrink-0 ${
                isStopped
                  ? 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                  : isPaused
                    ? 'bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle'
                    : 'bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isStopped
                    ? 'bg-light-loss dark:bg-dark-loss'
                    : isPaused
                      ? 'bg-light-warning dark:bg-dark-warning'
                      : 'bg-light-primary dark:bg-dark-primary'
                }`}
              />
              <span className="font-label text-label-sm">{statusLabel}</span>
            </span>
            <span className="font-label text-label-sm px-2 py-1 rounded-sm bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle shrink-0">
              SIMULATED PAPER
            </span>
          </div>
          <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            {isStopped
              ? 'Autonomous execution halted'
              : isPaused
                ? 'New entries paused · open positions managed'
                : 'Autonomous entries enabled'}{' '}
            · {positions.length} open position{positions.length === 1 ? '' : 's'} ·{' '}
            {engineStatus?.ticks_processed ?? 0} ticks processed
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            disabled={actionBusy || (!isPaused && !isStopped)}
            onClick={() => handleEngineAction('resume')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border font-label text-label-lg transition-colors duration-state-change ${
              !isPaused && !isStopped
                ? 'bg-light-surface-secondary dark:bg-dark-surface-secondary border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary cursor-not-allowed opacity-60'
                : 'bg-light-primary dark:bg-dark-primary border-light-primary dark:border-dark-primary text-light-on-primary dark:text-dark-on-primary hover:opacity-90'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            <span>Resume Engine</span>
          </button>

          <button
            type="button"
            disabled={actionBusy || isPaused}
            onClick={() => handleEngineAction('pause')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface dark:text-dark-on-surface font-label text-label-lg hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors duration-state-change disabled:opacity-60"
          >
            <Pause className="w-3.5 h-3.5 text-light-warning dark:text-dark-warning" />
            <span>Pause New Entries</span>
          </button>

          <button
            type="button"
            disabled={actionBusy}
            onClick={() => handleEngineAction('emergency-stop')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-light-loss-subtle dark:bg-dark-loss-subtle border border-light-loss dark:border-dark-loss text-light-on-loss-subtle dark:text-dark-on-loss-subtle font-label text-label-lg hover:opacity-90 transition-colors duration-state-change disabled:opacity-60"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>Emergency Stop</span>
          </button>
        </div>
      </section>

      {/* Primary Cockpit: 8-Col Chart + Execution Activity | 4-Col AI Intelligence Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-start">
        <div className="lg:col-span-8 flex flex-col gap-gutter-md">
          {/* Candlestick & Trade Level Chart Card */}
          <section
            aria-label="Market Candlestick Workspace"
            className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col gap-gutter-md"
          >
            {/* Instrument & Timeframe Toolbar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-light-border dark:border-dark-border">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <select
                  aria-label="Select instrument"
                  value={selectedInstrument}
                  onChange={(e) => setSelectedInstrument(e.target.value as 'NIFTY' | 'BANKNIFTY')}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface py-1.5 pl-3 pr-8 focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
                >
                  <option value="NIFTY">NIFTY 50 INDEX</option>
                  <option value="BANKNIFTY">BANK NIFTY INDEX</option>
                </select>
                <div className="flex items-baseline gap-gutter-sm">
                  <span className="font-mono text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {lastClose.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <span
                    className={`font-mono text-mono-sm tabular-nums ${
                      sessionDelta >= 0
                        ? 'text-light-profit dark:text-dark-profit'
                        : 'text-light-loss dark:text-dark-loss'
                    }`}
                  >
                    {sessionDelta >= 0 ? '+' : ''}
                    {sessionDelta.toFixed(2)} ({sessionDeltaPct >= 0 ? '+' : ''}
                    {sessionDeltaPct.toFixed(2)}%)
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={showVwap}
                    onClick={() => setShowVwap((v) => !v)}
                    className={`px-2 py-1 rounded-sm border font-mono text-mono-sm ${
                      showVwap
                        ? 'border-light-primary dark:border-dark-primary bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle'
                        : 'border-light-border dark:border-dark-border bg-light-surface-secondary dark:bg-dark-surface-secondary text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                    }`}
                  >
                    VWAP
                  </button>
                  <button
                    type="button"
                    aria-pressed={showEma}
                    onClick={() => setShowEma((v) => !v)}
                    className={`px-2 py-1 rounded-sm border font-mono text-mono-sm ${
                      showEma
                        ? 'border-light-warning dark:border-dark-warning bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle'
                        : 'border-light-border dark:border-dark-border bg-light-surface-secondary dark:bg-dark-surface-secondary text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                    }`}
                  >
                    EMA 20
                  </button>
                  <button
                    type="button"
                    aria-pressed={showRegime}
                    onClick={() => setShowRegime((v) => !v)}
                    className={`px-2 py-1 rounded-sm border font-mono text-mono-sm ${
                      showRegime
                        ? 'border-light-primary dark:border-dark-primary bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle'
                        : 'border-light-border dark:border-dark-border bg-light-surface-secondary dark:bg-dark-surface-secondary text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                    }`}
                  >
                    Regime
                  </button>
                </div>

                <div
                  role="tablist"
                  aria-label="Candle timeframe"
                  className="inline-flex items-center p-0.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border"
                >
                  {(['1m', '5m', '15m', '1h'] as const).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      role="tab"
                      aria-selected={interval === tf}
                      onClick={() => setInterval(tf)}
                      className={`px-2 py-1 rounded-sm font-mono text-mono-sm ${
                        interval === tf
                          ? 'bg-light-surface dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                          : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* OHLCV + Active Trade Ribbon */}
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex flex-wrap items-center gap-gutter-md font-mono text-mono-sm tabular-nums text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                <span>
                  O{' '}
                  <strong className="text-light-on-surface dark:text-dark-on-surface font-normal">
                    {activeCandle ? activeCandle.open.toFixed(2) : '—'}
                  </strong>
                </span>
                <span>
                  H{' '}
                  <strong className="text-light-on-surface dark:text-dark-on-surface font-normal">
                    {activeCandle ? activeCandle.high.toFixed(2) : '—'}
                  </strong>
                </span>
                <span>
                  L{' '}
                  <strong className="text-light-on-surface dark:text-dark-on-surface font-normal">
                    {activeCandle ? activeCandle.low.toFixed(2) : '—'}
                  </strong>
                </span>
                <span>
                  C{' '}
                  <strong className="text-light-on-surface dark:text-dark-on-surface font-normal">
                    {activeCandle ? activeCandle.close.toFixed(2) : '—'}
                  </strong>
                </span>
                <span>
                  Vol{' '}
                  <strong className="text-light-on-surface dark:text-dark-on-surface font-normal">
                    {activeCandle ? activeCandle.volume.toLocaleString('en-IN') : '—'}
                  </strong>
                </span>
              </div>

              {activePosition ? (
                <div className="inline-flex items-center gap-gutter-sm px-2.5 py-1 rounded-sm bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle">
                  <span className="font-label text-label-sm">
                    {activePosition.instrument} · {activePosition.quantity} QTY
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums">
                    {activePosition.unrealized_pnl >= 0 ? '+' : ''}
                    {formatINR(activePosition.unrealized_pnl)}
                  </span>
                </div>
              ) : (
                <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  No open {selectedInstrument} position
                </span>
              )}
            </div>

            {/* Real Candlestick + Volume SVG Chart */}
            <div
              className="relative w-full h-[360px] select-none bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border rounded p-3 flex flex-col justify-between"
              onMouseMove={(e) => {
                if (candles.length === 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                setHoverIdx(Math.round(relX * (candles.length - 1)));
              }}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {showRegime && (
                <div className="absolute top-3 left-3 z-10 px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
                  <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                    Regime: {latestDecision?.regime || 'Detecting'} · VIX {vix.toFixed(2)}
                  </span>
                </div>
              )}

              {!chart ? (
                <div className="flex-1 flex items-center justify-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  {loadingCandles
                    ? 'Loading real market candles...'
                    : 'No intraday candle bars returned for this session yet.'}
                </div>
              ) : (
                <svg viewBox="0 0 760 320" preserveAspectRatio="none" className="w-full flex-1 overflow-hidden">
                  {chart.ticks.map((t, i) => (
                    <g key={i}>
                      <line
                        x1="0"
                        y1={t.y}
                        x2="695"
                        y2={t.y}
                        className="stroke-light-border dark:stroke-dark-border"
                        strokeWidth="1"
                      />
                      <text
                        x="703"
                        y={t.y + 3}
                        className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]"
                      >
                        {t.label}
                      </text>
                    </g>
                  ))}

                  {showVwap && (
                    <path
                      d={chart.vwapPath}
                      fill="none"
                      className="stroke-light-primary dark:stroke-dark-primary opacity-80"
                      strokeWidth="1.5"
                    />
                  )}
                  {showEma && (
                    <path
                      d={chart.emaPath}
                      fill="none"
                      className="stroke-light-warning dark:stroke-dark-warning opacity-80"
                      strokeWidth="1.25"
                      strokeDasharray="3 3"
                    />
                  )}

                  <g strokeWidth="1.25">
                    {chart.bars.map((b, i) => (
                      <g key={i}>
                        <line
                          x1={b.cx}
                          y1={b.yHigh}
                          x2={b.cx}
                          y2={b.yLow}
                          className={
                            b.bullish
                              ? 'stroke-light-profit dark:stroke-dark-profit'
                              : 'stroke-light-loss dark:stroke-dark-loss'
                          }
                        />
                        <rect
                          x={b.cx - b.bodyW / 2}
                          y={b.rectY}
                          width={b.bodyW}
                          height={b.rectH}
                          className={
                            b.bullish
                              ? 'fill-light-profit dark:fill-dark-profit'
                              : 'fill-light-loss dark:fill-dark-loss'
                          }
                        />
                      </g>
                    ))}
                  </g>

                  <g className="opacity-45">
                    {chart.bars.map((b, i) => (
                      <rect
                        key={i}
                        x={b.cx - b.bodyW / 2}
                        y={b.volY}
                        width={b.bodyW}
                        height={b.volH}
                        className={
                          b.bullish
                            ? 'fill-light-profit dark:fill-dark-profit'
                            : 'fill-light-loss dark:fill-dark-loss'
                        }
                      />
                    ))}
                  </g>
                </svg>
              )}

              <div className="flex items-center justify-between pr-14 pt-1 font-mono text-[10px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary tabular-nums">
                <span>{candles[0] ? formatShortTime(candles[0].timestamp) : '—'}</span>
                <span>
                  {candles.length > 2
                    ? formatShortTime(candles[Math.floor(candles.length / 2)].timestamp)
                    : ''}
                </span>
                <span>
                  {candles.length > 0
                    ? formatShortTime(candles[candles.length - 1].timestamp)
                    : '—'}
                </span>
              </div>
            </div>
          </section>

          {/* Compact Execution Activity Panel */}
          <section
            aria-label="Execution Activity"
            className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col gap-gutter-sm"
          >
            <header className="flex items-center justify-between">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Execution Activity
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('execution-book')}
                className="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline"
              >
                Full Execution Book →
              </button>
            </header>
            {orders.length === 0 ? (
              <div className="py-6 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                No simulated orders submitted yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-light-border dark:border-dark-border">
                      <th
                        scope="col"
                        className="py-2 pr-3 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
                      >
                        Time
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-3 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
                      >
                        Contract
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-3 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
                      >
                        Event
                      </th>
                      <th
                        scope="col"
                        className="py-2 pl-3 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary text-right"
                      >
                        Fill Price
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-border dark:divide-dark-border font-mono text-mono-sm tabular-nums">
                    {orders.slice(0, 5).map((ord) => (
                      <tr key={ord.id}>
                        <td className="py-2 pr-3 text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                          {formatISTTime(ord.executed_at || ord.submitted_at)}
                        </td>
                        <td className="py-2 px-3 text-light-on-surface dark:text-dark-on-surface">
                          {ord.instrument}
                        </td>
                        <td className="py-2 px-3 font-body text-body-sm text-light-profit dark:text-dark-profit">
                          {ord.side} · {ord.status} ({ord.quantity} Qty)
                        </td>
                        <td className="py-2 pl-3 text-right text-light-on-surface dark:text-dark-on-surface">
                          {formatINR(ord.price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right 4 Columns: Adjacent AI Intelligence Panel */}
        <aside
          aria-label="AI Quantitative Intelligence"
          className="lg:col-span-4 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="flex items-center justify-between pb-gutter-sm border-b border-light-border dark:border-dark-border">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              AI Intelligence
            </h2>
            <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle">
              {biasLabel}
            </span>
          </header>

          {/* Calibrated Probability Bar */}
          <div className="pb-gutter-sm border-b border-light-border dark:border-dark-border flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Calibrated Probability
              </span>
              <span className="font-mono text-headline-md tabular-nums text-light-primary dark:text-dark-primary">
                {calProb.toFixed(2)}
              </span>
            </div>
            <div className="relative h-2 w-full rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary overflow-hidden">
              <div
                style={{ width: `${probPct}%` }}
                className="h-full bg-light-primary dark:bg-dark-primary"
              />
            </div>
            <div className="flex items-center justify-between font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              <span>Threshold: {threshold.toFixed(2)}</span>
              <span>
                {edge >= 0 ? '+' : ''}
                {edge.toFixed(2)} Edge
              </span>
            </div>
          </div>

          {/* Quantitative Metrics List */}
          <dl className="divide-y divide-light-border dark:divide-dark-border">
            <div className="py-2.5 flex items-center justify-between gap-gutter-sm">
              <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Raw Confidence
              </dt>
              <dd className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface text-right">
                {(latestDecision?.raw_confidence ?? 0).toFixed(2)}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-gutter-sm">
              <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Expected Value (R)
              </dt>
              <dd className="font-mono text-mono-sm tabular-nums text-light-profit dark:text-dark-profit text-right">
                {(
                  latestDecision?.expected_value_r ??
                  latestDecision?.expected_r ??
                  0
                ).toFixed(2)}{' '}
                R
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-gutter-sm">
              <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Volatility Regime
              </dt>
              <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface text-right">
                {latestDecision?.regime || 'Awaiting'} (VIX {vix.toFixed(2)})
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-gutter-sm">
              <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Active Positions
              </dt>
              <dd className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface text-right">
                {positions.length} Open
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-gutter-sm">
              <dt className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Risk Gate Evaluation
              </dt>
              <dd
                className={`font-mono text-mono-sm text-right ${
                  latestDecision?.veto_reason
                    ? 'text-light-warning dark:text-dark-warning'
                    : 'text-light-profit dark:text-dark-profit'
                }`}
              >
                {latestDecision?.veto_reason ? 'FILTERED / VETO' : 'PASS'}
              </dd>
            </div>
          </dl>

          {/* Decision Rationale */}
          <div className="pt-gutter-sm border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
            <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Decision Rationale
            </span>
            <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface text-pretty">
              {latestDecision?.veto_reason ||
                latestDecision?.rationale ||
                'Waiting for next 1-minute candle close to evaluate quantitative signals.'}
            </p>
          </div>

          {/* Live Detected Candlestick & Price-Action Patterns */}
          <div className="pt-gutter-sm border-t border-light-border dark:border-dark-border flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Active Patterns ({patternScan?.signals.length ?? 0})
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                {patternScan?.net_bias ?? 'NEUTRAL'}
              </span>
            </div>
            {!patternScan || patternScan.signals.length === 0 ? (
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                No candlestick or price-action patterns triggered on current {interval} bar.
              </span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {patternScan.signals.slice(0, 6).map((sig, i) => (
                  <span
                    key={`${sig.name}-${i}`}
                    title={sig.description}
                    className={`font-mono text-[11px] px-2 py-0.5 rounded-sm ${
                      sig.bias === 'BULLISH'
                        ? 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                        : 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                    }`}
                  >
                    {sig.name} (+{sig.confidence_boost.toFixed(2)})
                  </span>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
