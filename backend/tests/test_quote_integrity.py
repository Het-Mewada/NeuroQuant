import gzip
import json
from datetime import datetime, timedelta

import httpx
import pytest

from app.core.config import settings
from app.core.state_machine import MarketLifecycleManager, MarketState
from app.data.live_feed import IST, LiveMarketDataFeed, executable
from app.main import app
from app.replay import replay


@pytest.mark.asyncio
async def test_exchange_chain_uses_actual_expiry_book_and_exchange_time(monkeypatch):
    monkeypatch.setattr(settings, "DATA_PROVIDER", "mock")
    now = datetime.now(IST).replace(microsecond=0)
    expiry = now + timedelta(days=5)
    expiry_text = expiry.date().isoformat()
    master = [{"underlying_symbol": "NIFTY", "instrument_type": "CE", "expiry": int(expiry.timestamp()*1000),
               "lot_size": 65, "strike_price": 25000, "instrument_key": "NSE_FO|1"}]
    record = {"strikePrice": 25000, "expiryDates": expiry.strftime("%d-%b-%Y"), "CE": {
        "expiryDate": expiry.strftime("%d-%m-%Y"), "lastPrice": 150, "buyPrice1": 149, "sellPrice1": 151,
        "buyQuantity1": 130, "sellQuantity1": 65}, "PE": {"lastPrice": 0}}
    def handler(request):
        if request.url.path.endswith(".gz"):
            return httpx.Response(200, content=gzip.compress(json.dumps(master).encode()))
        return httpx.Response(200, json={"records": {"timestamp": now.strftime("%d-%b-%Y %H:%M:%S"), "data": [record]}})
    feed = LiveMarketDataFeed()
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        quotes = await feed._fetch_chain(client, "NIFTY", None, None)
    q, = quotes
    assert q.symbol == f"NIFTY_{expiry_text}_25000_CE"
    assert (q.lot_size, q.bid, q.ask, q.bid_qty, q.ask_qty) == (65, 149, 151, 130, 65)
    assert q.quoted_at == now and executable(q, now)
    assert not executable(q, now + timedelta(minutes=5))
    assert await feed.quote("NIFTY", "NIFTY_25000_CE") is None


def test_exchange_open_does_not_override_square_off(monkeypatch):
    clock = MarketLifecycleManager()
    stamp = datetime(2026, 12, 11, 15, 19, tzinfo=IST)
    monkeypatch.setattr(clock, "get_current_ist_time", lambda: stamp)
    monkeypatch.setattr(clock, "check_live_nse_exchange_open", lambda: True)
    assert clock.determine_state() == MarketState.SQUARE_OFF
    assert not clock.can_open_new_position()[0]
    stamp = stamp.replace(hour=11)
    monkeypatch.setattr(clock, "check_live_nse_exchange_open", lambda: None)
    assert not clock.can_open_new_position()[0]
    assert not clock.should_force_exit_intraday()


@pytest.mark.asyncio
async def test_workspace_requires_operator_and_issues_same_origin_cookie(monkeypatch):
    monkeypatch.setattr(settings, "OPERATOR_PASSWORD", "test-fixture-password")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://desk.test") as client:
        assert (await client.get("/api/v1/settings")).status_code == 401
        login = await client.post("/auth/session", json={"password": "test-fixture-password"})
        assert login.status_code == 200 and "HttpOnly" in login.headers["set-cookie"]
        assert (await client.get("/api/v1/settings")).status_code == 200
        assert (await client.delete("/auth/session")).status_code == 200
        assert (await client.get("/api/v1/settings")).status_code == 401


@pytest.mark.asyncio
async def test_replay_uses_historical_clock_and_rejects_future_quotes():
    event = {"instrument": "NIFTY", "timestamp": "2026-12-11T10:30:00+05:30", "ltp": 25000, "vix": 14, "options": []}
    result = await replay([json.dumps(event), json.dumps({**event, "timestamp": "2026-12-11T10:31:00+05:30"})])
    assert result["decisions"] == {"NO_TRADE": 1}
    assert result["closed_trades"] == 0 and result["win_rate_pct"] is None
    quote = {"symbol": "NIFTY_2026-12-15_25000_CE", "underlying": "NIFTY", "strike": 25000, "expiry": "2026-12-15",
             "option_type": "OPTION_CE", "lot_size": 65, "quoted_at": "2026-12-11T11:00:00+05:30"}
    with pytest.raises(ValueError, match="at or before"):
        await replay([json.dumps({**event, "options": [quote]})])

