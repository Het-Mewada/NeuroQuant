import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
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

function formatFullDateTime(ts?: string | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }) + ' IST'
  );
}

function formatShortDate(ts?: string | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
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
  const chartArea = useRef<HTMLDivElement>(null);
  const plotSvg = useRef<SVGSVGElement>(null);
  const plotClipId = useId();
  const [priceRange, setPriceRange] = useState<{ min: number; max: number } | null>(null);
  const [showVwap, setShowVwap] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showRegime, setShowRegime] = useState(true);

  // Ctrl-key pan state
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const [panDrag, setPanDrag] = useState<{
    active: boolean;
    startX: number;
    origStart: number;
    origEnd: number;
    startY: number;
    priceViewport: { min: number; max: number; height: number } | null;
  } | null>(null);

  // Viewport slice [startIdx, endIdx) for zoom & pan (null = full session)
  const [viewRange, setViewRange] = useState<[number, number] | null>(null);
  const [hoverPos, setHoverPos] = useState<{
    idx: number;
    svgY: number;
    relX: number;
    relY: number;
  } | null>(null);

  // Click-and-drag price range measurement state
  const [dragMeasure, setDragMeasure] = useState<{
    dragging: boolean;
    startIdx: number;
    endIdx: number;
  } | null>(null);

  useEffect(() => {
    setViewRange(null);
    setPriceRange(null);
    setHoverPos(null);
    setDragMeasure(null);
  }, [selectedInstrument, interval]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.ctrlKey) setCtrlHeld(true);
      if (e.key === 'Escape') {
        if (dragMeasure) {
          setDragMeasure(null);
        } else if (isFullscreen) {
          setIsFullscreen(false);
          setPriceRange(null);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || !e.ctrlKey) setCtrlHeld(false);
    };
    const onBlur = () => {
      setCtrlHeld(false);
      setPanDrag(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [isFullscreen, dragMeasure]);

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

  const spansMultipleDays = useMemo(() => {
    if (visibleCandles.length < 2) return false;
    return (
      formatShortDate(visibleCandles[0].timestamp) !==
      formatShortDate(visibleCandles[visibleCandles.length - 1].timestamp)
    );
  }, [visibleCandles]);

  const firstOpen = candles[0]?.open ?? spot;
  const lastBar = candles[candles.length - 1] ?? null;
  const lastClose = lastBar?.close ?? spot;
  const refClose = prevClose && prevClose > 0 ? prevClose : firstOpen;
  const sessionDelta = lastClose - refClose;
  const sessionDeltaPct = refClose > 0 ? (sessionDelta / refClose) * 100 : 0;

  const hoveredCandle =
    hoverPos && visibleCandles[hoverPos.idx] ? visibleCandles[hoverPos.idx] : null;
  const hoverChange = hoveredCandle ? hoveredCandle.close - hoveredCandle.open : 0;
  const hoverChangePct =
    hoveredCandle && hoveredCandle.open > 0
      ? (hoverChange / hoveredCandle.open) * 100
      : 0;

  // Dynamic SVG geometry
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
      showVwap ? (c.vwap ?? c.close) : c.close,
      showEma ? c.ema20 : c.close,
    ]);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const pad = Math.max(1, (maxP - minP) * 0.1);
    const yMin = (isFullscreen ? priceRange?.min : undefined) ?? minP - pad;
    const yMax = (isFullscreen ? priceRange?.max : undefined) ?? maxP + pad;
    const ySpan = yMax - yMin || 1;

    const maxVol = Math.max(1, ...visibleCandles.map((c) => c.volume));
    const slotW = plotRight / visibleCandles.length;
    const bodyW = Math.max(2, isFullscreen ? slotW * 0.62 : Math.min(14, slotW * 0.62));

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
        yOpen,
        yClose,
        rectY,
        rectH,
        bullish,
        volH,
        volY: svgH - 8 - volH,
        vwapY: c.vwap === null ? null : toY(c.vwap),
        emaY: toY(c.ema20),
      };
    });

    const vwapPath = bars
      .map((b, i) => b.vwapY === null ? '' : ((i === 0 || bars[i - 1].vwapY === null ? 'M' : 'L') +
        ' ' + b.cx.toFixed(1) + ' ' + b.vwapY.toFixed(1)))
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

    return { bars, vwapPath, emaPath, ticks, toY, toPrice, lastY, lastBull, yMin, yMax };
  }, [visibleCandles, showVwap, showEma, hasVolume, bottomY, plotRight, svgH, isFullscreen, priceRange]);

  const zoomBy = useCallback((factor: number, anchorRatio = 0.5) => {
    if (totalBars < 12) return;
    const curLen = visEnd - visStart;
    const newLen = Math.max(12, Math.min(totalBars, Math.round(curLen * factor)));
    if (newLen >= totalBars) {
      setViewRange(null);
      return;
    }
    const anchorIdx = visStart + Math.round(curLen * anchorRatio);
    let newStart = Math.round(anchorIdx - newLen * anchorRatio);
    newStart = Math.max(0, Math.min(totalBars - newLen, newStart));
    setViewRange([newStart, newStart + newLen]);
  }, [totalBars, visStart, visEnd]);

  useEffect(() => {
    const area = chartArea.current;
    if (!isFullscreen || !area || !chart) return;

    const onAxisWheel = (event: WheelEvent) => {
      const axis = (event.target as Element).closest('[data-chart-axis]');
      if (!axis && !event.ctrlKey) return;
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      setHoverPos(null);
      if (event.ctrlKey) {
        const steps = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? delta / 100 : delta;
        const fraction = Math.max(-1, Math.min(1, steps * 0.12));
        setPriceRange((current) => {
          const { min, max } = current ?? { min: chart.yMin, max: chart.yMax };
          const shift = (max - min) * fraction;
          return { min: min - shift, max: max - shift };
        });
        return;
      }
      if (!axis) return;
      const bounds = axis.getBoundingClientRect();
      if (axis.getAttribute('data-chart-axis') === 'time') {
        const anchor = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
        setPriceRange((current) => current ?? { min: chart.yMin, max: chart.yMax });
        zoomBy(delta < 0 ? 0.8 : 1.25, anchor);
        return;
      }
      const anchor = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
      setPriceRange((current) => {
        const { min, max } = current ?? { min: chart.yMin, max: chart.yMax };
        const span = max - min;
        const nextSpan = Math.max(0.25, Math.min(1_000_000, span * (delta < 0 ? 0.85 : 1 / 0.85)));
        const price = max - span * anchor;
        return { min: price - nextSpan * (1 - anchor), max: price + nextSpan * anchor };
      });
    };
    area.addEventListener('wheel', onAxisWheel, { passive: false });
    return () => area.removeEventListener('wheel', onAxisWheel);
  }, [isFullscreen, chart, zoomBy]);

  const panBy = (direction: -1 | 1) => {
    if (!viewRange) return;
    const winLen = visEnd - visStart;
    const step = Math.max(2, Math.round(winLen * 0.25)) * direction;
    const ns = Math.max(0, Math.min(totalBars - winLen, visStart + step));
    setViewRange([ns, ns + winLen]);
  };

  const xLabels = useMemo(() => {
    if (visibleCandles.length === 0) return [];
    const count = isFullscreen ? 7 : 5;
    const formatTick = (ts: string) =>
      spansMultipleDays ? `${formatShortDate(ts)} ${formatShortTime(ts)}` : formatShortTime(ts);
    if (visibleCandles.length <= count) {
      return visibleCandles.map((c) => formatTick(c.timestamp));
    }
    return Array.from({ length: count }, (_, i) => {
      const idx = Math.round((i / (count - 1)) * (visibleCandles.length - 1));
      return formatTick(visibleCandles[idx].timestamp);
    });
  }, [visibleCandles, isFullscreen, spansMultipleDays]);

  const isMarketOpen =
    marketState.toUpperCase().includes('OPEN') ||
    marketState.toUpperCase().includes('WIND');

  const hoverBar = hoverPos && chart?.bars[hoverPos.idx] ? chart.bars[hoverPos.idx] : null;
  const hoverPrice = hoverPos && chart ? chart.toPrice(hoverPos.svgY) : null;
  const canJumpToLatest = Boolean(lastBar && chart && (visEnd < totalBars ||
    lastBar.low > chart.yMax || lastBar.high < chart.yMin));

  const jumpToLatest = () => {
    if (!lastBar || !chart) return;
    const start = Math.max(0, totalBars - (visEnd - visStart));
    setViewRange(start === 0 ? null : [start, totalBars]);
    if (isFullscreen && priceRange &&
        (lastBar.low < priceRange.min || lastBar.high > priceRange.max)) {
      const center = (lastBar.low + lastBar.high) / 2;
      const halfSpan = Math.max((chart.yMax - chart.yMin) / 2, (lastBar.high - lastBar.low) * 0.6);
      setPriceRange({ min: center - halfSpan, max: center + halfSpan });
    }
    setHoverPos(null);
  };

  // Measurement readout (start candle Open -> end candle Close/Current)
  const measurement = useMemo(() => {
    if (!dragMeasure || !chart) return null;
    const { startIdx, endIdx } = dragMeasure;
    if (startIdx === endIdx) return null;
    const startCandle = visibleCandles[startIdx];
    const endCandle = visibleCandles[endIdx];
    const startBar = chart.bars[startIdx];
    const endBar = chart.bars[endIdx];
    if (!startCandle || !endCandle || !startBar || !endBar) return null;

    const startPrice = startCandle.open;
    const endPrice = endCandle.close;
    const diff = endPrice - startPrice;
    const diffPct = startPrice > 0 ? (diff / startPrice) * 100 : 0;
    const barsCount = Math.abs(endIdx - startIdx) + 1;

    return {
      startCandle,
      endCandle,
      startX: startBar.cx,
      startY: startBar.yOpen,
      endX: endBar.cx,
      endY: endBar.yClose,
      minX: Math.min(startBar.cx, endBar.cx),
      width: Math.max(2, Math.abs(endBar.cx - startBar.cx)),
      startPrice,
      endPrice,
      diff,
      diffPct,
      barsCount,
      positive: diff >= 0,
    };
  }, [dragMeasure, chart, visibleCandles]);

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-light-surface dark:bg-dark-surface p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-sm overflow-hidden'
    : 'bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col justify-between gap-gutter-sm h-full';

  return (
    <section aria-label="Market Candlestick Workspace" className={containerClass}>
      {/* Instrument & Timeframe Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-gutter-sm border-b border-light-border dark:border-dark-border">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <select
            aria-label="Select instrument"
            value={selectedInstrument}
            onChange={(e) => onChangeInstrument(e.target.value as 'NIFTY' | 'BANKNIFTY')}
            className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface py-1 pl-2.5 pr-7 focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
          >
            <option value="NIFTY">NIFTY 50</option>
            <option value="BANKNIFTY">BANK NIFTY</option>
          </select>

          <div className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="font-mono text-title-md md:text-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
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

          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary whitespace-nowrap">
            {isMarketOpen ? `Next ${interval}: ${countdownText}` : marketState}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-pressed={showVwap}
              onClick={() => setShowVwap((v) => !v)}
              className={`px-2 py-0.5 rounded-sm border font-mono text-[11px] ${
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
              className={`px-2 py-0.5 rounded-sm border font-mono text-[11px] ${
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
              className={`px-2 py-0.5 rounded-sm border font-mono text-[11px] ${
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
                onClick={() => onChangeInterval(tf)}
                className={`px-1.5 py-0.5 rounded-sm font-mono text-[11px] ${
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

      {/* Interactive Full-Session Candlestick Chart */}
      <div
        ref={chartArea}
        className={`relative w-full select-none bg-light-background dark:bg-dark-background border border-light-border dark:border-dark-border rounded p-3 flex flex-col justify-between ${
          panDrag?.active ? 'cursor-grabbing' : ctrlHeld ? 'cursor-grab' : 'cursor-crosshair'
        } ${isFullscreen ? 'flex-1 min-h-0' : 'flex-1 min-h-[360px]'}`}
        onWheel={(e) => {
          if (isFullscreen && (e.target as Element).closest('[data-chart-axis]')) return;
          if (totalBars < 12) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          zoomBy(e.deltaY < 0 ? 0.8 : 1.25, relX);
        }}
        onMouseDown={(e) => {
          if (visibleCandles.length === 0) return;
          if (e.ctrlKey) {
            e.preventDefault();
            const svgHeight = plotSvg.current?.getBoundingClientRect().height ?? 0;
            setHoverPos(null);
            setPanDrag({
              active: true,
              startX: e.clientX,
              origStart: visStart,
              origEnd: visEnd,
              startY: e.clientY,
              priceViewport: isFullscreen && chart && svgHeight > 0
                ? { min: chart.yMin, max: chart.yMax, height: svgHeight * (bottomY - topY) / svgH }
                : null,
            });
            return;
          }
          const rect = plotSvg.current?.getBoundingClientRect();
          if (!rect?.width) return;
          const plotWidthPx = rect.width * (plotRight / svgW);
          const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, plotWidthPx)));
          const idx = Math.min(
            visibleCandles.length - 1,
            Math.floor(relX * visibleCandles.length)
          );
          setDragMeasure({ dragging: true, startIdx: idx, endIdx: idx });
        }}
        onMouseMove={(e) => {
          setCtrlHeld(e.ctrlKey);
          if (visibleCandles.length === 0) return;
          const rect = plotSvg.current?.getBoundingClientRect();
          if (!rect?.width || !rect.height) return;
          const plotWidthPx = rect.width * (plotRight / svgW);

          if (panDrag?.active) {
            const dxPx = e.clientX - panDrag.startX;
            const winLen = panDrag.origEnd - panDrag.origStart;
            const shiftBars = Math.round((-dxPx / Math.max(1, plotWidthPx)) * winLen);
            const ns = Math.max(0, Math.min(totalBars - winLen, panDrag.origStart + shiftBars));
            if (winLen < totalBars) setViewRange([ns, ns + winLen]);
            if (panDrag.priceViewport && e.clientY !== panDrag.startY) {
              const { min, max, height } = panDrag.priceViewport;
              const shift = (e.clientY - panDrag.startY) / height * (max - min);
              setPriceRange({ min: min + shift, max: max + shift });
            } else if (panDrag.priceViewport && priceRange) {
              const { min, max } = panDrag.priceViewport;
              setPriceRange({ min, max });
            }
            return;
          }

          const svgX = (e.clientX - rect.left) / rect.width * svgW;
          const svgY = (e.clientY - rect.top) / rect.height * svgH;
          if (!dragMeasure?.dragging && (svgX < 0 || svgX > plotRight || svgY < topY || svgY > bottomY)) {
            setHoverPos(null);
            return;
          }
          const container = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - container.left) / container.width;
          const relY = (e.clientY - container.top) / container.height;
          const idx = Math.min(
            visibleCandles.length - 1,
            Math.max(0, Math.floor(svgX / plotRight * visibleCandles.length))
          );
          setHoverPos({ idx, svgY, relX, relY });

          setDragMeasure((prev) =>
            prev && prev.dragging ? { ...prev, endIdx: idx } : prev
          );
        }}
        onMouseUp={() => {
          setPanDrag(null);
          setDragMeasure((prev) => {
            if (!prev) return null;
            if (prev.startIdx === prev.endIdx) return null;
            return { ...prev, dragging: false };
          });
        }}
        onMouseLeave={() => {
          setPanDrag(null);
          setHoverPos(null);
          setDragMeasure((prev) => (prev && prev.dragging ? { ...prev, dragging: false } : prev));
        }}
      >
        {showRegime && (
          <div className="absolute top-3 left-3 z-10 px-2 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border pointer-events-none">
            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              Regime: {regime || 'Detecting'} · VIX {vix.toFixed(2)}
            </span>
          </div>
        )}

        {/* Floating Hover Candle Tooltip (Small + Fullscreen) */}
        {hoveredCandle && hoverPos && !dragMeasure?.dragging && (
          <div
            style={{
              left: `${(hoverPos.relX * 100).toFixed(2)}%`,
              top: `${Math.max(4, Math.min(58, hoverPos.relY * 100 - 8)).toFixed(1)}%`,
              transform:
                hoverPos.relX > 0.58
                  ? 'translateX(calc(-100% - 14px))'
                  : 'translateX(14px)',
            }}
            className="pointer-events-none absolute z-20 px-3 py-2 rounded bg-light-surface-elevated/95 dark:bg-dark-surface-elevated/95 border border-light-border dark:border-dark-border shadow-md font-mono text-[11px] tabular-nums flex flex-col gap-1 min-w-[210px]"
          >
            <div className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary border-b border-light-border dark:border-dark-border pb-1">
              {formatFullDateTime(hoveredCandle.timestamp)}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              <span className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                O <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">{hoveredCandle.open.toFixed(2)}</strong>
              </span>
              <span className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                H <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">{hoveredCandle.high.toFixed(2)}</strong>
              </span>
              <span className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                L <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">{hoveredCandle.low.toFixed(2)}</strong>
              </span>
              <span className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                C{' '}
                <strong
                  className={`font-medium ${
                    hoverChange >= 0
                      ? 'text-light-profit dark:text-dark-profit'
                      : 'text-light-loss dark:text-dark-loss'
                  }`}
                >
                  {hoveredCandle.close.toFixed(2)}
                </strong>
              </span>
            </div>
            <div
              className={
                hoverChange >= 0
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }
            >
              {hoverChange >= 0 ? '+' : ''}
              {hoverChange.toFixed(2)} ({hoverChangePct >= 0 ? '+' : ''}
              {hoverChangePct.toFixed(2)}%)
            </div>
            <div className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary flex items-center justify-between pt-0.5 border-t border-light-border dark:border-dark-border">
              <span>VWAP {hoveredCandle.vwap?.toFixed(2) ?? '—'}</span>
              <span>EMA {hoveredCandle.ema20.toFixed(2)}</span>
            </div>
          </div>
        )}

        {/* Click-and-Drag Measurement Box (Start Open -> End Close) */}
        {measurement && (
          <div className="pointer-events-none absolute top-3 right-20 z-20 px-3 py-2 rounded bg-light-surface-elevated/95 dark:bg-dark-surface-elevated/95 border border-light-primary dark:border-dark-primary shadow-md font-mono text-[11px] tabular-nums flex flex-col gap-0.5">
            <div className="text-light-primary dark:text-dark-primary font-medium">
              Range Measure ({measurement.barsCount} bars)
            </div>
            <div className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Start ({formatShortTime(measurement.startCandle.timestamp)}) Open:{' '}
              <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">
                {measurement.startPrice.toFixed(2)}
              </strong>
            </div>
            <div className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              End ({formatShortTime(measurement.endCandle.timestamp)}) Close:{' '}
              <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">
                {measurement.endPrice.toFixed(2)}
              </strong>
            </div>
            <div
              className={`font-medium pt-0.5 border-t border-light-border dark:border-dark-border ${
                measurement.positive
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-loss dark:text-dark-loss'
              }`}
            >
              Diff: {measurement.diff >= 0 ? '+' : ''}
              {measurement.diff.toFixed(2)} ({measurement.diffPct >= 0 ? '+' : ''}
              {measurement.diffPct.toFixed(2)}%)
            </div>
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
            ref={plotSvg}
            viewBox={`0 0 ${svgW} ${svgH}`}
            preserveAspectRatio="none"
            className="w-full flex-1 overflow-hidden"
          >
            <defs>
              <clipPath id={plotClipId}>
                <rect width={plotRight} y={topY} height={bottomY - topY} />
              </clipPath>
            </defs>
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

            {/* Click-and-Drag Measurement Highlight Region */}
            {measurement && (
              <g className="pointer-events-none">
                <rect
                  x={measurement.minX}
                  y={topY}
                  width={measurement.width}
                  height={bottomY - topY}
                  className={
                    measurement.positive
                      ? 'fill-light-profit/15 dark:fill-dark-profit/15'
                      : 'fill-light-loss/15 dark:fill-dark-loss/15'
                  }
                />
                <line
                  x1={measurement.startX}
                  y1={measurement.startY}
                  x2={measurement.endX}
                  y2={measurement.endY}
                  className={
                    measurement.positive
                      ? 'stroke-light-profit dark:stroke-dark-profit'
                      : 'stroke-light-loss dark:stroke-dark-loss'
                  }
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
                <circle
                  cx={measurement.startX}
                  cy={measurement.startY}
                  r="3.5"
                  className="fill-light-primary dark:fill-dark-primary"
                />
                <circle
                  cx={measurement.endX}
                  cy={measurement.endY}
                  r="3.5"
                  className={
                    measurement.positive
                      ? 'fill-light-profit dark:fill-dark-profit'
                      : 'fill-light-loss dark:fill-dark-loss'
                  }
                />
              </g>
            )}

            {/* VWAP & EMA 20 */}
            <g clipPath={priceRange && isFullscreen ? 'url(#' + plotClipId + ')' : undefined}>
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
            {(!isFullscreen || (chart.lastY >= topY && chart.lastY <= bottomY)) && (
            <g>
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
            </g>
            )}

            {/* Always-On Crosshair Lines on Hover */}
            {!panDrag?.active && hoverBar && hoverPos && hoverPrice !== null && (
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
            {canJumpToLatest && !panDrag?.active && !dragMeasure?.dragging && (
              <foreignObject
                x={plotRight - 42}
                y={bottomY - 42} width={28} height={28}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <button type="button" aria-label="Jump to latest candle" title="Jump to latest candle"
                  onClick={jumpToLatest}
                  className="grid h-full w-full place-items-center rounded border border-light-border dark:border-dark-border bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-primary dark:text-dark-primary cursor-pointer">
                  <ArrowRight className="h-4 w-4" />
                </button>
              </foreignObject>
            )}
            {isFullscreen && (
              <rect data-chart-axis="price" x={plotRight} y={topY} width={svgW - plotRight}
                height={bottomY - topY} fill="transparent" className="cursor-ns-resize"
                onMouseDown={(event) => event.stopPropagation()} />
            )}
          </svg>
        )}

        {/* X-Axis Time Scale */}
        <div data-chart-axis={isFullscreen ? 'time' : undefined}
          onMouseDown={isFullscreen ? (event) => event.stopPropagation() : undefined}
          className={`flex items-center justify-between pt-1 font-mono text-[10px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary tabular-nums ${isFullscreen ? 'cursor-ew-resize' : 'pr-16'}`}
          style={isFullscreen ? { width: (plotRight / svgW * 100) + '%' } : undefined}>
          {xLabels.map((lbl, idx) => (
            <span key={idx}>{lbl}</span>
          ))}
        </div>
      </div>

      {/* Bottom Bar Below Chart: Position/Pattern Info (Left) + Zoom / Fit Today / Fullscreen (Right) */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-2.5 mt-1 border-t border-light-border dark:border-dark-border">
        <div className="flex flex-wrap items-center gap-gutter-sm">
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
            <span className="font-mono text-[11px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              {visibleCandles.length}/{totalBars} bars · Drag: Measure · Ctrl+Drag: {isFullscreen ? 'Pan chart' : 'Pan time'}
              {isFullscreen && ' · Ctrl+Scroll: Pan price'}
            </span>
          )}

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
        </div>

        <div className="inline-flex items-center gap-2 ml-auto">
          <div className="inline-flex items-center h-7 rounded border border-light-border dark:border-dark-border bg-light-surface-secondary dark:bg-dark-surface-secondary divide-x divide-light-border dark:divide-dark-border overflow-hidden">
            {viewRange && (
              <>
                <button
                  type="button"
                  aria-label="Pan left"
                  onClick={() => panBy(-1)}
                  className="h-full px-2 text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Pan right"
                  onClick={() => panBy(1)}
                  className="h-full px-2 text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => zoomBy(0.65)}
              className="h-full px-2 text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => zoomBy(1.5)}
              className="h-full px-2 text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            {(viewRange || priceRange) && (
              <button
                type="button"
                aria-label="Reset to full today session"
                onClick={() => { setViewRange(null); setPriceRange(null); }}
                className="h-full inline-flex items-center gap-1 px-2.5 font-label text-[11px] text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface dark:hover:bg-dark-surface-elevated transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Fit Today</span>
              </button>
            )}
          </div>

          <button
            type="button"
            aria-label={isFullscreen ? 'Exit fullscreen chart' : 'Open fullscreen chart'}
            onClick={() => { setPriceRange(null); setIsFullscreen((f) => !f); }}
            className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded bg-light-primary-subtle dark:bg-dark-primary-subtle border border-light-primary/40 dark:border-dark-primary/40 text-light-on-primary-subtle dark:text-dark-on-primary-subtle font-label text-[11px] hover:opacity-90 transition-opacity"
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
    </section>
  );
}
