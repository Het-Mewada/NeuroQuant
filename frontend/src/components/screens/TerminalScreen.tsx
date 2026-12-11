import { useCallback, useEffect, useMemo, useState } from 'react';
import { OctagonAlert, Pause, Play } from 'lucide-react';
import { TradingCandlestickChart } from '../charts/TradingCandlestickChart';
import type {
  CandleBar,
  Decision,
  EngineStatus,
  LiveTickEvent,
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
  marketState: string;
  lastTickEvent: LiveTickEvent | null;
  onRefreshEngine: () => Promise<void>;
  onNavigate: (screen: ScreenId) => void;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

const BACKEND_HTTP = window.location.origin;

const INTERVAL_MS: Record<'1m' | '5m' | '15m' | '1h', number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
};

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

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TerminalScreen({
  engineStatus,
  positions,
  orders,
  decisions,
  vix,
  niftySpot,
  bankNiftySpot,
  marketState,
  lastTickEvent,
  onRefreshEngine,
  onNavigate,
  onNotify,
}: TerminalScreenProps) {
  const [selectedInstrument, setSelectedInstrument] = useState<'NIFTY' | 'BANKNIFTY'>('NIFTY');
  const [interval, setInterval] = useState<'1m' | '5m' | '15m' | '1h'>('5m');
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [prevClose, setPrevClose] = useState<number | null>(null);
  const [patternScan, setPatternScan] = useState<PatternScanResponse | null>(null);
  const [loadingCandles, setLoadingCandles] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [countdownText, setCountdownText] = useState<string>('00:00');

  const fetchCandlesAndPatterns = useCallback(async () => {
    setLoadingCandles(true);
    try {
      const [cRes, pRes] = await Promise.all([
        fetch(
          `${BACKEND_HTTP}/api/v1/candles?instrument=${selectedInstrument}&interval=${interval}&session=today&limit=500`
        ),
        fetch(
          `${BACKEND_HTTP}/api/v1/patterns?instrument=${selectedInstrument}&interval=${interval}&limit=50`
        ),
      ]);
      if (cRes.ok) {
        const data = await cRes.json();
        setCandles(data.candles || []);
        setPrevClose(typeof data.prev_close === 'number' ? data.prev_close : null);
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
    fetchCandlesAndPatterns();
    const t = window.setInterval(fetchCandlesAndPatterns, 30000);
    return () => window.clearInterval(t);
  }, [fetchCandlesAndPatterns]);

  // Live tick integration: update forming candle or create new candle on bucket rollover
  useEffect(() => {
    if (!lastTickEvent || lastTickEvent.instrument !== selectedInstrument) return;
    const isMarketOpen =
      marketState.toUpperCase().includes('OPEN') ||
      marketState.toUpperCase().includes('WIND');
    if (!isMarketOpen) return;

    const bucketMs = INTERVAL_MS[interval];
    const parsedTs = Date.parse(lastTickEvent.timestamp);
    const tickMs = Number.isNaN(parsedTs) ? Date.now() : parsedTs;
    const tickBucketMs = Math.floor(tickMs / bucketMs) * bucketMs;
    const price = lastTickEvent.ltp;
    if (!(price > 0)) return;

    let rolledNewCandle = false;

    setCandles((prev) => {
      if (prev.length === 0) {
        rolledNewCandle = true;
        return [
          {
            timestamp: new Date(tickBucketMs).toISOString(),
            open: price,
            high: price,
            low: price,
            close: price,
            volume: lastTickEvent.volume || 0,
            vwap: price,
            ema20: price,
          },
        ];
      }

      const last = prev[prev.length - 1];
      const lastParsed = Date.parse(last.timestamp);
      const lastBucketMs = Number.isNaN(lastParsed)
        ? tickBucketMs
        : Math.floor(lastParsed / bucketMs) * bucketMs;

      const k = 2 / 21;

      if (tickBucketMs > lastBucketMs) {
        rolledNewCandle = true;
        const nextEma = Number((price * k + last.ema20 * (1 - k)).toFixed(2));
        return [
          ...prev,
          {
            timestamp: new Date(tickBucketMs).toISOString(),
            open: price,
            high: price,
            low: price,
            close: price,
            volume: lastTickEvent.volume || 0,
            vwap: last.vwap,
            ema20: nextEma,
          },
        ];
      }

      if (tickBucketMs === lastBucketMs) {
        const prevEma = prev.length > 1 ? prev[prev.length - 2].ema20 : last.ema20;
        const updatedLast: CandleBar = {
          ...last,
          high: Math.max(last.high, price),
          low: Math.min(last.low, price),
          close: price,
          volume: last.volume + (lastTickEvent.volume || 0),
          ema20: Number((price * k + prevEma * (1 - k)).toFixed(2)),
        };
        return [...prev.slice(0, -1), updatedLast];
      }

      return prev;
    });

    if (rolledNewCandle) {
      fetch(
        `${BACKEND_HTTP}/api/v1/patterns?instrument=${selectedInstrument}&interval=${interval}&limit=50`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((p) => {
          if (p) setPatternScan(p);
        })
        .catch(() => {});
    }
  }, [lastTickEvent, selectedInstrument, interval, marketState]);

  // 1-second candle countdown timer & automatic bucket rollover while market is open
  useEffect(() => {
    const bucketMs = INTERVAL_MS[interval];
    const isMarketOpen =
      marketState.toUpperCase().includes('OPEN') ||
      marketState.toUpperCase().includes('WIND');

    const updateTimer = () => {
      const now = Date.now();
      const rem = bucketMs - (now % bucketMs);
      setCountdownText(formatCountdown(rem));

      if (isMarketOpen) {
        const currentBucketMs = Math.floor(now / bucketMs) * bucketMs;
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1];
          const lastMs = Date.parse(last.timestamp);
          if (Number.isNaN(lastMs)) return prev;
          const lastBucketMs = Math.floor(lastMs / bucketMs) * bucketMs;
          if (currentBucketMs > lastBucketMs) {
            return [
              ...prev,
              {
                timestamp: new Date(currentBucketMs).toISOString(),
                open: last.close,
                high: last.close,
                low: last.close,
                close: last.close,
                volume: 0,
                vwap: last.vwap,
                ema20: last.ema20,
              },
            ];
          }
          return prev;
        });
      }
    };

    updateTimer();
    const timer = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(timer);
  }, [interval, marketState]);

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
          <TradingCandlestickChart
            selectedInstrument={selectedInstrument}
            onChangeInstrument={setSelectedInstrument}
            interval={interval}
            onChangeInterval={setInterval}
            candles={candles}
            loadingCandles={loadingCandles}
            prevClose={prevClose}
            spot={spot}
            vix={vix}
            marketState={marketState}
            regime={latestDecision?.regime || 'Detecting'}
            countdownText={countdownText}
            activePosition={activePosition}
            patternScan={patternScan}
          />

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
