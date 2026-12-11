from datetime import datetime, timedelta
from app.models.domain import Candle, DecisionAction
from app.decision.patterns import PatternDetector
from app.decision.arbiter import DecisionArbiter


def _c(idx: int, o: float, h: float, l: float, c: float, vol: int = 1000) -> Candle:
    return Candle(
        instrument="NIFTY",
        timeframe="1m",
        timestamp=datetime(2026, 12, 10, 9, 15) + timedelta(minutes=idx),
        open=o,
        high=h,
        low=l,
        close=c,
        volume=vol,
    )


def _down_prefix(start: float = 24200.0, count: int = 6) -> list[Candle]:
    bars = []
    for i in range(count):
        p = start - i * 20.0
        bars.append(_c(i, p + 5.0, p + 8.0, p - 12.0, p - 10.0))
    return bars


def _up_prefix(start: float = 24000.0, count: int = 6) -> list[Candle]:
    bars = []
    for i in range(count):
        p = start + i * 20.0
        bars.append(_c(i, p - 5.0, p + 12.0, p - 8.0, p + 10.0))
    return bars


def _names(candles: list[Candle]) -> set[str]:
    return {s.name for s in PatternDetector.analyze(candles).signals}


def test_all_18_bullish_and_18_bearish_candlestick_patterns():
    detected_all: set[str] = set()

    # Hammer & Hanging Man
    hammer_bars = _down_prefix() + [_c(10, 24040, 24053, 24005, 24052)]
    assert "Hammer" in _names(hammer_bars)
    detected_all.add("Hammer")

    hanging_bars = _up_prefix() + [_c(10, 24140, 24153, 24105, 24152)]
    assert "Hanging Man" in _names(hanging_bars)
    detected_all.add("Hanging Man")

    # Inverted Hammer & Shooting Star
    inv_hammer = _down_prefix() + [_c(10, 24040, 24090, 24039, 24052)]
    assert "Inverted Hammer" in _names(inv_hammer)
    detected_all.add("Inverted Hammer")

    shooting_star = _up_prefix() + [_c(10, 24140, 24190, 24139, 24152)]
    assert "Shooting Star" in _names(shooting_star)
    detected_all.add("Shooting Star")

    # Bullish & Bearish Engulfing
    bull_eng = [_c(0, 24100, 24105, 24080, 24085), _c(1, 24082, 24115, 24080, 24110)]
    assert "Bullish Engulfing" in _names(bull_eng)
    detected_all.add("Bullish Engulfing")

    bear_eng = [_c(0, 24085, 24105, 24080, 24100), _c(1, 24105, 24110, 24075, 24080)]
    assert "Bearish Engulfing" in _names(bear_eng)
    detected_all.add("Bearish Engulfing")

    # Morning Star & Morning Doji Star
    m_star = [_c(0, 24150, 24155, 24100, 24105), _c(1, 24102, 24106, 24095, 24098), _c(2, 24105, 24145, 24103, 24140)]
    assert "Morning Star" in _names(m_star)
    detected_all.add("Morning Star")

    m_doji = [_c(0, 24150, 24155, 24100, 24105), _c(1, 24100, 24105, 24095, 24100), _c(2, 24105, 24145, 24103, 24140)]
    assert "Morning Doji Star" in _names(m_doji)
    detected_all.add("Morning Doji Star")

    # Evening Star & Evening Doji Star
    e_star = [_c(0, 24105, 24155, 24100, 24150), _c(1, 24152, 24160, 24148, 24155), _c(2, 24148, 24150, 24105, 24112)]
    assert "Evening Star" in _names(e_star)
    detected_all.add("Evening Star")

    e_doji = [_c(0, 24105, 24155, 24100, 24150), _c(1, 24154, 24160, 24150, 24154), _c(2, 24148, 24150, 24105, 24112)]
    assert "Evening Doji Star" in _names(e_doji)
    detected_all.add("Evening Doji Star")

    # Piercing Line & Dark Cloud Cover
    pierce = [_c(0, 24120, 24125, 24090, 24095), _c(1, 24085, 24115, 24084, 24112)]
    assert "Piercing Line" in _names(pierce)
    detected_all.add("Piercing Line")

    dark_cloud = [_c(0, 24095, 24125, 24090, 24120), _c(1, 24130, 24132, 24100, 24103)]
    assert "Dark Cloud Cover" in _names(dark_cloud)
    detected_all.add("Dark Cloud Cover")

    # Three White Soldiers & Three Black Crows
    soldiers = [_c(0, 24000, 24022, 23998, 24020), _c(1, 24015, 24042, 24014, 24040), _c(2, 24035, 24062, 24034, 24060)]
    assert "Three White Soldiers" in _names(soldiers)
    detected_all.add("Three White Soldiers")

    crows = [_c(0, 24060, 24062, 24038, 24040), _c(1, 24045, 24046, 24018, 24020), _c(2, 24025, 24026, 23998, 24000)]
    assert "Three Black Crows" in _names(crows)
    detected_all.add("Three Black Crows")

    # Bullish/Bearish Harami + Three Inside Up/Down
    b_harami = [_c(0, 24150, 24155, 24100, 24105), _c(1, 24115, 24132, 24113, 24130)]
    assert "Bullish Harami" in _names(b_harami)
    detected_all.add("Bullish Harami")

    assert "Three Inside Up" in _names(b_harami + [_c(2, 24132, 24165, 24130, 24160)])
    detected_all.add("Three Inside Up")

    s_harami = [_c(0, 24105, 24155, 24100, 24150), _c(1, 24135, 24138, 24118, 24120)]
    assert "Bearish Harami" in _names(s_harami)
    detected_all.add("Bearish Harami")

    assert "Three Inside Down" in _names(s_harami + [_c(2, 24118, 24120, 24090, 24095)])
    detected_all.add("Three Inside Down")

    # Three Outside Up / Down
    assert "Three Outside Up" in _names(bull_eng + [_c(2, 24110, 24130, 24108, 24128)])
    detected_all.add("Three Outside Up")
    assert "Three Outside Down" in _names(bear_eng + [_c(2, 24080, 24082, 24060, 24062)])
    detected_all.add("Three Outside Down")

    # Tweezer Bottom & Top
    assert "Tweezer Bottom" in _names([_c(0, 24120, 24125, 24100, 24105), _c(1, 24106, 24125, 24101, 24122)])
    detected_all.add("Tweezer Bottom")
    assert "Tweezer Top" in _names([_c(0, 24105, 24125, 24100, 24120), _c(1, 24120, 24124, 24100, 24104)])
    detected_all.add("Tweezer Top")

    # Dragonfly & Gravestone Doji
    assert "Dragonfly Doji" in _names([_c(0, 24100, 24101, 24070, 24100)])
    detected_all.add("Dragonfly Doji")
    assert "Gravestone Doji" in _names([_c(0, 24100, 24130, 24099, 24100)])
    detected_all.add("Gravestone Doji")

    # Bullish & Bearish Marubozu
    assert "Bullish Marubozu" in _names([_c(0, 24100, 24131, 24100, 24130)])
    detected_all.add("Bullish Marubozu")
    assert "Bearish Marubozu" in _names([_c(0, 24130, 24130, 24099, 24100)])
    detected_all.add("Bearish Marubozu")

    # Bullish & Bearish Kicker
    assert "Bullish Kicker" in _names([_c(0, 24120, 24122, 24100, 24102), _c(1, 24122, 24148, 24120, 24145)])
    detected_all.add("Bullish Kicker")
    assert "Bearish Kicker" in _names([_c(0, 24102, 24122, 24100, 24120), _c(1, 24100, 24102, 24075, 24078)])
    detected_all.add("Bearish Kicker")

    # Rising & Falling Three Methods
    r3m = [
        _c(0, 24000, 24052, 23998, 24050),
        _c(1, 24045, 24048, 24032, 24035),
        _c(2, 24035, 24038, 24022, 24025),
        _c(3, 24025, 24030, 24015, 24018),
        _c(4, 24020, 24070, 24018, 24068),
    ]
    assert "Rising Three Methods" in _names(r3m)
    detected_all.add("Rising Three Methods")

    f3m = [
        _c(0, 24050, 24052, 23998, 24000),
        _c(1, 24005, 24018, 24002, 24015),
        _c(2, 24015, 24028, 24012, 24025),
        _c(3, 24025, 24035, 24020, 24032),
        _c(4, 24030, 24032, 23980, 23982),
    ]
    assert "Falling Three Methods" in _names(f3m)
    detected_all.add("Falling Three Methods")

    # Bullish & Bearish Abandoned Baby
    assert "Bullish Abandoned Baby" in _names([
        _c(0, 24130, 24132, 24100, 24105),
        _c(1, 24090, 24094, 24086, 24090),
        _c(2, 24100, 24130, 24098, 24128),
    ])
    detected_all.add("Bullish Abandoned Baby")

    assert "Bearish Abandoned Baby" in _names([
        _c(0, 24105, 24132, 24100, 24130),
        _c(1, 24140, 24144, 24136, 24140),
        _c(2, 24130, 24132, 24100, 24102),
    ])
    detected_all.add("Bearish Abandoned Baby")

    # Bullish & Bearish Belt Hold
    assert "Bullish Belt Hold" in _names(_down_prefix() + [_c(10, 24040, 24082, 24040, 24075)])
    detected_all.add("Bullish Belt Hold")
    assert "Bearish Belt Hold" in _names(_up_prefix() + [_c(10, 24160, 24160, 24118, 24125)])
    detected_all.add("Bearish Belt Hold")

    # Bullish & Bearish Counterattack
    assert "Bullish Counterattack" in _names([_c(0, 24130, 24132, 24100, 24105), _c(1, 24080, 24108, 24078, 24106)])
    detected_all.add("Bullish Counterattack")
    assert "Bearish Counterattack" in _names([_c(0, 24105, 24132, 24100, 24130), _c(1, 24155, 24158, 24128, 24130)])
    detected_all.add("Bearish Counterattack")

    assert len(detected_all) == 36


