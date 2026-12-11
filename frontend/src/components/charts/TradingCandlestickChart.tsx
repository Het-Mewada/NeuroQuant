import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { CandleBar, PatternScanResponse, Position } from '../../types';
import { formatINR } from '../../utils/format';

interface TradingCandlestickChartProps {
  selectedInstrument: 'NIFTY' | 'BANKNIFTY';
  onChangeInstrument: (inst: 'NIFTY' | 'BANKNIFTY') => void;
  interval: '1m' | '5m' | '15m' | '1h';
  onChangeInterval: (tf: '1m' | '5m' | '15m' | '1h') => void;
  candles: CandleBar[];
  loadingCandles: boolean;
  prevClose: number | null;
  spot: number;
  vix: number;
  marketState: string;
  regime: string;
  countdownText: string;
  activePosition: Position | null;
  patternScan: PatternScanResponse | null;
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

export function TradingCandlestickChart({
  selectedInstrument,
  onChangeInstrument,
  interval,
  onChangeInterval,
  candles,
  loadingCandles,
  prevClose,
  spot,
  vix,
  marketState,
  regime,
  countdownText,
  activePosition,
  patternScan,
}: TradingCandlestickChartProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showVwap, setShowVwap] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showRegime, setShowRegime] = useState(true);

  // Viewport slice [startIdx, endIdx) for zoom & pan (null = full session)
  const [viewRange, setViewRange] = useState<[number, number] | null>(null);
  const [hoverPos, setHoverPos] = useState<{ idx: number; svgY: number } | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; origStart: number; origEnd: number }>({
    active: false,
    startX: 0,
    origStart: 0,
    origEnd: 0,
  });

  // Reset zoom whenever instrument or timeframe changes
  useEffect(() => {
    setViewRange(null);
    setHoverPos(null);
  }, [selectedInstrument, interval]);

  // ESC key exits fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const totalBars = candles.length;
  const [visStart, visEnd] = useMemo<[number, number]>(() => {
    if (totalBars === 0) return [0, 0];
    if (!viewRange) return [0, totalBars];
    const s = Math.max(0, Math.min(totalBars - 1, viewRange[0]));
    const e = Math.max(s + Math.min(10, totalBars), Math.min(totalBars, viewRange[1]));
    return [s, e];
  }, [totalBars, viewRange]);

  const visibleCandles = useMemo(
    () => candles.slice(visStart, visEnd),
    [candles, visStart, visEnd]
  );

  const hasVolume = useMemo(
    () => visibleCandles.some((c) => c.volume > 0),
    [visibleCandles]
  );

  const firstOpen = candles[0]?.open ?? spot;
  const lastBar = candles[candles.length - 1] ?? null;
  const lastClose = lastBar?.close ?? spot;
  const refClose = prevClose && prevClose > 0 ? prevClose : firstOpen;
  const sessionDelta = lastClose - refClose;
  const sessionDeltaPct = refClose > 0 ? (sessionDelta / refClose) * 100 : 0;

  const activeCandle =
    hoverPos && visibleCandles[hoverPos.idx]
      ? visibleCandles[hoverPos.idx]
      : lastBar;

  const barChange = activeCandle ? activeCandle.close - activeCandle.open : 0;
  const barChangePct =
    activeCandle && activeCandle.open > 0 ? (barChange / activeCandle.open) * 100 : 0;

  // Dynamic SVG geometry for either normal or fullscreen dimensions
  const svgW = isFullscreen ? 1200 : 760;
  const svgH = isFullscreen ? 520 : 340;
  const plotRight = svgW - 68;
  const topY = 24;
  const bottomY = hasVolume ? svgH - 68 : svgH - 20;

  const chart = useMemo(() => {
    if (visibleCandles.length === 0) return null;
    const height = bottomY - topY;

    const prices = visibleCandles.flatMap((c) => [
      c.high,
      c.low,
      showVwap ? c.vwap : c.close,
      showEma ? c.ema20 : c.close,
    ]);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const pad = Math.max(1, (maxP - minP) * 0.1);
    const yMin = minP - pad;
    const yMax = maxP + pad;
    const ySpan = yMax - yMin || 1;

    const maxVol = Math.max(1, ...visibleCandles.map((c) => c.volume));
    const slotW = plotRight / visibleCandles.length;
    const bodyW = Math.max(2, Math.min(14, slotW * 0.62));

    const toY = (price: number) => bottomY - ((price - yMin) / ySpan) * height;
    const toPrice = (y: number) => yMax - ((y - topY) / height) * ySpan;

    const bars = visibleCandles.map((c, idx) => {
      const cx = idx * slotW + slotW / 2;
      const yHigh = toY(c.high);
      const yLow = toY(c.low);
      const yOpen = toY(c.open);
      const yClose = toY(c.close);
      const bullish = c.close >= c.open;
      const rectY = Math.min(yOpen, yClose);
      const rectH = Math.max(1.5, Math.abs(yClose - yOpen));
      const volH = hasVolume ? Math.max(2, (c.volume / maxVol) * 40) : 0;
      return {
        cx,
        bodyW,
        yHigh,
        yLow,
        rectY,
        rectH,
        bullish,
        volH,
        volY: svgH - 8 - volH,
        vwapY: toY(c.vwap),
        emaY: toY(c.ema20),
      };
    });

    const vwapPath = bars
      .map((b, i) => `${i === 0 ? 'M' : 'L'} ${b.cx.toFixed(1)} ${b.vwapY.toFixed(1)}`)
      .join(' ');
    const emaPath = bars
      .map((b, i) => `${i === 0 ? 'M' : 'L'} ${b.cx.toFixed(1)} ${b.emaY.toFixed(1)}`)
      .join(' ');

    const tickCount = isFullscreen ? 6 : 4;
    const ticks = Array.from({ length: tickCount }, (_, i) => {
      const ratio = i / (tickCount - 1);
      const val = yMax - ratio * ySpan;
      const y = topY + ratio * height;
      return { y, label: val.toFixed(2) };
    });

    const lastY = toY(visibleCandles[visibleCandles.length - 1].close);
    const lastBull =
      visibleCandles[visibleCandles.length - 1].close >=
      visibleCandles[visibleCandles.length - 1].open;

    return { bars, vwapPath, emaPath, ticks, toPrice, lastY, lastBull };
  }, [visibleCandles, showVwap, showEma, hasVolume, bottomY, plotRight, svgH, isFullscreen]);

  // Zoom helper
  const zoomBy = (factor: number, anchorRatio = 0.5) => {
    if (totalBars < 12) return;
    const curLen = visEnd - visStart;
    const newLen = Math.max(12, Math.min(totalBars, Math.round(curLen * factor)));
    const anchorIdx = visStart + Math.round(curLen * anchorRatio);
    let newStart = Math.round(anchorIdx - newLen * anchorRatio);
    newStart = Math.max(0, Math.min(totalBars - newLen, newStart));
    setViewRange([newStart, newStart + newLen]);
  };

  // X-axis time ticks (5 evenly spaced across visible window)
  const xLabels = useMemo(() => {
    if (visibleCandles.length === 0) return [];
    const count = isFullscreen ? 7 : 5;
    if (visibleCandles.length <= count) {
      return visibleCandles.map((c) => formatShortTime(c.timestamp));
    }
    return Array.from({ length: count }, (_, i) => {
      const idx = Math.round((i / (count - 1)) * (visibleCandles.length - 1));
      return formatShortTime(visibleCandles[idx].timestamp);
    });
  }, [visibleCandles, isFullscreen]);

  const isMarketOpen =
    marketState.toUpperCase().includes('OPEN') ||
    marketState.toUpperCase().includes('WIND');

  const hoverBar = hoverPos && chart?.bars[hoverPos.idx] ? chart.bars[hoverPos.idx] : null;
  const hoverPrice = hoverPos && chart ? chart.toPrice(hoverPos.svgY) : null;

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-light-surface dark:bg-dark-surface p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-sm overflow-hidden'
    : 'bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col gap-gutter-md';

  return (
    <section aria-label="Market Candlestick Workspace" className={containerClass}>
      {/* Instrument & Timeframe Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-light-border dark:border-dark-border">
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <select
            aria-label="Select instrument"
            value={selectedInstrument}
            onChange={(e) => onChangeInstrument(e.target.value as 'NIFTY' | 'BANKNIFTY')}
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

          <span className="font-mono text-[11px] px-2 py-0.5 rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            {isMarketOpen ? `Next ${interval} bar: ${countdownText}` : `Session ${marketState}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          {/* Indicators */}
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

          {/* Timeframes */}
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
                onClick={() => onChangeInterval(tf)}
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

          {/* Zoom + Fullscreen Controls */}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => zoomBy(0.65)}
              className="p-1.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => zoomBy(1.5)}
              className="p-1.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            {viewRange && (
              <button
                type="button"
                aria-label="Reset to full today session"
                onClick={() => setViewRange(null)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Fit Today</span>
              </button>
            )}
            <button
              type="button"
              aria-label={isFullscreen ? 'Exit fullscreen chart' : 'Open fullscreen chart'}
              onClick={() => setIsFullscreen((f) => !f)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-light-primary-subtle dark:bg-dark-primary-subtle border border-light-primary dark:border-dark-primary text-light-on-primary-subtle dark:text-dark-on-primary-subtle font-label text-label-sm hover:opacity-90"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Fullscreen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Fullscreen</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* OHLCV + Active Trade Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex flex-wrap items-center gap-gutter-md font-mono text-mono-sm tabular-nums text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
          <span>
            {activeCandle ? formatShortTime(activeCandle.timestamp) : '—'}
          </span>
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
            <strong
              className={`font-normal ${
                barChange >= 0
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }`}
            >
              {activeCandle ? activeCandle.close.toFixed(2) : '—'}
            </strong>
          </span>
          {activeCandle && (
            <span
              className={
                barChange >= 0
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }
            >
              {barChange >= 0 ? '+' : ''}
              {barChange.toFixed(2)} ({barChangePct >= 0 ? '+' : ''}
              {barChangePct.toFixed(2)}%)
            </span>
          )}
          <span className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Bars: {visibleCandles.length}/{totalBars}
          </span>
        </div>

        <div className="flex items-center gap-gutter-sm">
          {isFullscreen && patternScan && patternScan.signals.length > 0 && (
            <div className="hidden md:flex items-center gap-1">
              {patternScan.signals.slice(0, 3).map((sig, i) => (
                <span
                  key={`${sig.name}-${i}`}
                  className={`font-mono text-[11px] px-2 py-0.5 rounded-sm ${
                    sig.bias === 'BULLISH'
                      ? 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                      : 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                  }`}
                >
                  {sig.name}
                </span>
              ))}
            </div>
          )}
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
      </div>

      {/* Interactive Full-Session Candlestick Chart */}
      <div
        className={`relative w-full select-none bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border rounded p-3 flex flex-col justify-between cursor-crosshair ${
          isFullscreen ? 'flex-1 min-h-0' : 'h-[360px]'
        }`}
        onWheel={(e) => {
          if (totalBars < 12) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          zoomBy(e.deltaY < 0 ? 0.8 : 1.25, relX);
        }}
        onMouseDown={(e) => {
          if (totalBars === 0 || !viewRange) return;
          dragRef.current = {
            active: true,
            startX: e.clientX,
            origStart: visStart,
            origEnd: visEnd,
          };
        }}
        onMouseMove={(e) => {
          if (visibleCandles.length === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const plotWidthPx = rect.width * (plotRight / svgW);
          const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, plotWidthPx)));

          if (dragRef.current.active && viewRange) {
            const dxPx = e.clientX - dragRef.current.startX;
            const winLen = dragRef.current.origEnd - dragRef.current.origStart;
            const shiftBars = Math.round((-dxPx / Math.max(1, plotWidthPx)) * winLen);
            let ns = dragRef.current.origStart + shiftBars;
            ns = Math.max(0, Math.min(totalBars - winLen, ns));
            setViewRange([ns, ns + winLen]);
          }

          const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
          const svgY = Math.max(topY, Math.min(bottomY, relY * svgH));
          const idx = Math.min(
            visibleCandles.length - 1,
            Math.max(0, Math.round(relX * (visibleCandles.length - 1)))
          );
          setHoverPos({ idx, svgY });
        }}
        onMouseUp={() => {
          dragRef.current.active = false;
        }}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoverPos(null);
        }}
      >
        {showRegime && (
          <div className="absolute top-3 left-3 z-10 px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border pointer-events-none">
            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              Regime: {regime || 'Detecting'} · VIX {vix.toFixed(2)} · Today Full Session
            </span>
          </div>
        )}

        {!chart ? (
          <div className="flex-1 flex items-center justify-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            {loadingCandles
              ? 'Loading today’s market candles...'
              : 'No intraday candle bars returned for this session yet.'}
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            preserveAspectRatio="none"
            className="w-full flex-1 overflow-visible"
          >
            {/* Horizontal Price Gridlines */}
            {chart.ticks.map((t, i) => (
              <g key={i}>
                <line
                  x1="0"
                  y1={t.y}
                  x2={plotRight}
                  y2={t.y}
                  className="stroke-light-border dark:stroke-dark-border"
                  strokeWidth="1"
                />
                <text
                  x={plotRight + 6}
                  y={t.y + 3}
                  className="fill-light-on-surface-secondary dark:fill-dark-on-surface-secondary font-mono text-[10px]"
                >
                  {t.label}
                </text>
              </g>
            ))}

            {/* VWAP & EMA 20 */}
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

            {/* Candlesticks */}
            <g strokeWidth="1.2">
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

            {/* Volume Bars (only when real volume > 0) */}
            {hasVolume && (
              <g className="opacity-40">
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
            )}

            {/* Live Last Price Dotted Line & Axis Tag */}
            <line
              x1="0"
              y1={chart.lastY}
              x2={plotRight}
              y2={chart.lastY}
              className={
                chart.lastBull
                  ? 'stroke-light-profit dark:stroke-dark-profit'
                  : 'stroke-light-loss dark:stroke-dark-loss'
              }
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <rect
              x={plotRight + 2}
              y={chart.lastY - 9}
              width="64"
              height="18"
              rx="2"
              className={
                chart.lastBull
                  ? 'fill-light-profit dark:fill-dark-profit'
                  : 'fill-light-loss dark:fill-dark-loss'
              }
            />
            <text
              x={plotRight + 6}
              y={chart.lastY + 3.5}
              className="fill-light-on-profit dark:fill-dark-on-profit font-mono text-[10px] font-medium"
            >
              {lastClose.toFixed(2)}
            </text>

            {/* Interactive Trading Crosshair */}
            {hoverBar && hoverPos && hoverPrice !== null && (
              <g className="pointer-events-none">
                <line
                  x1={hoverBar.cx}
                  y1={topY}
                  x2={hoverBar.cx}
                  y2={bottomY}
                  className="stroke-light-on-surface-secondary dark:stroke-dark-on-surface-secondary opacity-70"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <line
                  x1="0"
                  y1={hoverPos.svgY}
                  x2={plotRight}
                  y2={hoverPos.svgY}
                  className="stroke-light-on-surface-secondary dark:stroke-dark-on-surface-secondary opacity-70"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <rect
                  x={plotRight + 2}
                  y={hoverPos.svgY - 9}
                  width="64"
                  height="18"
                  rx="2"
                  className="fill-light-surface-elevated dark:fill-dark-surface-elevated stroke-light-border dark:stroke-dark-border"
                />
                <text
                  x={plotRight + 6}
                  y={hoverPos.svgY + 3.5}
                  className="fill-light-on-surface dark:fill-dark-on-surface font-mono text-[10px]"
                >
                  {hoverPrice.toFixed(2)}
                </text>
              </g>
            )}
          </svg>
        )}

        {/* X-Axis Time Scale */}
        <div className="flex items-center justify-between pr-16 pt-1 font-mono text-[10px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary tabular-nums">
          {xLabels.map((lbl, idx) => (
            <span key={idx}>{lbl}</span>
          ))}
        </div>
      </div>
    </section>
  );
}
