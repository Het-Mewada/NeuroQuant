from dataclasses import dataclass, field
from typing import List, Optional, Tuple
from app.models.domain import Candle


@dataclass
class PatternSignal:
    name: str
    category: str  # "candlestick" | "price_action"
    bias: str      # "BULLISH" | "BEARISH"
    confidence_boost: float
    stop_loss: Optional[float] = None
    target: Optional[float] = None
    description: str = ""


@dataclass
class PatternAnalysis:
    signals: List[PatternSignal] = field(default_factory=list)
    bullish_score: float = 0.0
    bearish_score: float = 0.0
    net_bias: str = "NEUTRAL"
    dominant_patterns: List[str] = field(default_factory=list)
    structural_stop_long: Optional[float] = None
    structural_stop_short: Optional[float] = None
    structural_target_long: Optional[float] = None
    structural_target_short: Optional[float] = None


@dataclass
class SwingPoint:
    index: int
    price: float
    kind: str  # "HIGH" | "LOW"


def _body(c: Candle) -> float:
    return abs(c.close - c.open)


def _range(c: Candle) -> float:
    return max(1e-6, c.high - c.low)


def _upper_wick(c: Candle) -> float:
    return max(0.0, c.high - max(c.open, c.close))


def _lower_wick(c: Candle) -> float:
    return max(0.0, min(c.open, c.close) - c.low)


def _is_bull(c: Candle) -> bool:
    return c.close > c.open


def _is_bear(c: Candle) -> bool:
    return c.close < c.open


def _is_doji(c: Candle, ratio: float = 0.12) -> bool:
    return _body(c) <= _range(c) * ratio


def _midpoint(c: Candle) -> float:
    return (c.open + c.close) / 2.0


def _prior_trend(candles: List[Candle], end_idx: int, lookback: int = 5) -> str:
    start = max(0, end_idx - lookback)
    if end_idx <= start:
        return "FLAT"
    delta = candles[end_idx].close - candles[start].close
    avg_rng = sum(_range(c) for c in candles[start : end_idx + 1]) / max(1, end_idx - start + 1)
    if delta > avg_rng * 0.6:
        return "UP"
    if delta < -avg_rng * 0.6:
        return "DOWN"
    return "FLAT"


def find_swing_points(candles: List[Candle], left: int = 2, right: int = 2) -> Tuple[List[SwingPoint], List[SwingPoint]]:
    highs: List[SwingPoint] = []
    lows: List[SwingPoint] = []
    n = len(candles)
    for i in range(left, n - right):
        h = candles[i].high
        l = candles[i].low
        if all(h >= candles[j].high for j in range(i - left, i + right + 1) if j != i) and any(
            h > candles[j].high for j in range(i - left, i + right + 1) if j != i
        ):
            highs.append(SwingPoint(index=i, price=h, kind="HIGH"))
        if all(l <= candles[j].low for j in range(i - left, i + right + 1) if j != i) and any(
            l < candles[j].low for j in range(i - left, i + right + 1) if j != i
        ):
            lows.append(SwingPoint(index=i, price=l, kind="LOW"))
    return highs, lows


