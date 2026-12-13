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

        prev_candle = candles[-2]

        # 1. Strategy: VWAP Pullback / Momentum Continuation + Pattern Confirmation (works in Trending and quiet directional markets)
        is_bullish_setup = (
            vwap > 0 and
            (regime == MarketRegime.TRENDING_BULL or (regime == MarketRegime.LOW_VOL_CHOP and current_price >= prev_candle.close)) and
            current_price > ema20 and
            current_price >= vwap - (atr * 0.35) and
            (current_price - vwap) <= (atr * 2.0)
        )

        is_bearish_setup = (
            vwap > 0 and
            (regime == MarketRegime.TRENDING_BEAR or (regime == MarketRegime.LOW_VOL_CHOP and current_price <= prev_candle.close)) and
            current_price < ema20 and
            current_price <= vwap + (atr * 0.35) and
            (vwap - current_price) <= (atr * 2.0)
        )

        if is_bullish_setup:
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

            base_conf = 0.70 if regime == MarketRegime.TRENDING_BULL else 0.65
            raw_conf = min(0.94, round(base_conf + min(0.20, pa.bullish_score), 4))
            cal_prob = calibrator.calibrate(raw_conf)
            struct_sl = pa.structural_stop_long
            default_sl = min(vwap - (atr * 0.4), current_candle.low - (atr * 0.25))
            stop_loss = round(max(default_sl - atr * 0.5, struct_sl) if (struct_sl and struct_sl < current_price) else default_sl, 2)
            risk = max(1.0, current_price - stop_loss)
            target = round(pa.structural_target_long if (pa.structural_target_long and pa.structural_target_long > current_price + risk * 1.5) else current_price + (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)

            if exp_r >= 0.08:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_LONG,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={**base_features, "stop_loss": stop_loss, "target": target},
                    rationale=f"Bullish VWAP Continuation ({pattern_summary}): Holding above EMA20 & VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                )

        if is_bearish_setup:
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

            base_conf = 0.68 if regime == MarketRegime.TRENDING_BEAR else 0.64
            raw_conf = min(0.94, round(base_conf + min(0.20, pa.bearish_score), 4))
            cal_prob = calibrator.calibrate(raw_conf)
            struct_sl = pa.structural_stop_short
            default_sl = max(vwap + (atr * 0.4), current_candle.high + (atr * 0.25))
            stop_loss = round(min(default_sl + atr * 0.5, struct_sl) if (struct_sl and struct_sl > current_price) else default_sl, 2)
            risk = max(1.0, stop_loss - current_price)
            target = round(pa.structural_target_short if (pa.structural_target_short and pa.structural_target_short < current_price - risk * 1.5) else current_price - (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)

            if exp_r >= 0.08:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_SHORT,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={**base_features, "stop_loss": stop_loss, "target": target},
                    rationale=f"Bearish VWAP Continuation ({pattern_summary}): Below EMA20 & VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                )

        # 2. Strategy: Range / Chop Mean-Reversion Scalp toward VWAP
        if vwap > 0 and regime in (MarketRegime.HIGH_VOL_RANGE, MarketRegime.LOW_VOL_CHOP):
            if (vwap - current_price) >= (atr * 0.35) and current_candle.close >= current_candle.open:
                raw_conf = min(0.92, round(0.66 + min(0.20, pa.bullish_score), 4))
                cal_prob = calibrator.calibrate(raw_conf)
                stop_loss = round(current_candle.low - (atr * 0.5), 2)
                risk = max(1.0, current_price - stop_loss)
                target = round(max(vwap, current_price + risk * 1.6), 2)
                exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)
                if target > current_price and exp_r >= 0.08:
                    return DecisionRecord(
                        instrument=instrument,
                        action=DecisionAction.ENTER_LONG,
                        raw_confidence=raw_conf,
                        calibrated_probability=cal_prob,
                        expected_value_r=exp_r,
                        regime=regime,
                        features={**base_features, "stop_loss": stop_loss, "target": target},
                        rationale=f"Mean-Reversion Scalp Long ({pattern_summary}): Reclaiming toward VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                    )

            if (current_price - vwap) >= (atr * 0.35) and current_candle.close <= current_candle.open:
                raw_conf = min(0.92, round(0.66 + min(0.20, pa.bearish_score), 4))
                cal_prob = calibrator.calibrate(raw_conf)
                stop_loss = round(current_candle.high + (atr * 0.5), 2)
                risk = max(1.0, stop_loss - current_price)
                target = round(min(vwap, current_price - risk * 1.6), 2)
                exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)
                if target < current_price and exp_r >= 0.08:
                    return DecisionRecord(
                        instrument=instrument,
                        action=DecisionAction.ENTER_SHORT,
                        raw_confidence=raw_conf,
                        calibrated_probability=cal_prob,
                        expected_value_r=exp_r,
                        regime=regime,
                        features={**base_features, "stop_loss": stop_loss, "target": target},
                        rationale=f"Mean-Reversion Scalp Short ({pattern_summary}): Fading toward VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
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
