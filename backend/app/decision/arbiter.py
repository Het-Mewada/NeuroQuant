from typing import List
from app.models.domain import Candle, DecisionAction, DecisionRecord
from app.decision.regime import MarketRegime, RegimeDetector
from app.decision.calibration import calibrator
from app.decision.patterns import pattern_detector


class DecisionArbiter:
    """
    Evaluates market structure, regime, 36 candlestick patterns, 30 advanced
    price-action structures, and indicator alignment.
    Emits disciplined, evidence-based trade intents with explicit invalidation stops.
    Defaults to NO_TRADE when statistical edge is not clear.
    """

    def __init__(self):
        self.regime_detector = RegimeDetector()

    def evaluate_opportunity(
        self,
        instrument: str,
        candles: List[Candle],
        vwap: float,
        session_high: float,
        session_low: float,
        vix: float = 14.5
    ) -> DecisionRecord:
        if len(candles) < 20:
            return DecisionRecord(
                instrument=instrument,
                action=DecisionAction.NO_TRADE,
                raw_confidence=0.0,
                calibrated_probability=0.50,
                expected_value_r=0.0,
                regime=MarketRegime.LOW_VOL_CHOP,
                veto_reason="Insufficient historical bars for structural evaluation (< 20 candles)",
                rationale="Defaulting to NO_TRADE: warming up candle buffers."
            )

        current_candle = candles[-1]
        current_price = current_candle.close
        regime = self.regime_detector.classify(candles, vix)
        ema20 = sum(c.close for c in candles[-20:]) / 20.0
        atr = max(1.0, sum(c.high - c.low for c in candles[-14:]) / 14.0)

        pa = pattern_detector.analyze(candles, vwap=vwap, atr=atr)
        pattern_summary = ", ".join(pa.dominant_patterns[:3]) if pa.dominant_patterns else "None"
        base_features = {
            "vwap": round(vwap, 2),
            "atr": round(atr, 2),
            "ema20": round(ema20, 2),
            "pattern_bias": pa.net_bias,
            "bullish_pattern_score": pa.bullish_score,
            "bearish_pattern_score": pa.bearish_score,
            "patterns_detected": pattern_summary,
        }

        # 1. Filter: Never take trend breakout trades during LOW_VOL_CHOP
        if regime == MarketRegime.LOW_VOL_CHOP:
            return DecisionRecord(
                instrument=instrument,
                action=DecisionAction.NO_TRADE,
                raw_confidence=0.35,
                calibrated_probability=calibrator.calibrate(0.35),
                expected_value_r=-0.20,
                regime=regime,
                features=base_features,
                veto_reason="Unfavorable regime: Market is in low-volatility chop. Edge is zero.",
                rationale=f"Preserving capital in chop (Patterns seen: {pattern_summary})."
            )

        # 2. Strategy: VWAP Pullback / Continuation Trend Following + Pattern Confirmation
        is_bullish_pullback = (
            vwap > 0 and regime == MarketRegime.TRENDING_BULL and
            current_price > ema20 and
            current_price >= vwap - (atr * 0.25) and
            (current_price - vwap) <= (atr * 1.5)
        )

        is_bearish_pullback = (
            vwap > 0 and regime == MarketRegime.TRENDING_BEAR and
            current_price < ema20 and
            current_price <= vwap + (atr * 0.25) and
            (vwap - current_price) <= (atr * 1.5)
        )

        if is_bullish_pullback:
            if pa.bearish_score > pa.bullish_score + 0.12:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.NO_TRADE,
                    raw_confidence=0.45,
                    calibrated_probability=calibrator.calibrate(0.45),
                    expected_value_r=-0.05,
                    regime=regime,
                    features=base_features,
                    veto_reason=f"Conflicting bearish reversal patterns ({pattern_summary}) vetoed long entry.",
                    rationale=f"Vetoed bullish pullback due to opposing bearish structure: {pattern_summary}."
                )

            raw_conf = min(0.94, round(0.68 + min(0.20, pa.bullish_score), 4))
            cal_prob = calibrator.calibrate(raw_conf)
            struct_sl = pa.structural_stop_long
            default_sl = min(vwap - (atr * 0.4), current_candle.low - (atr * 0.25))
            stop_loss = round(max(default_sl - atr * 0.5, struct_sl) if (struct_sl and struct_sl < current_price) else default_sl, 2)
            risk = max(1.0, current_price - stop_loss)
            target = round(pa.structural_target_long if (pa.structural_target_long and pa.structural_target_long > current_price + risk * 1.5) else current_price + (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)

            if exp_r >= 0.10:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_LONG,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={**base_features, "stop_loss": stop_loss, "target": target},
                    rationale=f"Bullish VWAP Reclaim ({pattern_summary}): Holding above VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                )

        if is_bearish_pullback:
            if pa.bullish_score > pa.bearish_score + 0.12:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.NO_TRADE,
                    raw_confidence=0.45,
                    calibrated_probability=calibrator.calibrate(0.45),
                    expected_value_r=-0.05,
                    regime=regime,
                    features=base_features,
                    veto_reason=f"Conflicting bullish reversal patterns ({pattern_summary}) vetoed short entry.",
                    rationale=f"Vetoed bearish pullback due to opposing bullish structure: {pattern_summary}."
                )

            raw_conf = min(0.94, round(0.66 + min(0.20, pa.bearish_score), 4))
            cal_prob = calibrator.calibrate(raw_conf)
            struct_sl = pa.structural_stop_short
            default_sl = max(vwap + (atr * 0.4), current_candle.high + (atr * 0.25))
            stop_loss = round(min(default_sl + atr * 0.5, struct_sl) if (struct_sl and struct_sl > current_price) else default_sl, 2)
            risk = max(1.0, stop_loss - current_price)
            target = round(pa.structural_target_short if (pa.structural_target_short and pa.structural_target_short < current_price - risk * 1.5) else current_price - (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)

            if exp_r >= 0.10:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_SHORT,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={**base_features, "stop_loss": stop_loss, "target": target},
                    rationale=f"Bearish VWAP Rejection ({pattern_summary}): Below VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                )

        # 3. Strategy: High-Volatility Range Mean-Reversion toward VWAP
        if vwap > 0 and regime == MarketRegime.HIGH_VOL_RANGE:
            if vwap > 0 and (vwap - current_price) >= (atr * 0.5) and current_candle.close > current_candle.open:
                raw_conf = min(0.92, round(0.64 + min(0.20, pa.bullish_score), 4))
                cal_prob = calibrator.calibrate(raw_conf)
                stop_loss = round(current_candle.low - (atr * 0.5), 2)
                target = round(vwap, 2)
                exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)
                if target > current_price and exp_r >= 0.20:
                    return DecisionRecord(
                        instrument=instrument,
                        action=DecisionAction.ENTER_LONG,
                        raw_confidence=raw_conf,
                        calibrated_probability=cal_prob,
                        expected_value_r=exp_r,
                        regime=regime,
                        features={**base_features, "stop_loss": stop_loss, "target": target},
                        rationale=f"Range Mean-Reversion Long ({pattern_summary}): Oversold bounce toward VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                    )

            if vwap > 0 and (current_price - vwap) >= (atr * 0.5) and current_candle.close < current_candle.open:
                raw_conf = min(0.92, round(0.64 + min(0.20, pa.bearish_score), 4))
                cal_prob = calibrator.calibrate(raw_conf)
                stop_loss = round(current_candle.high + (atr * 0.5), 2)
                target = round(vwap, 2)
                exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)
                if target < current_price and exp_r >= 0.20:
                    return DecisionRecord(
                        instrument=instrument,
                        action=DecisionAction.ENTER_SHORT,
                        raw_confidence=raw_conf,
                        calibrated_probability=cal_prob,
                        expected_value_r=exp_r,
                        regime=regime,
                        features={**base_features, "stop_loss": stop_loss, "target": target},
                        rationale=f"Range Mean-Reversion Short ({pattern_summary}): Overbought fade toward VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                    )

        # 4. Strategy: High-Conviction Pattern & Price-Action Structural Entries
        if pa.net_bias == "BULLISH" and pa.bullish_score >= 0.13 and pa.bullish_score > pa.bearish_score + 0.06:
            raw_conf = min(0.92, round(0.66 + min(0.22, pa.bullish_score), 4))
            cal_prob = calibrator.calibrate(raw_conf)
            struct_sl = pa.structural_stop_long
            stop_loss = round(struct_sl if (struct_sl and 0 < current_price - struct_sl <= atr * 2.5) else current_candle.low - (atr * 0.5), 2)
            risk = max(1.0, current_price - stop_loss)
            target = round(pa.structural_target_long if (pa.structural_target_long and pa.structural_target_long > current_price + risk * 1.5) else current_price + (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)
            if exp_r >= 0.15:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_LONG,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={**base_features, "stop_loss": stop_loss, "target": target},
                    rationale=f"Pattern Confluence Long ({pattern_summary}): Bullish score {pa.bullish_score:.2f} with +{exp_r:.2f}R."
                )

        if pa.net_bias == "BEARISH" and pa.bearish_score >= 0.13 and pa.bearish_score > pa.bullish_score + 0.06:
            raw_conf = min(0.92, round(0.66 + min(0.22, pa.bearish_score), 4))
            cal_prob = calibrator.calibrate(raw_conf)
            struct_sl = pa.structural_stop_short
            stop_loss = round(struct_sl if (struct_sl and 0 < struct_sl - current_price <= atr * 2.5) else current_candle.high + (atr * 0.5), 2)
            risk = max(1.0, stop_loss - current_price)
            target = round(pa.structural_target_short if (pa.structural_target_short and pa.structural_target_short < current_price - risk * 1.5) else current_price - (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)
            if exp_r >= 0.15:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_SHORT,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={**base_features, "stop_loss": stop_loss, "target": target},
                    rationale=f"Pattern Confluence Short ({pattern_summary}): Bearish score {pa.bearish_score:.2f} with +{exp_r:.2f}R."
                )

        # Default fallback
        return DecisionRecord(
            instrument=instrument,
            action=DecisionAction.NO_TRADE,
            raw_confidence=0.45,
            calibrated_probability=calibrator.calibrate(0.45),
            expected_value_r=-0.10,
            regime=regime,
            features=base_features,
            veto_reason="No structural edge: Setup criteria not met.",
            rationale=f"NO TRADE: Conditions lack asymmetric R:R (Patterns seen: {pattern_summary})."
        )


arbiter = DecisionArbiter()