class PatternDetector:
    """
    Comprehensive detector for 36 candlestick patterns (18 bullish, 18 bearish)
    and 30 advanced price-action / market-structure patterns.
    """

    @staticmethod
    def detect_candlestick_patterns(candles: List[Candle]) -> List[PatternSignal]:
        if not candles:
            return []

        signals: List[PatternSignal] = []
        n = len(candles)
        c1 = candles[-1]
        c2 = candles[-2] if n >= 2 else None
        c3 = candles[-3] if n >= 3 else None
        c4 = candles[-4] if n >= 4 else None
        c5 = candles[-5] if n >= 5 else None

        rng1 = _range(c1)
        body1 = _body(c1)
        uw1 = _upper_wick(c1)
        lw1 = _lower_wick(c1)
        trend_prev = _prior_trend(candles, n - 2 if n >= 2 else 0, lookback=5)

        # 1. Hammer (Bullish) & Hanging Man (Bearish)
        if body1 > 0 and lw1 >= 2.0 * body1 and uw1 <= 0.35 * body1:
            if trend_prev == "DOWN":
                signals.append(PatternSignal("Hammer", "candlestick", "BULLISH", 0.06, stop_loss=c1.low, description="Long lower rejection wick after downtrend"))
            elif trend_prev == "UP":
                signals.append(PatternSignal("Hanging Man", "candlestick", "BEARISH", 0.05, stop_loss=c1.high, description="Long lower shadow exhaustion at swing high"))

        # 2. Inverted Hammer (Bullish) & Shooting Star (Bearish)
        if body1 > 0 and uw1 >= 2.0 * body1 and lw1 <= 0.35 * body1:
            if trend_prev == "DOWN":
                signals.append(PatternSignal("Inverted Hammer", "candlestick", "BULLISH", 0.05, stop_loss=c1.low, description="Upper probing wick at downtrend support"))
            elif trend_prev == "UP":
                signals.append(PatternSignal("Shooting Star", "candlestick", "BEARISH", 0.06, stop_loss=c1.high, description="Sharp upper wick rejection at uptrend high"))

        # 3. Dragonfly Doji & Gravestone Doji
        if _is_doji(c1):
            if lw1 >= 0.60 * rng1 and uw1 <= 0.15 * rng1:
                signals.append(PatternSignal("Dragonfly Doji", "candlestick", "BULLISH", 0.05, stop_loss=c1.low, description="Doji with strong lower demand tail"))
            if uw1 >= 0.60 * rng1 and lw1 <= 0.15 * rng1:
                signals.append(PatternSignal("Gravestone Doji", "candlestick", "BEARISH", 0.05, stop_loss=c1.high, description="Doji with strong upper supply rejection"))

        # 4. Bullish Marubozu & Bearish Marubozu
        if body1 >= 0.85 * rng1 and uw1 <= 0.08 * rng1 and lw1 <= 0.08 * rng1:
            if _is_bull(c1):
                signals.append(PatternSignal("Bullish Marubozu", "candlestick", "BULLISH", 0.07, stop_loss=c1.low, description="Full-bodied bullish momentum candle"))
            elif _is_bear(c1):
                signals.append(PatternSignal("Bearish Marubozu", "candlestick", "BEARISH", 0.07, stop_loss=c1.high, description="Full-bodied bearish momentum candle"))

        # 5. Bullish Belt Hold & Bearish Belt Hold
        if body1 >= 0.70 * rng1:
            if _is_bull(c1) and lw1 <= 0.05 * rng1 and trend_prev == "DOWN":
                signals.append(PatternSignal("Bullish Belt Hold", "candlestick", "BULLISH", 0.05, stop_loss=c1.low, description="Opens on low and rallies strongly"))
            if _is_bear(c1) and uw1 <= 0.05 * rng1 and trend_prev == "UP":
                signals.append(PatternSignal("Bearish Belt Hold", "candlestick", "BEARISH", 0.05, stop_loss=c1.high, description="Opens on high and sells off strongly"))

        # Two-candle patterns
        if c2 is not None:
            body2 = _body(c2)
            rng2 = _range(c2)

            # 6. Bullish Engulfing & Bearish Engulfing
            if _is_bear(c2) and _is_bull(c1) and c1.open <= c2.close and c1.close >= c2.open and body1 > body2:
                signals.append(PatternSignal("Bullish Engulfing", "candlestick", "BULLISH", 0.08, stop_loss=min(c1.low, c2.low), description="Bullish body completely engulfs prior bearish candle"))
            if _is_bull(c2) and _is_bear(c1) and c1.open >= c2.close and c1.close <= c2.open and body1 > body2:
                signals.append(PatternSignal("Bearish Engulfing", "candlestick", "BEARISH", 0.08, stop_loss=max(c1.high, c2.high), description="Bearish body completely engulfs prior bullish candle"))

            # 7. Piercing Line & Dark Cloud Cover
            if _is_bear(c2) and _is_bull(c1) and c1.open < c2.low and c1.close > _midpoint(c2) and c1.close < c2.open:
                signals.append(PatternSignal("Piercing Line", "candlestick", "BULLISH", 0.06, stop_loss=c1.low, description="Gaps below prior low and closes above 50% of bearish body"))
            if _is_bull(c2) and _is_bear(c1) and c1.open > c2.high and c1.close < _midpoint(c2) and c1.close > c2.open:
                signals.append(PatternSignal("Dark Cloud Cover", "candlestick", "BEARISH", 0.06, stop_loss=c1.high, description="Gaps above prior high and closes below 50% of bullish body"))

            # 8. Bullish Harami & Bearish Harami
            if _is_bear(c2) and _is_bull(c1) and c1.open >= c2.close and c1.close <= c2.open and body1 < body2 * 0.65:
                signals.append(PatternSignal("Bullish Harami", "candlestick", "BULLISH", 0.05, stop_loss=c2.low, description="Small bullish candle contained inside prior bearish body"))
            if _is_bull(c2) and _is_bear(c1) and c1.open <= c2.close and c1.close >= c2.open and body1 < body2 * 0.65:
                signals.append(PatternSignal("Bearish Harami", "candlestick", "BEARISH", 0.05, stop_loss=c2.high, description="Small bearish candle contained inside prior bullish body"))

            # 9. Tweezer Bottom & Tweezer Top
            tol = max(rng1, rng2) * 0.08
            if _is_bear(c2) and _is_bull(c1) and abs(c1.low - c2.low) <= tol:
                signals.append(PatternSignal("Tweezer Bottom", "candlestick", "BULLISH", 0.06, stop_loss=min(c1.low, c2.low), description="Matching double-bar floor rejection"))
            if _is_bull(c2) and _is_bear(c1) and abs(c1.high - c2.high) <= tol:
                signals.append(PatternSignal("Tweezer Top", "candlestick", "BEARISH", 0.06, stop_loss=max(c1.high, c2.high), description="Matching double-bar ceiling rejection"))

            # 10. Bullish Kicker & Bearish Kicker
            if _is_bear(c2) and _is_bull(c1) and c1.open >= c2.open and body1 >= 0.6 * rng1:
                signals.append(PatternSignal("Bullish Kicker", "candlestick", "BULLISH", 0.09, stop_loss=c1.low, description="Sharp bullish gap/reversal open above prior open"))
            if _is_bull(c2) and _is_bear(c1) and c1.open <= c2.open and body1 >= 0.6 * rng1:
                signals.append(PatternSignal("Bearish Kicker", "candlestick", "BEARISH", 0.09, stop_loss=c1.high, description="Sharp bearish gap/reversal open below prior open"))

            # 11. Bullish Counterattack & Bearish Counterattack
            close_tol = max(rng1, rng2) * 0.10
            if _is_bear(c2) and _is_bull(c1) and c1.open < c2.close and abs(c1.close - c2.close) <= close_tol and body1 >= 0.5 * rng1:
                signals.append(PatternSignal("Bullish Counterattack", "candlestick", "BULLISH", 0.06, stop_loss=c1.low, description="Bullish bar recovers to match prior bearish close"))
            if _is_bull(c2) and _is_bear(c1) and c1.open > c2.close and abs(c1.close - c2.close) <= close_tol and body1 >= 0.5 * rng1:
                signals.append(PatternSignal("Bearish Counterattack", "candlestick", "BEARISH", 0.06, stop_loss=c1.high, description="Bearish bar drops to match prior bullish close"))

        # Three-candle patterns
        if c3 is not None and c2 is not None:
            body2 = _body(c2)
            body3 = _body(c3)
            rng3 = _range(c3)

            # 12. Morning Star & Morning Doji Star
            if _is_bear(c3) and body3 >= 0.5 * rng3 and body2 <= body3 * 0.35 and _is_bull(c1) and c1.close > _midpoint(c3):
                if _is_doji(c2, ratio=0.15):
                    signals.append(PatternSignal("Morning Doji Star", "candlestick", "BULLISH", 0.09, stop_loss=min(c1.low, c2.low, c3.low), description="Three-bar bottom reversal with central doji"))
                else:
                    signals.append(PatternSignal("Morning Star", "candlestick", "BULLISH", 0.08, stop_loss=min(c1.low, c2.low, c3.low), description="Three-bar bottom reversal pattern"))

            # 13. Evening Star & Evening Doji Star
            if _is_bull(c3) and body3 >= 0.5 * rng3 and body2 <= body3 * 0.35 and _is_bear(c1) and c1.close < _midpoint(c3):
                if _is_doji(c2, ratio=0.15):
                    signals.append(PatternSignal("Evening Doji Star", "candlestick", "BEARISH", 0.09, stop_loss=max(c1.high, c2.high, c3.high), description="Three-bar top reversal with central doji"))
                else:
                    signals.append(PatternSignal("Evening Star", "candlestick", "BEARISH", 0.08, stop_loss=max(c1.high, c2.high, c3.high), description="Three-bar top reversal pattern"))

            # 14. Three White Soldiers & Three Black Crows
            if _is_bull(c3) and _is_bull(c2) and _is_bull(c1) and c2.close > c3.close and c1.close > c2.close and c2.open > c3.open and c1.open > c2.open:
                if body1 >= 0.55 * rng1 and body2 >= 0.55 * _range(c2) and body3 >= 0.55 * rng3:
                    signals.append(PatternSignal("Three White Soldiers", "candlestick", "BULLISH", 0.09, stop_loss=c3.low, description="Three consecutive expanding bullish closes"))
            if _is_bear(c3) and _is_bear(c2) and _is_bear(c1) and c2.close < c3.close and c1.close < c2.close and c2.open < c3.open and c1.open < c2.open:
                if body1 >= 0.55 * rng1 and body2 >= 0.55 * _range(c2) and body3 >= 0.55 * rng3:
                    signals.append(PatternSignal("Three Black Crows", "candlestick", "BEARISH", 0.09, stop_loss=c3.high, description="Three consecutive expanding bearish closes"))

            # 15. Three Inside Up & Three Inside Down
            if _is_bear(c3) and _is_bull(c2) and c2.open >= c3.close and c2.close <= c3.open and body2 < body3 * 0.65 and _is_bull(c1) and c1.close > c3.open:
                signals.append(PatternSignal("Three Inside Up", "candlestick", "BULLISH", 0.08, stop_loss=c3.low, description="Bullish harami confirmed by third-bar breakout"))
            if _is_bull(c3) and _is_bear(c2) and c2.open <= c3.close and c2.close >= c3.open and body2 < body3 * 0.65 and _is_bear(c1) and c1.close < c3.open:
                signals.append(PatternSignal("Three Inside Down", "candlestick", "BEARISH", 0.08, stop_loss=c3.high, description="Bearish harami confirmed by third-bar breakdown"))

            # 16. Three Outside Up & Three Outside Down
            if _is_bear(c3) and _is_bull(c2) and c2.open <= c3.close and c2.close >= c3.open and body2 > body3 and _is_bull(c1) and c1.close > c2.close:
                signals.append(PatternSignal("Three Outside Up", "candlestick", "BULLISH", 0.08, stop_loss=min(c3.low, c2.low), description="Bullish engulfing confirmed by higher third close"))
            if _is_bull(c3) and _is_bear(c2) and c2.open >= c3.close and c2.close <= c3.open and body2 > body3 and _is_bear(c1) and c1.close < c2.close:
                signals.append(PatternSignal("Three Outside Down", "candlestick", "BEARISH", 0.08, stop_loss=max(c3.high, c2.high), description="Bearish engulfing confirmed by lower third close"))

            # 17. Bullish Abandoned Baby & Bearish Abandoned Baby
            if _is_bear(c3) and _is_doji(c2, ratio=0.15) and c2.high < c3.low and _is_bull(c1) and c1.low > c2.high:
                signals.append(PatternSignal("Bullish Abandoned Baby", "candlestick", "BULLISH", 0.10, stop_loss=c2.low, description="Isolated gap-down doji followed by gap-up rally"))
            if _is_bull(c3) and _is_doji(c2, ratio=0.15) and c2.low > c3.high and _is_bear(c1) and c1.high < c2.low:
                signals.append(PatternSignal("Bearish Abandoned Baby", "candlestick", "BEARISH", 0.10, stop_loss=c2.high, description="Isolated gap-up doji followed by gap-down drop"))

        # Five-candle patterns
        if c5 is not None and c4 is not None and c3 is not None and c2 is not None:
            # 18. Rising Three Methods & Falling Three Methods
            if _is_bull(c5) and _body(c5) >= 0.55 * _range(c5):
                mid_bars = [c4, c3, c2]
                if all(b.high <= c5.high * 1.001 and b.low >= c5.low * 0.999 for b in mid_bars) and _is_bull(c1) and c1.close > c5.close:
                    signals.append(PatternSignal("Rising Three Methods", "candlestick", "BULLISH", 0.08, stop_loss=c5.low, description="Bullish impulse, 3-bar consolidation within range, bullish continuation"))
            if _is_bear(c5) and _body(c5) >= 0.55 * _range(c5):
                mid_bars = [c4, c3, c2]
                if all(b.high <= c5.high * 1.001 and b.low >= c5.low * 0.999 for b in mid_bars) and _is_bear(c1) and c1.close < c5.close:
                    signals.append(PatternSignal("Falling Three Methods", "candlestick", "BEARISH", 0.08, stop_loss=c5.high, description="Bearish impulse, 3-bar pause within range, bearish continuation"))

        return signals

    @staticmethod
    def detect_price_action_patterns(
        candles: List[Candle],
        vwap: float = 0.0,
        atr: float = 0.0,
    ) -> List[PatternSignal]:
        n = len(candles)
        if n < 8:
            return []

        signals: List[PatternSignal] = []
        c_last = candles[-1]
        c_prev = candles[-2]
        eff_atr = atr if atr > 0 else max(1.0, sum(_range(c) for c in candles[-14:]) / min(14, n))
        swing_highs, swing_lows = find_swing_points(candles[:-1], left=2, right=1)

        # 1. Higher High – Higher Low & Lower High – Lower Low
        if len(swing_highs) >= 2 and len(swing_lows) >= 2:
            sh1, sh2 = swing_highs[-2], swing_highs[-1]
            sl1, sl2 = swing_lows[-2], swing_lows[-1]
            if sh2.price > sh1.price and sl2.price > sl1.price:
                signals.append(PatternSignal("Higher High – Higher Low", "price_action", "BULLISH", 0.06, stop_loss=sl2.price, description="Uptrend market structure sequence (HH + HL)"))
            if sh2.price < sh1.price and sl2.price < sl1.price:
                signals.append(PatternSignal("Lower High – Lower Low", "price_action", "BEARISH", 0.06, stop_loss=sh2.price, description="Downtrend market structure sequence (LH + LL)"))

        # 2. Break of Structure (BOS), Change of Character (CHoCH), Market Structure Shift (MSS)
        if swing_highs and swing_lows:
            last_sh = swing_highs[-1]
            last_sl = swing_lows[-1]
            prior_trend_up = len(swing_highs) >= 2 and len(swing_lows) >= 2 and swing_highs[-1].price > swing_highs[-2].price and swing_lows[-1].price > swing_lows[-2].price
            prior_trend_dn = len(swing_highs) >= 2 and len(swing_lows) >= 2 and swing_highs[-1].price < swing_highs[-2].price and swing_lows[-1].price < swing_lows[-2].price

            if c_last.close > last_sh.price and c_prev.close <= last_sh.price:
                if prior_trend_dn:
                    signals.append(PatternSignal("Change of Character (CHoCH)", "price_action", "BULLISH", 0.09, stop_loss=last_sl.price, description="Bullish close above prior lower-high swing"))
                    signals.append(PatternSignal("Market Structure Shift (MSS)", "price_action", "BULLISH", 0.08, stop_loss=last_sl.price, description="Bearish-to-bullish displacement shift"))
                else:
                    signals.append(PatternSignal("Break of Structure (BOS)", "price_action", "BULLISH", 0.07, stop_loss=last_sl.price, description="Bullish continuation break above swing high"))

            if c_last.close < last_sl.price and c_prev.close >= last_sl.price:
                if prior_trend_up:
                    signals.append(PatternSignal("Change of Character (CHoCH)", "price_action", "BEARISH", 0.09, stop_loss=last_sh.price, description="Bearish close below prior higher-low swing"))
                    signals.append(PatternSignal("Market Structure Shift (MSS)", "price_action", "BEARISH", 0.08, stop_loss=last_sh.price, description="Bullish-to-bearish displacement shift"))
                else:
                    signals.append(PatternSignal("Break of Structure (BOS)", "price_action", "BEARISH", 0.07, stop_loss=last_sh.price, description="Bearish continuation break below swing low"))

        # 3. Liquidity Sweep, Swing Failure Pattern (SFP), Bull Trap, Bear Trap
        if swing_highs:
            sh = swing_highs[-1]
            if c_last.high > sh.price and c_last.close < sh.price:
                signals.append(PatternSignal("Liquidity Sweep", "price_action", "BEARISH", 0.08, stop_loss=c_last.high, description="Swept buy-side liquidity above swing high and rejected"))
                signals.append(PatternSignal("Swing Failure Pattern (SFP)", "price_action", "BEARISH", 0.08, stop_loss=c_last.high, description="Failed breakout close below prior swing high"))
                signals.append(PatternSignal("Bull Trap", "price_action", "BEARISH", 0.07, stop_loss=c_last.high, description="Breakout buyers trapped above resistance"))
        if swing_lows:
            sl = swing_lows[-1]
            if c_last.low < sl.price and c_last.close > sl.price:
                signals.append(PatternSignal("Liquidity Sweep", "price_action", "BULLISH", 0.08, stop_loss=c_last.low, description="Swept sell-side liquidity below swing low and reclaimed"))
                signals.append(PatternSignal("Swing Failure Pattern (SFP)", "price_action", "BULLISH", 0.08, stop_loss=c_last.low, description="Failed breakdown close back above prior swing low"))
                signals.append(PatternSignal("Bear Trap", "price_action", "BULLISH", 0.07, stop_loss=c_last.low, description="Breakdown sellers trapped below support"))

        # 4. Breakout and Retest & Breakdown and Retest
        if n >= 12:
            box = candles[-12:-3]
            res_lvl = max(c.high for c in box)
            sup_lvl = min(c.low for c in box)
            # Bullish breakout followed by pullback touching resistance-turned-support and bouncing
            broke_out = any(c.close > res_lvl for c in candles[-4:-1])
            retested_res = c_last.low <= res_lvl + eff_atr * 0.25 and c_last.close > res_lvl and _is_bull(c_last)
            if broke_out and retested_res:
                signals.append(PatternSignal("Breakout and Retest", "price_action", "BULLISH", 0.09, stop_loss=res_lvl - eff_atr * 0.5, target=c_last.close + (res_lvl - sup_lvl), description="Resistance broken and successfully retested as support"))

            broke_down = any(c.close < sup_lvl for c in candles[-4:-1])
            retested_sup = c_last.high >= sup_lvl - eff_atr * 0.25 and c_last.close < sup_lvl and _is_bear(c_last)
            if broke_down and retested_sup:
                signals.append(PatternSignal("Breakdown and Retest", "price_action", "BEARISH", 0.09, stop_loss=sup_lvl + eff_atr * 0.5, target=c_last.close - (res_lvl - sup_lvl), description="Support broken and successfully retested as resistance"))

        # 5. Fair Value Gap (FVG) (3-bar price imbalance)
        if n >= 3:
            b1, b2, b3 = candles[-3], candles[-2], candles[-1]
            if b3.low > b1.high and _is_bull(b2):
                signals.append(PatternSignal("Fair Value Gap (FVG)", "price_action", "BULLISH", 0.06, stop_loss=b1.high, description="Bullish 3-candle price imbalance gap"))
            if b3.high < b1.low and _is_bear(b2):
                signals.append(PatternSignal("Fair Value Gap (FVG)", "price_action", "BEARISH", 0.06, stop_loss=b1.low, description="Bearish 3-candle price imbalance gap"))

        # 6. Order Block & Breaker Block
        if n >= 6:
            # Bullish Order Block: last down-candle before sharp bullish impulse (>1.5 ATR)
            for idx in range(max(0, n - 6), n - 2):
                ob = candles[idx]
                next_c = candles[idx + 1]
                if _is_bear(ob) and _is_bull(next_c) and (next_c.close - next_c.open) >= eff_atr * 1.2:
                    if c_last.low <= ob.high and c_last.close >= ob.low:
                        signals.append(PatternSignal("Order Block", "price_action", "BULLISH", 0.07, stop_loss=ob.low, description="Price mitigating bullish institutional order block"))
                        break
                if _is_bull(ob) and _is_bear(next_c) and (next_c.open - next_c.close) >= eff_atr * 1.2:
                    if c_last.high >= ob.low and c_last.close <= ob.high:
                        signals.append(PatternSignal("Order Block", "price_action", "BEARISH", 0.07, stop_loss=ob.high, description="Price mitigating bearish institutional order block"))
                        break

            # Breaker Block: failed Order Block broken through and retested from opposite side
            if len(swing_highs) >= 1 and len(swing_lows) >= 1:
                sh = swing_highs[-1]
                sl = swing_lows[-1]
                if sh.index < n - 3 and c_prev.close > sh.price and c_last.low <= sh.price and c_last.close > sh.price:
                    signals.append(PatternSignal("Breaker Block", "price_action", "BULLISH", 0.07, stop_loss=sh.price - eff_atr * 0.4, description="Flipped bearish supply zone acting as bullish breaker"))
                if sl.index < n - 3 and c_prev.close < sl.price and c_last.high >= sl.price and c_last.close < sl.price:
                    signals.append(PatternSignal("Breaker Block", "price_action", "BEARISH", 0.07, stop_loss=sl.price + eff_atr * 0.4, description="Flipped bullish demand zone acting as bearish breaker"))

        # 7. Quasimodo Pattern (QM) (Over-and-Under reversal)
        if len(swing_highs) >= 2 and len(swing_lows) >= 2:
            sh_prev, sh_curr = swing_highs[-2], swing_highs[-1]
            sl_prev, sl_curr = swing_lows[-2], swing_lows[-1]
            # Bearish QM: H -> L -> HH -> LL -> retest of left shoulder H
            if sh_curr.price > sh_prev.price and sl_curr.price < sl_prev.price and sh_curr.index < sl_curr.index:
                if abs(c_last.high - sh_prev.price) <= eff_atr * 0.6 and _is_bear(c_last):
                    signals.append(PatternSignal("Quasimodo Pattern (QM)", "price_action", "BEARISH", 0.09, stop_loss=sh_curr.price, target=sl_curr.price, description="Over-and-under bearish QM left-shoulder retest"))
            # Bullish QM: L -> H -> LL -> HH -> retest of left shoulder L
            if sl_curr.price < sl_prev.price and sh_curr.price > sh_prev.price and sl_curr.index < sh_curr.index:
                if abs(c_last.low - sl_prev.price) <= eff_atr * 0.6 and _is_bull(c_last):
                    signals.append(PatternSignal("Quasimodo Pattern (QM)", "price_action", "BULLISH", 0.09, stop_loss=sl_curr.price, target=sh_curr.price, description="Over-and-under bullish QM left-shoulder retest"))

        # 8. Wyckoff Accumulation & Wyckoff Distribution
        if n >= 16:
            range_bars = candles[-16:-3]
            r_high = max(c.high for c in range_bars)
            r_low = min(c.low for c in range_bars)
            spring_bar = min(candles[-4:-1], key=lambda c: c.low)
            upthrust_bar = max(candles[-4:-1], key=lambda c: c.high)
            if (r_high - r_low) <= eff_atr * 6.0:
                if spring_bar.low < r_low and c_last.close > r_low and _is_bull(c_last):
                    signals.append(PatternSignal("Wyckoff Accumulation", "price_action", "BULLISH", 0.08, stop_loss=spring_bar.low, target=r_high + (r_high - r_low) * 0.5, description="Trading range Spring followed by Sign of Strength reclaim"))
                if upthrust_bar.high > r_high and c_last.close < r_high and _is_bear(c_last):
                    signals.append(PatternSignal("Wyckoff Distribution", "price_action", "BEARISH", 0.08, stop_loss=upthrust_bar.high, target=r_low - (r_high - r_low) * 0.5, description="Trading range UTAD upthrust followed by Sign of Weakness drop"))

        # 9. Opening Range Breakout (ORB)
        if n >= 10:
            orb_bars = candles[:5]
            orb_high = max(c.high for c in orb_bars)
            orb_low = min(c.low for c in orb_bars)
            if c_last.close > orb_high and c_prev.close <= orb_high:
                signals.append(PatternSignal("Opening Range Breakout (ORB)", "price_action", "BULLISH", 0.08, stop_loss=orb_low, target=orb_high + (orb_high - orb_low), description="Breakout above initial opening range high"))
            if c_last.close < orb_low and c_prev.close >= orb_low:
                signals.append(PatternSignal("Opening Range Breakout (ORB)", "price_action", "BEARISH", 0.08, stop_loss=orb_high, target=orb_low - (orb_high - orb_low), description="Breakdown below initial opening range low"))

        # 10. Gap Up and Gap Down, Gap Fill, Island Reversal
        if n >= 2:
            gap = c_last.open - c_prev.close
            if gap > eff_atr * 0.5:
                signals.append(PatternSignal("Gap Up and Gap Down", "price_action", "BULLISH", 0.05, stop_loss=c_prev.close, description="Bullish opening gap up above prior close"))
            elif gap < -eff_atr * 0.5:
                signals.append(PatternSignal("Gap Up and Gap Down", "price_action", "BEARISH", 0.05, stop_loss=c_prev.close, description="Bearish opening gap down below prior close"))

        if n >= 6:
            for idx in range(1, n - 1):
                g_up = candles[idx].low > candles[idx - 1].high
                g_dn = candles[idx].high < candles[idx - 1].low
                if g_up and idx >= n - 4 and c_last.low <= candles[idx - 1].high:
                    signals.append(PatternSignal("Gap Fill", "price_action", "BEARISH", 0.05, description="Price filled prior bullish gap"))
                    break
                if g_dn and idx >= n - 4 and c_last.high >= candles[idx - 1].low:
                    signals.append(PatternSignal("Gap Fill", "price_action", "BULLISH", 0.05, description="Price filled prior bearish gap"))
                    break

            # Island Reversal: gap into cluster + opposite gap out
            if candles[-3].low > candles[-4].high and candles[-1].high < candles[-2].low:
                signals.append(PatternSignal("Island Reversal", "price_action", "BEARISH", 0.09, stop_loss=max(c.high for c in candles[-3:-1]), description="Bearish island cluster isolated by opposing gaps"))
            if candles[-3].high < candles[-4].low and candles[-1].low > candles[-2].high:
                signals.append(PatternSignal("Island Reversal", "price_action", "BULLISH", 0.09, stop_loss=min(c.low for c in candles[-3:-1]), description="Bullish island cluster isolated by opposing gaps"))

        # 11. Elliott Wave Impulse & Elliott Wave Correction
        if len(swing_highs) >= 2 and len(swing_lows) >= 2:
            w1 = swing_highs[-2].price - swing_lows[-2].price
            w3 = swing_highs[-1].price - swing_lows[-1].price
            if swing_lows[-1].price > swing_lows[-2].price and w3 > abs(w1) * 1.1 and c_last.close > swing_highs[-1].price * 0.998:
                signals.append(PatternSignal("Elliott Wave Impulse", "price_action", "BULLISH", 0.07, stop_loss=swing_lows[-1].price, description="Expanding 5-wave bullish impulse structure (Wave 3 > Wave 1)"))
            if swing_highs[-1].price < swing_highs[-2].price and c_last.close < swing_lows[-1].price * 1.002 and _is_bear(c_last):
                signals.append(PatternSignal("Elliott Wave Impulse", "price_action", "BEARISH", 0.07, stop_loss=swing_highs[-1].price, description="Expanding bearish impulse wave structure"))

            # ABC Correction completion
            if n >= 10 and _prior_trend(candles, n - 4, 6) == "UP" and c_last.close > candles[-2].high and swing_lows[-1].price > swing_lows[-2].price:
                signals.append(PatternSignal("Elliott Wave Correction", "price_action", "BULLISH", 0.05, stop_loss=swing_lows[-1].price, description="Bullish ABC corrective pullback completing above prior higher low"))
            if n >= 10 and _prior_trend(candles, n - 4, 6) == "DOWN" and c_last.close < candles[-2].low and swing_highs[-1].price < swing_highs[-2].price:
                signals.append(PatternSignal("Elliott Wave Correction", "price_action", "BEARISH", 0.05, stop_loss=swing_highs[-1].price, description="Bearish ABC corrective bounce completing below prior lower high"))

        # 12. Wolfe Wave (5-point converging wedge reversal)
        if len(swing_lows) >= 3 and len(swing_highs) >= 2:
            l1, l3, l5 = swing_lows[-3].price, swing_lows[-2].price, swing_lows[-1].price
            h2, h4 = swing_highs[-2].price, swing_highs[-1].price
            if l5 < l3 < l1 and h4 < h2 and c_last.close > l5 and _is_bull(c_last):
                signals.append(PatternSignal("Wolfe Wave", "price_action", "BULLISH", 0.07, stop_loss=l5, target=h4, description="Bullish 5-point converging Wolfe wedge reversal"))
        if len(swing_highs) >= 3 and len(swing_lows) >= 2:
            h1, h3, h5 = swing_highs[-3].price, swing_highs[-2].price, swing_highs[-1].price
            l2, l4 = swing_lows[-2].price, swing_lows[-1].price
            if h5 > h3 > h1 and l4 > l2 and c_last.close < h5 and _is_bear(c_last):
                signals.append(PatternSignal("Wolfe Wave", "price_action", "BEARISH", 0.07, stop_loss=h5, target=l4, description="Bearish 5-point converging Wolfe wedge reversal"))

        # 13. Bump and Run Reversal (BARR)
        if n >= 15:
            lead_in = candles[-15:-6]
            bump = candles[-6:-1]
            lead_slope = (lead_in[-1].close - lead_in[0].close) / max(1, len(lead_in))
            bump_slope = (bump[-1].close - bump[0].close) / max(1, len(bump))
            if lead_slope > 0 and bump_slope > lead_slope * 2.0 and c_last.close < min(c.low for c in bump[-3:-1]):
                signals.append(PatternSignal("Bump and Run Reversal", "price_action", "BEARISH", 0.07, stop_loss=max(c.high for c in bump), description="Steep speculative bump breaking below lead-in trendline"))
            if lead_slope < 0 and bump_slope < lead_slope * 2.0 and c_last.close > max(c.high for c in bump[-3:-1]):
                signals.append(PatternSignal("Bump and Run Reversal", "price_action", "BULLISH", 0.07, stop_loss=min(c.low for c in bump), description="Steep panic drop reversing above lead-in trendline"))

        # 14. 1-2-3 Reversal
        if len(swing_lows) >= 2 and len(swing_highs) >= 1:
            p1, p3 = swing_lows[-2], swing_lows[-1]
            p2 = swing_highs[-1]
            if p1.index < p2.index < p3.index and p3.price > p1.price and c_last.close > p2.price:
                signals.append(PatternSignal("1-2-3 Reversal", "price_action", "BULLISH", 0.08, stop_loss=p3.price, target=p2.price + (p2.price - p1.price), description="Bullish 1-2-3 higher-low breakout above Point 2"))
        if len(swing_highs) >= 2 and len(swing_lows) >= 1:
            p1, p3 = swing_highs[-2], swing_highs[-1]
            p2 = swing_lows[-1]
            if p1.index < p2.index < p3.index and p3.price < p1.price and c_last.close < p2.price:
                signals.append(PatternSignal("1-2-3 Reversal", "price_action", "BEARISH", 0.08, stop_loss=p3.price, target=p2.price - (p1.price - p2.price), description="Bearish 1-2-3 lower-high breakdown below Point 2"))

        # 15. Tower Top and Bottom
        if n >= 7:
            left_tower = candles[-7]
            right_tower = candles[-1]
            mid = candles[-6:-1]
            mid_avg_body = sum(_body(c) for c in mid) / len(mid)
            if _is_bull(left_tower) and _body(left_tower) > mid_avg_body * 1.5 and _is_bear(right_tower) and _body(right_tower) > mid_avg_body * 1.5 and right_tower.close < left_tower.open:
                signals.append(PatternSignal("Tower Top and Bottom", "price_action", "BEARISH", 0.07, stop_loss=max(c.high for c in mid), description="Tower Top distribution reversal"))
            if _is_bear(left_tower) and _body(left_tower) > mid_avg_body * 1.5 and _is_bull(right_tower) and _body(right_tower) > mid_avg_body * 1.5 and right_tower.close > left_tower.open:
                signals.append(PatternSignal("Tower Top and Bottom", "price_action", "BULLISH", 0.07, stop_loss=min(c.low for c in mid), description="Tower Bottom accumulation reversal"))

        # 16. Saucer Bottom
        if n >= 12:
            seg = candles[-12:]
            mid_min = min(c.low for c in seg[3:9])
            left_avg = sum(c.close for c in seg[:3]) / 3.0
            right_avg = sum(c.close for c in seg[9:]) / 3.0
            if mid_min < left_avg and mid_min < right_avg and c_last.close >= left_avg and _is_bull(c_last):
                signals.append(PatternSignal("Saucer Bottom", "price_action", "BULLISH", 0.06, stop_loss=mid_min, description="Rounded U-shaped saucer base breakout"))

        # 17. Measured Move (AB = CD continuation)
        if len(swing_highs) >= 2 and len(swing_lows) >= 2:
            ab = swing_highs[-2].price - swing_lows[-2].price
            cd_proj = swing_lows[-1].price + ab
            if ab > eff_atr * 1.5 and swing_lows[-1].price > swing_lows[-2].price and c_last.close > swing_highs[-2].price and c_last.close < cd_proj:
                signals.append(PatternSignal("Measured Move", "price_action", "BULLISH", 0.06, stop_loss=swing_lows[-1].price, target=round(cd_proj, 2), description="AB=CD bullish measured move leg active"))

            ab_dn = swing_highs[-2].price - swing_lows[-2].price
            cd_dn_proj = swing_highs[-1].price - ab_dn
            if ab_dn > eff_atr * 1.5 and swing_highs[-1].price < swing_highs[-2].price and c_last.close < swing_lows[-2].price and c_last.close > cd_dn_proj:
                signals.append(PatternSignal("Measured Move", "price_action", "BEARISH", 0.06, stop_loss=swing_highs[-1].price, target=round(cd_dn_proj, 2), description="AB=CD bearish measured move leg active"))

        # 18. Dead Cat Bounce
        if n >= 10:
            drop = candles[-10].high - min(c.low for c in candles[-6:-2])
            bounce_high = max(c.high for c in candles[-4:-1])
            bounce_pct = (bounce_high - min(c.low for c in candles[-6:-2])) / max(1e-6, drop)
            if drop >= eff_atr * 3.0 and 0.25 <= bounce_pct <= 0.62 and _is_bear(c_last) and c_last.close < c_prev.low:
                signals.append(PatternSignal("Dead Cat Bounce", "price_action", "BEARISH", 0.08, stop_loss=bounce_high, description="Weak counter-trend relief rally failing into bearish resumption"))

        return signals

    @classmethod
    def analyze(cls, candles: List[Candle], vwap: float = 0.0, atr: float = 0.0) -> PatternAnalysis:
        cs = cls.detect_candlestick_patterns(candles)
        pa = cls.detect_price_action_patterns(candles, vwap=vwap, atr=atr)
        all_signals = cs + pa

        bull_score = sum(s.confidence_boost for s in all_signals if s.bias == "BULLISH")
        bear_score = sum(s.confidence_boost for s in all_signals if s.bias == "BEARISH")

        if bull_score > bear_score + 0.03:
            net_bias = "BULLISH"
        elif bear_score > bull_score + 0.03:
            net_bias = "BEARISH"
        else:
            net_bias = "NEUTRAL"

        bull_stops = [s.stop_loss for s in all_signals if s.bias == "BULLISH" and s.stop_loss is not None]
        bear_stops = [s.stop_loss for s in all_signals if s.bias == "BEARISH" and s.stop_loss is not None]
        bull_targets = [s.target for s in all_signals if s.bias == "BULLISH" and s.target is not None]
        bear_targets = [s.target for s in all_signals if s.bias == "BEARISH" and s.target is not None]

        ordered = sorted(all_signals, key=lambda s: s.confidence_boost, reverse=True)
        return PatternAnalysis(
            signals=ordered,
            bullish_score=round(bull_score, 3),
            bearish_score=round(bear_score, 3),
            net_bias=net_bias,
            dominant_patterns=[s.name for s in ordered[:6]],
            structural_stop_long=min(bull_stops) if bull_stops else None,
            structural_stop_short=max(bear_stops) if bear_stops else None,
            structural_target_long=max(bull_targets) if bull_targets else None,
            structural_target_short=min(bear_targets) if bear_targets else None,
        )


pattern_detector = PatternDetector()
