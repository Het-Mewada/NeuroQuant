from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from datetime import timezone
from typing import Dict, List, Optional
from app.models.domain import Tick, Candle


class CandleAggregator:
    """
    Constructs accurate time-bucketed OHLCV candles from raw incoming tick streams.
    Tracks session high/low and calculates volume-weighted average price (VWAP).
    """

    def __init__(self, timeframe_minutes: int = 1):
        self.session_days = {}
        self.timeframe_minutes = timeframe_minutes
        self.current_candles: Dict[str, Candle] = {}
        self.candle_history: Dict[str, List[Candle]] = {}
        self.session_highs: Dict[str, float] = {}
        self.session_lows: Dict[str, float] = {}
        self.vwap_cum_pv: Dict[str, float] = {}
        self.vwap_cum_vol: Dict[str, int] = {}

    def get_candle_bucket_time(self, tick_time: datetime) -> datetime:
        minute = (tick_time.minute // self.timeframe_minutes) * self.timeframe_minutes
        return tick_time.replace(minute=minute, second=0, microsecond=0)

    def process_tick(self, tick: Tick) -> Optional[Candle]:
        """
        Updates running candle with incoming tick.
        If a new candle boundary is crossed, returns the completed previous candle.
        """
        inst = tick.instrument
        stamp = tick.timestamp if tick.timestamp.tzinfo else tick.timestamp.replace(tzinfo=timezone.utc)
        day = stamp.astimezone(ZoneInfo("Asia/Kolkata")).date()
        if self.session_days.get(inst) != day:
            self.session_days[inst] = day
            for mapping in (self.current_candles, self.candle_history, self.session_highs, self.session_lows,
                            self.vwap_cum_pv, self.vwap_cum_vol):
                mapping.pop(inst, None)
        bucket_time = self.get_candle_bucket_time(tick.timestamp)

        # Track session statistics
        if inst not in self.session_highs or tick.ltp > self.session_highs[inst]:
            self.session_highs[inst] = tick.ltp
        if inst not in self.session_lows or tick.ltp < self.session_lows[inst]:
            self.session_lows[inst] = tick.ltp

        # Track intraday VWAP
        vol = max(0, tick.volume)
        self.vwap_cum_pv[inst] = self.vwap_cum_pv.get(inst, 0.0) + (tick.ltp * vol)
        self.vwap_cum_vol[inst] = self.vwap_cum_vol.get(inst, 0) + vol

        completed_candle = None

        if inst not in self.current_candles:
            # First tick for instrument
            self.current_candles[inst] = Candle(
                instrument=inst,
                timeframe=f"{self.timeframe_minutes}m",
                timestamp=bucket_time,
                open=tick.ltp,
                high=tick.ltp,
                low=tick.ltp,
                close=tick.ltp,
                volume=tick.volume,
                open_interest=tick.open_interest
            )
        else:
            current = self.current_candles[inst]
            if bucket_time > current.timestamp:
                # Candle completed!
                completed_candle = current
                history = self.candle_history.setdefault(inst, [])
                history.append(completed_candle)
                if len(history) > 200:
                    history.pop(0)
                # Start new candle
                self.current_candles[inst] = Candle(
                    instrument=inst,
                    timeframe=f"{self.timeframe_minutes}m",
                    timestamp=bucket_time,
                    open=tick.ltp,
                    high=tick.ltp,
                    low=tick.ltp,
                    close=tick.ltp,
                    volume=tick.volume,
                    open_interest=tick.open_interest
                )
            else:
                # Update current active candle
                current.high = max(current.high, tick.ltp)
                current.low = min(current.low, tick.ltp)
                current.close = tick.ltp
                current.volume += tick.volume
                current.open_interest = tick.open_interest

        return completed_candle

    def get_session_vwap(self, instrument: str) -> float:
        vol = self.vwap_cum_vol.get(instrument, 0)
        if vol <= 0:
            return 0.0
        return round(self.vwap_cum_pv.get(instrument, 0.0) / vol, 2)

    def get_history(self, instrument: str, limit: int = 50) -> List[Candle]:
        return self.candle_history.get(instrument, [])[-limit:]

    def seed_history(self, instrument: str, candles: List[Candle]) -> int:
        """
        Pre-loads historical candles on startup so strategy evaluation works immediately.
        """
        if not candles:
            return 0

        trimmed = candles[-200:]
        self.candle_history[instrument] = list(trimmed)
        last_ts = trimmed[-1].timestamp
        last_stamp = last_ts if last_ts.tzinfo else last_ts.replace(tzinfo=timezone.utc)
        self.session_days[instrument] = last_stamp.astimezone(ZoneInfo("Asia/Kolkata")).date()

        # Seed session high/low and VWAP from historical bars if not already initialized
        if instrument not in self.session_highs:
            self.session_highs[instrument] = max(c.high for c in trimmed)
        if instrument not in self.session_lows:
            self.session_lows[instrument] = min(c.low for c in trimmed)
        if self.vwap_cum_vol.get(instrument, 0) <= 0:
            cum_pv = 0.0
            cum_vol = 0
            for c in trimmed:
                typical_price = (c.high + c.low + c.close) / 3.0
                vol = max(1, c.volume)
                cum_pv += typical_price * vol
                cum_vol += vol
            self.vwap_cum_pv[instrument] = cum_pv
            self.vwap_cum_vol[instrument] = cum_vol

        return len(trimmed)