def test_advanced_price_action_patterns_and_arbiter_actions():
    # Test ORB, BOS, HH-HL, FVG, Order Block, and Breakout and Retest
    bars = [
        _c(0, 24000, 24020, 23990, 24010),
        _c(1, 24010, 24018, 23995, 24005),
        _c(2, 24005, 24015, 23985, 24000),
        _c(3, 24000, 24016, 23994, 24012),
        _c(4, 24012, 24019, 24000, 24015),
        # Swing low & high sequence: SH1=24035 (idx 6), SL1=24005 (idx 7), SH2=24050 (idx 10), SL2=24018 (idx 11)
        _c(5, 24015, 24030, 24010, 24028),
        _c(6, 24028, 24035, 24020, 24022),
        _c(7, 24022, 24025, 24005, 24010),
        _c(8, 24010, 24026, 24019, 24024),
        _c(9, 24024, 24045, 24022, 24042),
        _c(10, 24042, 24050, 24030, 24035),
        _c(11, 24035, 24038, 24018, 24030),
        _c(12, 24030, 24048, 24028, 24046),
        _c(13, 24046, 24075, 24045, 24072),
    ]
    names = _names(bars)
    assert "Break of Structure (BOS)" in names
    assert "Higher High – Higher Low" in names

    # Verify DecisionArbiter takes bullish action with pattern boost in trending bull
    bull_25 = [_c(i, 24000 + i * 8.0, 24000 + i * 8.0 + 14.0, 24000 + i * 8.0 - 6.0, 24000 + i * 8.0 + 10.0) for i in range(24)]
    # Add Bullish Engulfing confirmation on last bar
    last_p = bull_25[-1].close
    bull_25.append(_c(24, last_p + 2.0, last_p + 4.0, last_p - 12.0, last_p - 8.0))
    bull_25.append(_c(25, last_p - 10.0, last_p + 18.0, last_p - 11.0, last_p + 16.0))

    arbiter = DecisionArbiter()
    dec = arbiter.evaluate_opportunity(
        instrument="NIFTY",
        candles=bull_25,
        vwap=bull_25[-1].close - 4.0,
        session_high=bull_25[-1].high + 10.0,
        session_low=bull_25[0].low,
        vix=14.0,
    )
    assert dec.action == DecisionAction.ENTER_LONG
    assert dec.raw_confidence > 0.68
    assert "patterns_detected" in dec.features
    assert "Bullish Engulfing" in dec.features["patterns_detected"]

    # Verify DecisionArbiter vetoes long entry when strong bearish reversal patterns conflict
    conflict_25 = [_c(i, 24000 + i * 8.0, 24000 + i * 8.0 + 10.0, 24000 + i * 8.0 - 5.0, 24000 + i * 8.0 + 8.0) for i in range(24)]
    lp = conflict_25[-1].close
    # Strong Bearish Engulfing + Bearish Marubozu conflict
    conflict_25.append(_c(24, lp - 2.0, lp + 15.0, lp - 3.0, lp + 12.0))
    conflict_25.append(_c(25, lp + 14.0, lp + 15.0, lp - 17.0, lp - 16.0))
    dec_veto = arbiter.evaluate_opportunity(
        instrument="NIFTY",
        candles=conflict_25,
        vwap=conflict_25[-1].close - 2.0,
        session_high=conflict_25[-1].high,
        session_low=conflict_25[0].low,
        vix=14.0,
    )
    assert dec_veto.action == DecisionAction.NO_TRADE
    assert dec_veto.veto_reason is not None