@pytest.mark.asyncio
async def test_replay_entries_and_settlement_use_recorded_option_book():
    start = datetime(2026, 12, 11, 10, 0, tzinfo=IST)
    events = []
    for minute in range(23):
        spot = 25000 + minute * 5
        for second, offset in ((0, -2), (15, -20), (35, 20), (55, 0)):
            stamp = (start + timedelta(minutes=minute, seconds=second)).isoformat()
            premium = 165 if minute == 22 else 100
            q = {"symbol": "NIFTY_2026-12-15_25100_CE", "underlying": "NIFTY", "strike": 25100, "expiry": "2026-12-15",
                 "option_type": "OPTION_CE", "lot_size": 65, "delta": 0.5, "ltp": premium, "bid": premium - 0.1,
                 "ask": premium + 0.1, "bid_qty": 1300, "ask_qty": 1300, "quoted_at": stamp}
            events.append(json.dumps({"instrument": "NIFTY", "timestamp": stamp, "ltp": spot + offset,
                "volume": 10000 if minute >= 18 else 10, "vix": 14, "options": [q]}))
    result = await replay(events)
    assert result["closed_trades"] > 0 and result["realized_pnl"] > 0
    assert result == await replay(events)
    for sizing, exits, trail in (("kelly", "book", True), ("fixed", "last", True), ("fixed", "book", False)):
        variant = await replay(events, sizing, exits, trail)
        assert variant["decisions"] == result["decisions"]
        assert variant["closed_trade_fees"] > 0
        assert variant["entry_outcomes"]["FILLED"] == variant["closed_trades"] + variant["open_trades"]

@pytest.mark.asyncio
async def test_upstox_maps_full_quote_by_instrument_key(monkeypatch):
    monkeypatch.setattr(settings, "DATA_PROVIDER", "upstox")
    monkeypatch.setattr(settings, "UPSTOX_ACCESS_TOKEN", "test-token")
    now = datetime.now(IST)
    expiry = (now + timedelta(days=3)).date().isoformat()
    feed = LiveMarketDataFeed()
    feed.catalog_day = now.date()
    key = ("BANKNIFTY", expiry, 64000.0, "PE")
    feed.catalog[key] = {"instrument_key": "NSE_FO|123", "lot_size": 30}
    symbol = f"BANKNIFTY_{expiry}_64000_PE"
    def handler(request):
        assert request.headers["Authorization"] == "Bearer test-token"
        assert request.url.params["instrument_key"] == "NSE_FO|123"
        return httpx.Response(200, json={"data": {"NSE_FO:EXAMPLE": {
            "instrument_token": "NSE_FO|123", "timestamp": now.isoformat(), "last_price": 202,
            "depth": {"buy": [{"price": 200, "quantity": 60}], "sell": [{"price": 203, "quantity": 90}]}}}})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        q, = await feed._fetch_chain(client, "BANKNIFTY", expiry, symbol)
    assert (q.symbol, q.source, q.bid, q.ask, q.lot_size) == (symbol, "Upstox", 200, 203, 30)
    assert executable(q, now)


@pytest.mark.asyncio
async def test_emergency_stop_keeps_unpriced_positions_open(isolated_session, monkeypatch):
    from app.api.routes import emergency_stop_engine, EmergencyStopRequest
    from app.core.engine_state import engine_state, CONTROL_KEY
    from app.models.database import PositionDB, RuntimeConfigDB
    from app.data.live_feed import live_feed
    for name in ("entries_paused", "emergency_stopped", "flatten_pending"):
        monkeypatch.setattr(engine_state, name, False)
    async def no_quote(*args):
        return None
    monkeypatch.setattr(live_feed, "quote", no_quote)
    pos = PositionDB(id="legacy", account_id="default_user", instrument="NIFTY_25000_CE", underlying="NIFTY",
        direction="LONG", quantity=65, entry_price=150, current_price=150, stop_loss=140, take_profit=180,
        capital_allocated=9750, status="OPEN")
    isolated_session.add(pos)
    await isolated_session.commit()
    result = await emergency_stop_engine(EmergencyStopRequest(), isolated_session)
    assert result["flattened_positions"] == 0 and result["unresolved_positions"] == ["legacy"]
    controls = json.loads((await isolated_session.get(RuntimeConfigDB, CONTROL_KEY)).value)
    assert controls["flatten_pending"] and controls["entries_paused"]
    assert (await isolated_session.get(PositionDB, "legacy")).status == "OPEN"
