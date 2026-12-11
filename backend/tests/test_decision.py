from datetime import datetime, timedelta
from app.models.domain import Candle, DecisionAction, Tick
from app.decision.regime import MarketRegime, RegimeDetector
from app.decision.arbiter import DecisionArbiter
from app.data.aggregator import CandleAggregator


def _make_candles(prices: list[float], spread: float = 10.0) -> list[Candle]:
    base_time = datetime(2026, 12, 10, 9, 15)
    candles = []
    for i, p in enumerate(prices):
        candles.append(
            Candle(
                instrument="NIFTY",
                timeframe="1m",
                timestamp=base_time + timedelta(minutes=i),
                open=p - 2.0,
                high=p + spread,
                low=p - spread,
                close=p,
                volume=1000,
                open_interest=50000,
            )
        )
    return candles


def test_regime_detects_trending_bull_and_bear():
    bull_prices = [24000.0 + i * 5.0 for i in range(25)]
    assert RegimeDetector.classify(_make_candles(bull_prices), current_vix=14.0) == MarketRegime.TRENDING_BULL

    bear_prices = [24000.0 - i * 5.0 for i in range(25)]
    assert RegimeDetector.classify(_make_candles(bear_prices), current_vix=14.0) == MarketRegime.TRENDING_BEAR


def test_arbiter_takes_bullish_and_bearish_trades():
    arbiter = DecisionArbiter()
    bull_prices = [24000.0 + i * 5.0 for i in range(25)]
    bull_candles = _make_candles(bull_prices, spread=20.0)
    decision = arbiter.evaluate_opportunity(
        instrument="NIFTY",
        candles=bull_candles,
        vwap=bull_prices[-1] - 5.0,
        session_high=bull_prices[-1] + 20.0,
        session_low=bull_prices[0] - 20.0,
        vix=14.0,
    )
    assert decision.action == DecisionAction.ENTER_LONG
    assert decision.expected_value_r >= 0.20

    bear_prices = [24000.0 - i * 5.0 for i in range(25)]
    bear_candles = _make_candles(bear_prices, spread=20.0)
    decision_short = arbiter.evaluate_opportunity(
        instrument="BANKNIFTY",
        candles=bear_candles,
        vwap=bear_prices[-1] + 5.0,
        session_high=bear_prices[0] + 20.0,
        session_low=bear_prices[-1] - 20.0,
        vix=14.0,
    )
    assert decision_short.action == DecisionAction.ENTER_SHORT
    assert decision_short.expected_value_r >= 0.20


def test_aggregator_stores_candle_history():
    agg = CandleAggregator(timeframe_minutes=1)
    t0 = datetime(2026, 12, 10, 9, 15, 10)
    for i in range(5):
        agg.process_tick(
            Tick(
                instrument="NIFTY",
                ltp=24000.0 + i * 10.0,
                bid=23999.0,
                ask=24001.0,
                volume=100,
                open_interest=1000,
                timestamp=t0 + timedelta(minutes=i),
            )
        )
    history = agg.get_history("NIFTY", limit=10)
    assert len(history) == 4
    assert history[0].close == 24000.0
    assert history[-1].close == 24030.0


def test_arbiter_trades_valid_setups_during_low_vol_chop():
    arbiter = DecisionArbiter()
    # Flat/low-vol market with gentle bullish push above EMA20 & VWAP (no theta veto)
    flat_prices = [24000.0] * 20 + [24000.5, 24001.0, 24001.5, 24002.0, 24003.0]
    candles = _make_candles(flat_prices, spread=4.0)
    decision = arbiter.evaluate_opportunity(
        instrument="NIFTY",
        candles=candles,
        vwap=24001.5,
        session_high=24007.0,
        session_low=23996.0,
        vix=11.5,
    )
    assert decision.action == DecisionAction.ENTER_LONG
    assert decision.expected_value_r >= 0.08