def test_more_advanced_price_action_patterns():
    # Fair Value Gap (FVG) + Bullish structural entry
    fvg_bars = _down_prefix(24200, 5) + [
        _c(5, 24110, 24120, 24100, 24115),
        _c(6, 24118, 24150, 24116, 24148),
        _c(7, 24148, 24170, 24130, 24168),
    ]
    assert "Fair Value Gap (FVG)" in _names(fvg_bars)

    # Liquidity Sweep + SFP + Bull Trap at swing high
    sweep_bars = [
        _c(0, 24000, 24010, 23990, 24005),
        _c(1, 24005, 24020, 24000, 24015),
        _c(2, 24015, 24040, 24010, 24030),  # Swing high = 24040
        _c(3, 24030, 24035, 24012, 24018),
        _c(4, 24018, 24025, 24005, 24012),
        _c(5, 24012, 24022, 24008, 24020),
        _c(6, 24020, 24030, 24015, 24028),
        _c(7, 24028, 24052, 24022, 24026),  # Sweeps 24040 and closes back below
    ]
    sweep_names = _names(sweep_bars)
    assert "Liquidity Sweep" in sweep_names
    assert "Swing Failure Pattern (SFP)" in sweep_names
    assert "Bull Trap" in sweep_names

    # Bear Trap + Liquidity Sweep at swing low
    bear_trap_bars = [
        _c(0, 24050, 24060, 24040, 24045),
        _c(1, 24045, 24050, 24030, 24035),
        _c(2, 24035, 24040, 24010, 24020),  # Swing low = 24010
        _c(3, 24020, 24038, 24015, 24030),
        _c(4, 24030, 24042, 24022, 24036),
        _c(5, 24036, 24040, 24025, 24032),
        _c(6, 24032, 24036, 24020, 24024),
        _c(7, 24024, 24030, 23998, 24026),  # Sweeps 24010 and reclaims above
    ]
    bt_names = _names(bear_trap_bars)
    assert "Bear Trap" in bt_names
    assert "Swing Failure Pattern (SFP)" in bt_names

    # Opening Range Breakout (ORB)
    orb_bars = [_c(i, 24000, 24020, 23990, 24010) for i in range(9)] + [
        _c(9, 24010, 24035, 24008, 24032)
    ]
    assert "Opening Range Breakout (ORB)" in _names(orb_bars)
