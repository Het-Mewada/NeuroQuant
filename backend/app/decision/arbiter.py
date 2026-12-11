from datetime import datetime
from typing import List, Optional, Tuple
from app.models.domain import Candle, DecisionAction, DecisionRecord
from app.decision.regime import MarketRegime, RegimeDetector
from app.decision.calibration import calibrator


class DecisionArbiter:
    """
    Evaluates market structure, regime, and indicator alignment.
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

        # 1. Compute structural indicators (no blind LOW_VOL_CHOP theta veto)
        ema20 = sum(c.close for c in candles[-20:]) / 20.0
        atr = max(1.0, sum(c.high - c.low for c in candles[-14:]) / 14.0)
        prev_candle = candles[-2]

        # 2. Strategy: VWAP Pullback / Momentum Continuation (works in Trending and quiet directional markets)
        is_bullish_setup = (
            (regime == MarketRegime.TRENDING_BULL or (regime == MarketRegime.LOW_VOL_CHOP and current_price >= prev_candle.close)) and
            current_price > ema20 and
            current_price >= vwap - (atr * 0.35) and
            (current_price - vwap) <= (atr * 2.0)
        )

        is_bearish_setup = (
            (regime == MarketRegime.TRENDING_BEAR or (regime == MarketRegime.LOW_VOL_CHOP and current_price <= prev_candle.close)) and
            current_price < ema20 and
            current_price <= vwap + (atr * 0.35) and
            (vwap - current_price) <= (atr * 2.0)
        )

        if is_bullish_setup:
            raw_conf = 0.70 if regime == MarketRegime.TRENDING_BULL else 0.65
            cal_prob = calibrator.calibrate(raw_conf)
            stop_loss = round(min(vwap - (atr * 0.4), current_candle.low - (atr * 0.25)), 2)
            risk = max(1.0, current_price - stop_loss)
            target = round(current_price + (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)

            if exp_r >= 0.08:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_LONG,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={
                        "vwap": vwap,
                        "atr": round(atr, 2),
                        "ema20": round(ema20, 2),
                        "stop_loss": stop_loss,
                        "target": target
                    },
                    rationale=f"Bullish VWAP Continuation: Price holding above EMA20 & VWAP ({vwap:.2f}) with expected value +{exp_r:.2f}R."
                )

        if is_bearish_setup:
            raw_conf = 0.68 if regime == MarketRegime.TRENDING_BEAR else 0.64
            cal_prob = calibrator.calibrate(raw_conf)
            stop_loss = round(max(vwap + (atr * 0.4), current_candle.high + (atr * 0.25)), 2)
            risk = max(1.0, stop_loss - current_price)
            target = round(current_price - (risk * 2.0), 2)
            exp_r = calibrator.calculate_net_expectancy(cal_prob, current_price, target, stop_loss)

            if exp_r >= 0.08:
                return DecisionRecord(
                    instrument=instrument,
                    action=DecisionAction.ENTER_SHORT,
                    raw_confidence=raw_conf,
                    calibrated_probability=cal_prob,
                    expected_value_r=exp_r,
                    regime=regime,
                    features={
                        "vwap": vwap,
                        "atr": round(atr, 2),
                        "ema20": round(ema20, 2),
                        "stop_loss": stop_loss,
                        "target": target
                    },
                    rationale=f"Bearish VWAP Continuation: Price holding below EMA20 & VWAP ({vwap:.2f}) with expected value +{exp_r:.2f}R."
                )

        # 3. Strategy: Range / Chop Mean-Reversion Scalp toward VWAP (fast exit minimizes theta impact)
        if regime in (MarketRegime.HIGH_VOL_RANGE, MarketRegime.LOW_VOL_CHOP):
            if (vwap - current_price) >= (atr * 0.35) and current_candle.close >= current_candle.open:
                raw_conf = 0.66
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
                        features={
                            "vwap": vwap,
                            "atr": round(atr, 2),
                            "ema20": round(ema20, 2),
                            "stop_loss": stop_loss,
                            "target": target
                        },
                        rationale=f"Mean-Reversion Scalp Long: Reclaiming toward VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                    )

            if (current_price - vwap) >= (atr * 0.35) and current_candle.close <= current_candle.open:
                raw_conf = 0.66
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
                        features={
                            "vwap": vwap,
                            "atr": round(atr, 2),
                            "ema20": round(ema20, 2),
                            "stop_loss": stop_loss,
                            "target": target
                        },
                        rationale=f"Mean-Reversion Scalp Short: Fading toward VWAP ({vwap:.2f}) with +{exp_r:.2f}R."
                    )

        # Default fallback
        return DecisionRecord(
            instrument=instrument,
            action=DecisionAction.NO_TRADE,
            raw_confidence=0.45,
            calibrated_probability=calibrator.calibrate(0.45),
            expected_value_r=-0.10,
            regime=regime,
            veto_reason="No structural edge: Setup criteria not met.",
            rationale="NO TRADE: Conditions lack asymmetric reward-to-risk."
        )


arbiter = DecisionArbiter()
