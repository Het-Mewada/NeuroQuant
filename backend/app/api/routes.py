from app.core.clock import utc_now
import json
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Literal
import asyncio
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, HTTPException, Query
from typing import Annotated
from sqlalchemy import select, desc, update
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.engine_state import engine_state, persist_controls
from app.risk.equity import equity_metrics
from app.core.state_machine import market_lifecycle
from app.data.live_feed import live_feed, fresh
from app.decision.calibration import calibrator
from app.decision.patterns import pattern_detector
from app.models.domain import Candle
from app.execution.ledger import DoubleEntryLedger
from app.execution.paper_engine import PaperExecutionEngine
from app.execution.position_manager import PositionManager
from app.memory.vector_store import vector_store
from app.models.database import (
    AsyncSessionLocal,
    AccountDB,
    PositionDB,
    OrderDB,
    DecisionDB, SignalOutcomeDB,
    LedgerTransactionDB,
    CounterfactualDB,
    EquitySnapshotDB,
    PostMortemDB,
    RuntimeConfigDB,
)
from app.models.domain import Order, OrderSide, OrderType, PositionStatus
from app.risk.engine import RiskEngineGate

router = APIRouter(prefix="/api/v1")


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


def workspace_records(rows):
    records = []
    for row in rows:
        record = {column.key: getattr(row, column.key) for column in row.__table__.columns}
        for key, value in record.items():
            if isinstance(value, datetime) and value.tzinfo is None:
                record[key] = value.replace(tzinfo=timezone.utc)
        records.append(record)
    return records


class CapitalActionRequest(BaseModel):
    amount: float = Field(gt=0, allow_inf_nan=False, multiple_of=0.01)
    idempotency_key: str | None = Field(default=None, max_length=64)
    account_id: Literal["default_user"] = "default_user"


class ManualExitRequest(BaseModel):
    account_id: Literal["default_user"] = "default_user"


class EmergencyStopRequest(BaseModel):
    flatten: bool = True
    account_id: Literal["default_user"] = "default_user"


class PaperOrderRequest(BaseModel):
    underlying: str = "NIFTY"
    instrument: str
    side: Literal["BUY", "SELL"] = "BUY"
    quantity: int = Field(gt=0)
    price: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    request_id: str | None = Field(default=None, min_length=1, max_length=36)
    stop_loss: float = Field(gt=0, allow_inf_nan=False)
    take_profit: float = Field(gt=0, allow_inf_nan=False)
    account_id: Literal["default_user"] = "default_user"


class RiskConfigUpdate(BaseModel):
    max_daily_loss_pct: Optional[float] = Field(default=None, ge=0.5, le=20)
    max_trade_risk_pct: Optional[float] = Field(default=None, ge=0.25, le=10)
    max_portfolio_drawdown_pct: Optional[float] = Field(default=None, ge=1, le=25)
    max_concurrent_positions: Optional[int] = Field(default=None, ge=1, le=10)
    min_reward_risk_ratio: Optional[float] = Field(default=None, ge=1, le=5)


class SettingsUpdate(BaseModel):
    data_provider: Optional[str] = None
    slippage_bps: Optional[float] = Field(default=None, ge=0, le=100)
    brokerage_per_order: Optional[float] = Field(default=None, ge=0, le=200)
    telegram_enabled: Optional[bool] = None
    lot_size_nifty: Optional[int] = Field(default=None, ge=1, le=500)
    lot_size_banknifty: Optional[int] = Field(default=None, ge=1, le=500)


@router.get("/summary")
async def get_account_summary(db: AsyncSession = Depends(get_db)):
    ledger = DoubleEntryLedger(db)
    account = await ledger.get_or_create_account("default_user")

    pos_res = await db.execute(
        select(PositionDB).where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.OPEN.value,
        )
    )
    open_positions = pos_res.scalars().all()
    unrealized_pnl = sum(p.unrealized_pnl for p in open_positions)

    closed_res = await db.execute(
        select(PositionDB).where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.CLOSED.value,
        )
    )
    closed_positions = closed_res.scalars().all()
    realized_pnl = sum(p.realized_pnl for p in closed_positions)

    market_state = await asyncio.to_thread(market_lifecycle.determine_state)

    led_res = await db.execute(
        select(LedgerTransactionDB).where(LedgerTransactionDB.account_id == "default_user")
    )
    transactions = led_res.scalars().all()
    deposits = sum(tx.amount for tx in transactions if tx.tx_type == "DEPOSIT")
    withdrawals = -sum(tx.amount for tx in transactions if tx.tx_type == "WITHDRAWAL")
    net_invested = account.total_equity - realized_pnl

    return {
        "account_id": account.id,
        "total_equity": round(account.total_equity + unrealized_pnl, 2),
        "available_cash": round(account.available_cash, 2),
        "reserved_margin": round(account.reserved_margin, 2),
        "unrealized_pnl": round(unrealized_pnl, 2),
        "realized_pnl": round(realized_pnl, 2),
        "total_deposits": round(deposits, 2),
        "total_withdrawals": round(withdrawals, 2),
        "net_invested_capital": round(net_invested, 2),
        "open_positions_count": len(open_positions),
        "market_state": market_state.value,
        "currency": account.currency,
        "quote_source": live_feed.source(),
        "quote_max_age": settings.MAX_QUOTE_AGE_SECONDS,
        "quote_times": live_feed.timestamps,
        "quotes_fresh": all(fresh(live_feed.timestamps.get(index)) for index in ("NIFTY", "BANKNIFTY")),
        "nifty_spot": live_feed.spots.get("NIFTY"),
        "nifty_change_pct": live_feed.change_pcts.get("NIFTY", 0.0),
        "banknifty_spot": live_feed.spots.get("BANKNIFTY"),
        "banknifty_change_pct": live_feed.change_pcts.get("BANKNIFTY", 0.0),
        "vix": live_feed.vix,
        "vix_change_pct": live_feed.change_pcts.get("VIX", 0.0),
    }


@router.get("/equity-history")
async def get_equity_history(period: Annotated[str, Query(alias="range")] = "1D", db: AsyncSession = Depends(get_db)):
    now = utc_now()
    cutoffs = {
        "1D": timedelta(days=1),
        "1W": timedelta(days=7),
        "1M": timedelta(days=30),
        "3M": timedelta(days=90),
    }
    query = select(EquitySnapshotDB).where(EquitySnapshotDB.account_id == "default_user")
    if period.upper() in cutoffs:
        query = query.where(EquitySnapshotDB.timestamp >= now - cutoffs[period.upper()])
    query = query.order_by(EquitySnapshotDB.timestamp)

    res = await db.execute(query)
    rows = res.scalars().all()

    if len(rows) > 120:
        rows = [rows[round(i * (len(rows) - 1) / 119)] for i in range(120)]

    return [
        {
            "timestamp": int(r.timestamp.replace(tzinfo=timezone.utc).timestamp() * 1000),
            "equity": round(r.equity, 2),
        }
        for r in rows
    ]


@router.get("/engine/status")
async def get_engine_status():
    return {
        "entries_paused": engine_state.entries_paused,
        "emergency_stopped": engine_state.emergency_stopped,
        "circuit_breaker_tripped": engine_state.circuit_breaker_tripped,
        "circuit_breaker_reason": engine_state.circuit_breaker_reason,
        "ticks_processed": engine_state.ticks_processed,
        "last_tick_at": engine_state.last_tick_at.isoformat() if engine_state.last_tick_at else None,
        "market_state": (await asyncio.to_thread(market_lifecycle.determine_state)).value,
        "operational_mode": settings.OPERATIONAL_MODE,
        "calibration_prior": 0.50,
    }


@router.post("/engine/pause")
async def pause_engine(db: AsyncSession = Depends(get_db)):
    await persist_controls(db, entries_paused=True)
    return {"status": "PAUSED", "entries_paused": True, "emergency_stopped": engine_state.emergency_stopped}


@router.post("/engine/resume")
async def resume_engine(db: AsyncSession = Depends(get_db)):
    await persist_controls(db, entries_paused=False, emergency_stopped=False, flatten_pending=False)
    return {"status": "BLOCKED" if engine_state.circuit_breaker_tripped else "ACTIVE",
            "entries_paused": False, "emergency_stopped": False, "circuit_breaker_tripped": engine_state.circuit_breaker_tripped}


@router.post("/engine/emergency-stop")
async def emergency_stop_engine(req: EmergencyStopRequest, db: AsyncSession = Depends(get_db)):
    await persist_controls(db, emergency_stopped=True, entries_paused=True, flatten_pending=req.flatten)
    unresolved = []
    closed_count = 0
    if req.flatten:
        manager = PositionManager(db)
        pos_res = await db.execute(
            select(PositionDB).where(
                PositionDB.account_id == req.account_id,
                PositionDB.status == PositionStatus.OPEN.value,
            )
        )
        for pos in pos_res.scalars().all():
            quote = await live_feed.quote(pos.underlying, pos.instrument)
            if not quote:
                unresolved.append(pos.id)
                continue
            bid, ask = quote.bid, quote.ask
            ok, _ = await manager.manual_exit_position(pos.id, bid, ask, req.account_id,
                quote.bid_qty if pos.direction == 'LONG' else quote.ask_qty, 'Emergency flatten')
            if ok:
                closed_count += 1
    return {
        "status": "STOPPED",
        "emergency_stopped": True,
        "entries_paused": True,
        "unresolved_positions": unresolved,
        "flattened_positions": closed_count,
    }


@router.get("/positions/active")
async def get_active_positions(db: AsyncSession = Depends(get_db)):
    pos_res = await db.execute(
        select(PositionDB)
        .where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.OPEN.value,
        )
        .order_by(desc(PositionDB.opened_at))
    )
    return workspace_records(pos_res.scalars())


@router.get("/positions/history")
async def get_positions_history(limit: int = 50, db: AsyncSession = Depends(get_db)):
    pos_res = await db.execute(
        select(PositionDB)
        .where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.CLOSED.value,
        )
        .order_by(desc(PositionDB.closed_at))
        .limit(limit)
    )
    return workspace_records(pos_res.scalars())


@router.post("/positions/{position_id}/exit")
async def manual_exit_position(
    position_id: str,
    req: ManualExitRequest,
    db: AsyncSession = Depends(get_db),
):
    manager = PositionManager(db)
    pos_res = await db.execute(select(PositionDB).where(PositionDB.id == position_id))
    pos = pos_res.scalars().first()
    if not pos:
        raise HTTPException(status_code=404, detail="Position not found")

    quote = await live_feed.quote(pos.underlying, pos.instrument)
    if not quote:
        raise HTTPException(409, "A fresh bid and ask for this exact expiry are required to exit")
    bid, ask = quote.bid, quote.ask
    success, msg = await manager.manual_exit_position(position_id, bid, ask, req.account_id,
        quote.bid_qty if pos.direction == 'LONG' else quote.ask_qty)
    if not success:
        raise HTTPException(status_code=400, detail=msg)
    return {"status": "SUCCESS", "message": msg}


@router.get("/orders")
async def get_orders(limit: int = 100, db: AsyncSession = Depends(get_db)):
    res = await db.execute(
        select(OrderDB).order_by(desc(OrderDB.submitted_at)).limit(limit)
    )
    return workspace_records(res.scalars())


class ResolveLegacyContract(BaseModel):
    symbol: str = Field(min_length=1, max_length=64)


@router.post("/positions/{position_id}/resolve-contract")
async def resolve_contract(position_id: str, req: ResolveLegacyContract, db: AsyncSession = Depends(get_db)):
    pos = await db.get(PositionDB, position_id)
    if not pos or pos.account_id != "default_user" or pos.status != "OPEN":
        raise HTTPException(404, "Open position not found")
    if pos.instrument == req.symbol:
        return {"instrument": pos.instrument}
    legacy = pos.instrument.split("_")
    parts = req.symbol.split("_")
    if len(legacy) != 3 or len(parts) != 4 or [parts[0], *parts[2:]] != legacy:
        raise HTTPException(422, "Choose the same underlying, strike and option type with its verified expiry")
    quote = await live_feed.quote(pos.underlying, req.symbol)
    if not quote or quote.expiry < pos.opened_at.replace(tzinfo=timezone.utc).astimezone(market_lifecycle.tz).date().isoformat():
        raise HTTPException(409, "The matching contract needs a current quote and a valid expiry")
    pos.instrument = quote.symbol
    await db.execute(update(OrderDB).where(OrderDB.position_id == pos.id).values(instrument=quote.symbol))
    await db.commit()
    return {"instrument": pos.instrument}


@router.post("/orders/paper")
async def place_paper_order(req: PaperOrderRequest, db: AsyncSession = Depends(get_db)):
    if req.request_id:
        existing = await db.get(OrderDB, req.request_id)
        if existing:
            position = await db.get(PositionDB, existing.position_id) if existing.position_id else None
            if ((existing.instrument, existing.quantity, existing.side) != (req.instrument, req.quantity, req.side)
                    or (position and (position.account_id != req.account_id or position.take_profit != req.take_profit
                        or position.initial_stop_loss is not None and position.initial_stop_loss != req.stop_loss))):
                raise HTTPException(409, "Order identifier already in use")
            if existing.status != "FILLED":
                raise HTTPException(409, existing.rejection_reason or existing.status)
            return {"status": "FILLED", "position_id": existing.position_id, "order_id": existing.id,
                    "fill_price": existing.price}
    quote = await live_feed.quote(req.underlying.upper(), req.instrument)
    if not quote:
        raise HTTPException(409, "A fresh quote for the exact contract is required")
    if req.quantity % quote.lot_size:
        raise HTTPException(422, "Quantity must be a multiple of the contract lot size")
    side = OrderSide(req.side)
    price = quote.ask if side == OrderSide.BUY else quote.bid
    valid_levels = req.stop_loss < price < req.take_profit if side == OrderSide.BUY else req.take_profit < price < req.stop_loss
    if not valid_levels or min(req.stop_loss, req.take_profit) <= 0:
        raise HTTPException(422, "Stop and target must bracket the entry price in the order direction")
    order = Order(
        instrument=req.instrument,
        side=side,
        order_type=OrderType.MARKET,
        price=price,
        quantity=req.quantity,
    )
    if req.request_id:
        order.id = req.request_id
    risk_gate = RiskEngineGate(db)
    approved, risk_reason = await risk_gate.evaluate_order_proposal(
        order=order,
        stop_loss=req.stop_loss,
        target=req.take_profit,
        account_id=req.account_id, quote=quote,
    )
    if not approved:
        raise HTTPException(status_code=400, detail=risk_reason or "Rejected by Risk Gate")

    if not fresh(quote.quoted_at):
        raise HTTPException(409, "Quote expired during risk checks")
    exec_engine = PaperExecutionEngine(db)
    bid, ask = quote.bid, quote.ask
    pos_db, order_db = await exec_engine.execute_entry_order(
        order=order,
        bid=bid,
        ask=ask,
        stop_loss=req.stop_loss,
        take_profit=req.take_profit,
        underlying=req.underlying.upper(),
        account_id=req.account_id,
        depth_vol=quote.ask_qty if side == OrderSide.BUY else quote.bid_qty,
    )
    if not pos_db:
        raise HTTPException(status_code=400, detail=order_db.rejection_reason or "Order rejected")
    return {"status": "FILLED", "position_id": pos_db.id, "order_id": order_db.id, "fill_price": order_db.price}


@router.post("/capital/deposit")
async def deposit_capital(req: CapitalActionRequest, db: AsyncSession = Depends(get_db)):
    ledger = DoubleEntryLedger(db)
    try:
        tx = await ledger.deposit(req.account_id, req.amount, req.idempotency_key)
        return {
            "status": "SUCCESS",
            "transaction_id": tx.id,
            "new_balance": tx.balance_after,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/capital/withdraw")
async def withdraw_capital(req: CapitalActionRequest, db: AsyncSession = Depends(get_db)):
    ledger = DoubleEntryLedger(db)
    try:
        tx = await ledger.withdraw(req.account_id, req.amount, req.idempotency_key)
        return {
            "status": "SUCCESS",
            "transaction_id": tx.id,
            "new_balance": tx.balance_after,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/decisions")
async def get_decisions(limit: int = 50, db: AsyncSession = Depends(get_db)):
    res = await db.execute(
        select(DecisionDB).order_by(desc(DecisionDB.timestamp)).limit(limit)
    )
    records = workspace_records(res.scalars())
    outcomes = await db.scalars(select(SignalOutcomeDB).where(
        SignalOutcomeDB.decision_id.in_([row["id"] for row in records])))
    by_id = {outcome.decision_id: outcome for outcome in outcomes}
    for row in records:
        outcome = by_id.get(row["id"])
        if outcome:
            row["entry_outcome"] = {"status": outcome.status, "reason": outcome.reason,
                                    "contract": json.loads(outcome.contract_json or "null")}
    return records


@router.get("/ledger")
async def get_ledger_history(limit: int = 100, db: AsyncSession = Depends(get_db)):
    res = await db.execute(
        select(LedgerTransactionDB).where(LedgerTransactionDB.account_id == "default_user").order_by(desc(LedgerTransactionDB.created_at)).limit(limit)
    )
    return workspace_records(res.scalars())


@router.get("/options/chain")
async def get_options_chain(underlying: str = "NIFTY"):
    underlying = underlying.upper()
    if underlying not in ["NIFTY", "BANKNIFTY"]:
        raise HTTPException(status_code=400, detail="Invalid underlying index")
    chain = await live_feed.generate_option_chain(underlying)
    return {
        "underlying": underlying,
        "spot": live_feed.spots.get(underlying),
        "spot_change_pct": live_feed.change_pcts.get(underlying, 0.0),
        "vix": live_feed.vix,
        "vix_change_pct": live_feed.change_pcts.get("VIX", 0.0),
        "expiry": chain[0].expiry if chain else "—",
        "provenance": (f"{chain[0].source} · " + ("Current" if all(fresh(c.quoted_at) for c in chain) else "Stale")) if chain else "Quote unavailable",
        "chain": [c.model_dump() for c in chain],
    }


@router.get("/candles")
def get_market_candles(
    instrument: str = "NIFTY",
    interval: str = "5m",
    limit: int = 500,
    session: str = "today",
):
    inst = instrument.upper()
    sym_map = {
        "NIFTY": "%5ENSEI",
        "BANKNIFTY": "%5ENSEBANK",
    }
    yahoo_sym = sym_map.get(inst, "%5ENSEI")
    range_map = {
        "1m": "1d",
        "5m": "5d",
        "15m": "5d",
        "1h": "1mo",
    }
    yf_interval = interval if interval in range_map else "5m"
    yf_range = range_map[yf_interval]
    ist = ZoneInfo("Asia/Kolkata")

    candles = []
    prev_close = live_feed.prev_closes.get(inst)
    try:
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{yahoo_sym}?interval={yf_interval}&range={yf_range}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode())
            result = payload["chart"]["result"][0]
            meta = result.get("meta") or {}
            if meta.get("chartPreviousClose"):
                prev_close = float(meta["chartPreviousClose"])
            timestamps = result.get("timestamp") or []
            quote = result["indicators"]["quote"][0]
            opens = quote.get("open") or []
            highs = quote.get("high") or []
            lows = quote.get("low") or []
            closes = quote.get("close") or []
            vols = quote.get("volume") or []

            for i, ts in enumerate(timestamps):
                o, h, l, c = opens[i], highs[i], lows[i], closes[i]
                v = vols[i] if i < len(vols) and vols[i] is not None else 0
                if o is None or h is None or l is None or c is None:
                    continue
                dt_ist = datetime.fromtimestamp(ts, tz=ist)
                candles.append({
                    "timestamp": dt_ist.isoformat(),
                    "_date": dt_ist.date(),
                    "open": round(float(o), 2),
                    "high": round(float(h), 2),
                    "low": round(float(l), 2),
                    "close": round(float(c), 2),
                    "volume": int(v),
                })
    except Exception:
        candles = []

    if candles and session == "today" and yf_interval in ("1m", "5m", "15m"):
        latest_date = candles[-1]["_date"]
        prev_day_bars = [b for b in candles if b["_date"] < latest_date]
        if prev_day_bars:
            prev_close = prev_day_bars[-1]["close"]
        today_bars = [b for b in candles if b["_date"] == latest_date]
        if today_bars:
            candles = today_bars

    for b in candles:
        b.pop("_date", None)

    candles = candles[-limit:]
    # Compute real VWAP and EMA-20 series from session candles
    cum_pv = 0.0
    cum_vol = 0.0
    ema = None
    k = 2.0 / (20 + 1)
    previous_day = None
    for bar in candles:
        day = bar["timestamp"][:10]
        if day != previous_day:
            cum_pv = cum_vol = 0.0
            previous_day = day
        typical = (bar["high"] + bar["low"] + bar["close"]) / 3.0
        vol = max(0, bar["volume"])
        cum_pv += typical * vol
        cum_vol += vol
        bar["vwap"] = round(cum_pv / cum_vol, 2) if cum_vol else None
        ema = bar["close"] if ema is None else (bar["close"] * k + ema * (1 - k))
        bar["ema20"] = round(ema, 2)

    return {
        "instrument": inst,
        "interval": yf_interval,
        "session": session,
        "spot": live_feed.spots.get(inst, 0.0),
        "prev_close": prev_close,
        "vix": live_feed.vix,
        "candles": candles,
    }


@router.get("/patterns")
async def get_detected_patterns(instrument: str = "NIFTY", interval: str = "5m", limit: int = 40):
    candle_resp = await asyncio.to_thread(get_market_candles, instrument=instrument, interval=interval, limit=limit)
    raw_bars = candle_resp["candles"]
    candle_objs = [
        Candle(
            instrument=candle_resp["instrument"],
            timeframe=candle_resp["interval"],
            timestamp=datetime.fromisoformat(b["timestamp"]),
            open=b["open"],
            high=b["high"],
            low=b["low"],
            close=b["close"],
            volume=b["volume"],
        )
        for b in raw_bars
    ]
    vwap = (raw_bars[-1]["vwap"] or 0.0) if raw_bars else 0.0
    analysis = pattern_detector.analyze(candle_objs, vwap=vwap)
    return {
        "instrument": candle_resp["instrument"],
        "interval": candle_resp["interval"],
        "net_bias": analysis.net_bias,
        "bullish_score": analysis.bullish_score,
        "bearish_score": analysis.bearish_score,
        "signals": [
            {
                "name": s.name,
                "category": s.category,
                "bias": s.bias,
                "confidence_boost": s.confidence_boost,
                "stop_loss": s.stop_loss,
                "target": s.target,
                "description": s.description,
            }
            for s in analysis.signals
        ],
    }


@router.get("/memory")
async def get_memory_and_learning(db: AsyncSession = Depends(get_db)):
    cf_res = await db.execute(
        select(CounterfactualDB).order_by(desc(CounterfactualDB.evaluated_at)).limit(50)
    )
    counterfactuals = cf_res.scalars().all()

    pm_res = await db.execute(
        select(PostMortemDB).order_by(desc(PostMortemDB.created_at)).limit(50)
    )
    post_mortems = pm_res.scalars().all()

    dec_res = await db.execute(select(DecisionDB))
    all_decisions = dec_res.scalars().all()
    vetoed_count = sum(1 for d in all_decisions if d.veto_reason or "VETO" in d.action.upper())

    # Compute real empirical calibration bins & Expected Calibration Error (ECE)
    bins_map = {}
    for prob, won in calibrator.history:
        bucket = min(0.95, max(0.05, round(prob * 10.0) / 10.0))
        entry = bins_map.setdefault(bucket, {"pred_sum": 0.0, "wins": 0, "count": 0})
        entry["pred_sum"] += prob
        entry["wins"] += 1 if won else 0
        entry["count"] += 1

    calibration_bins = []
    ece = 0.0
    total_samples = len(calibrator.history)
    for bucket in sorted(bins_map.keys()):
        b = bins_map[bucket]
        avg_pred = b["pred_sum"] / b["count"]
        emp_win = b["wins"] / b["count"]
        if total_samples > 0:
            ece += (b["count"] / total_samples) * abs(avg_pred - emp_win)
        calibration_bins.append({
            "bin": bucket,
            "avg_predicted": round(avg_pred, 4),
            "empirical_win_rate": round(emp_win, 4),
            "count": b["count"],
        })

    return {
        "brier_score": calibrator.get_brier_score() if total_samples else None,
        "ece": round(ece, 4) if total_samples else None,
        "calibration_prior": 0.50,
        "calibration_samples": total_samples,
        "calibration_bins": calibration_bins,
        "episodic_cases_count": len(vector_store.cases),
        "episodic_cases": [c.model_dump() for c in vector_store.cases[-30:]],
        "post_mortems": [
            {
                "id": pm.id,
                "position_id": pm.position_id,
                "instrument": pm.instrument,
                "realized_pnl": pm.realized_pnl,
                "won": pm.won,
                "verdict": {"CLEAN_SKILL_WIN": "LOW_ADVERSE_EXCURSION_WIN", "LUCKY_WIN": "HIGH_ADVERSE_EXCURSION_WIN"}.get(pm.verdict, pm.verdict),
                "fee_drag_pct": pm.fee_drag_pct,
                "mae_ratio": pm.mae_ratio,
                "mfe_ratio": pm.mfe_ratio,
                "forecast_prob": pm.forecast_prob,
                "insight": pm.insight,
                "created_at": pm.created_at.replace(tzinfo=timezone.utc).isoformat() if pm.created_at else None,
            }
            for pm in post_mortems
        ],
        "vetoed_decisions_count": vetoed_count,
        "total_decisions_count": len(all_decisions),
        "counterfactuals": [
            {
                "id": c.id,
                "decision_id": c.decision_id,
                "instrument": c.instrument,
                "shadow_entry_price": c.shadow_entry_price,
                "shadow_exit_price": c.shadow_exit_price,
                "hypothetical_pnl": c.hypothetical_pnl,
                "hypothetical_pnl_pct": c.hypothetical_pnl_pct,
                "tracking_duration_sec": c.tracking_duration_sec,
                "evaluated_at": c.evaluated_at.replace(tzinfo=timezone.utc).isoformat() if c.evaluated_at else None,
            }
            for c in counterfactuals
        ],
    }


@router.get("/risk")
async def get_risk_overview(db: AsyncSession = Depends(get_db)):
    ledger = DoubleEntryLedger(db)
    account = await ledger.get_or_create_account("default_user")
    pos_res = await db.execute(
        select(PositionDB).where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.OPEN.value,
        )
    )
    open_positions = pos_res.scalars().all()
    unrealized_pnl = sum(p.unrealized_pnl for p in open_positions)
    effective_equity = account.total_equity + unrealized_pnl
    risk_at_stop = sum(max(0, p.entry_price - p.stop_loss if p.direction == "LONG" else p.stop_loss - p.entry_price) * p.quantity for p in open_positions)
    daily_pnl, day_open, current_dd, _ = await equity_metrics(db, account.id, effective_equity)
    daily_loss_limit_inr = round(day_open * (settings.MAX_DAILY_LOSS_PCT / 100.0), 2)
    single_trade_limit_inr = round(account.total_equity * (settings.MAX_TRADE_RISK_PCT / 100.0), 2)

    return {
        "circuit_breaker_tripped": engine_state.circuit_breaker_tripped,
        "circuit_breaker_reason": engine_state.circuit_breaker_reason,
        "market_state": (await asyncio.to_thread(market_lifecycle.determine_state)).value,
        "open_positions_count": len(open_positions),
        "max_concurrent_positions": settings.MAX_CONCURRENT_POSITIONS,
        "max_daily_loss_pct": settings.MAX_DAILY_LOSS_PCT,
        "max_trade_risk_pct": settings.MAX_TRADE_RISK_PCT,
        "max_portfolio_drawdown_pct": settings.MAX_PORTFOLIO_DRAWDOWN_PCT,
        "min_reward_risk_ratio": settings.MIN_REWARD_RISK_RATIO,
        "daily_loss_limit_inr": daily_loss_limit_inr,
        "daily_pnl": round(daily_pnl, 2),
        "current_drawdown_pct": round(current_dd, 2),
        "single_trade_limit_inr": single_trade_limit_inr,
        "current_unrealized_pnl": round(unrealized_pnl, 2),
        "risk_at_stop_inr": round(risk_at_stop, 2),
        "risk_at_stop_pct": round((risk_at_stop / max(1.0, effective_equity)) * 100.0, 2),
        "reserved_margin": round(account.reserved_margin, 2),
        "total_equity": round(effective_equity, 2),
    }


async def _persist_config(db: AsyncSession, key: str, value: object):
    existing = await db.execute(select(RuntimeConfigDB).where(RuntimeConfigDB.key == key))
    row = existing.scalars().first()
    val_str = str(value)
    if row:
        row.value = val_str
    else:
        db.add(RuntimeConfigDB(key=key, value=val_str))


@router.patch("/risk")
async def update_risk_config(req: RiskConfigUpdate, db: AsyncSession = Depends(get_db)):
    if req.max_daily_loss_pct is not None and 0.5 <= req.max_daily_loss_pct <= 20.0:
        settings.MAX_DAILY_LOSS_PCT = req.max_daily_loss_pct
        await _persist_config(db, "MAX_DAILY_LOSS_PCT", req.max_daily_loss_pct)
    if req.max_trade_risk_pct is not None and 0.25 <= req.max_trade_risk_pct <= 10.0:
        settings.MAX_TRADE_RISK_PCT = req.max_trade_risk_pct
        await _persist_config(db, "MAX_TRADE_RISK_PCT", req.max_trade_risk_pct)
    if req.max_portfolio_drawdown_pct is not None and 1.0 <= req.max_portfolio_drawdown_pct <= 25.0:
        settings.MAX_PORTFOLIO_DRAWDOWN_PCT = req.max_portfolio_drawdown_pct
        await _persist_config(db, "MAX_PORTFOLIO_DRAWDOWN_PCT", req.max_portfolio_drawdown_pct)
    if req.max_concurrent_positions is not None and 1 <= req.max_concurrent_positions <= 10:
        settings.MAX_CONCURRENT_POSITIONS = req.max_concurrent_positions
        await _persist_config(db, "MAX_CONCURRENT_POSITIONS", req.max_concurrent_positions)
    if req.min_reward_risk_ratio is not None and 1.0 <= req.min_reward_risk_ratio <= 5.0:
        settings.MIN_REWARD_RISK_RATIO = req.min_reward_risk_ratio
        await _persist_config(db, "MIN_REWARD_RISK_RATIO", req.min_reward_risk_ratio)
    await db.commit()
    return {"status": "UPDATED"}


@router.post("/risk/reset-breaker")
async def reset_circuit_breaker(db: AsyncSession = Depends(get_db)):
    await persist_controls(db, circuit_breaker_tripped=False, circuit_breaker_reason=None)
    return {"status": "RESET", "circuit_breaker_tripped": False}


@router.get("/analytics")
async def get_performance_analytics(db: AsyncSession = Depends(get_db), underlying: Literal["ALL", "NIFTY", "BANKNIFTY"] = "ALL"):
    scope = [PositionDB.account_id == "default_user"]
    if underlying != "ALL":
        scope.append(PositionDB.underlying == underlying)
    positions = (await db.scalars(select(PositionDB).where(*scope).order_by(PositionDB.closed_at))).all()
    closed = [p for p in positions if p.status == PositionStatus.CLOSED.value]
    open_positions = [p for p in positions if p.status == PositionStatus.OPEN.value]
    orders = (await db.scalars(select(OrderDB).join(PositionDB, PositionDB.id == OrderDB.position_id)
                               .where(*scope))).all()

    wins = [p for p in closed if p.realized_pnl > 0]
    losses = [p for p in closed if p.realized_pnl <= 0]
    gross_profit = sum(p.realized_pnl for p in wins)
    gross_loss = abs(sum(p.realized_pnl for p in losses))
    net_realized = sum(p.realized_pnl for p in closed)
    total_fees = sum(p.total_fees for p in closed) + sum(p.total_fees for p in open_positions)
    total_slippage = sum(o.slippage_paid for o in orders)
    win_rate = (len(wins) / len(closed) * 100.0) if closed else 0.0
    profit_factor = (gross_profit / gross_loss) if gross_loss > 0 else None
    avg_win = (gross_profit / len(wins)) if wins else 0.0
    avg_loss = (gross_loss / len(losses)) if losses else 0.0

    # Cumulative realized equity curve & max drawdown from closed trades
    cum = settings.INITIAL_VIRTUAL_CAPITAL
    peak = cum
    max_dd_pct = 0.0
    curve = []
    for p in closed:
        cum += p.realized_pnl
        if cum > peak:
            peak = cum
        dd = ((peak - cum) / peak) * 100.0 if peak > 0 else 0.0
        if dd > max_dd_pct:
            max_dd_pct = dd
        curve.append({
            "timestamp": (p.closed_at or p.opened_at).isoformat() + "Z",
            "equity": round(cum, 2),
            "pnl": round(p.realized_pnl, 2),
            "instrument": p.instrument,
        })

    if underlying == "ALL":
        account = await DoubleEntryLedger(db).get_or_create_account()
        marked = account.total_equity + sum(p.unrealized_pnl for p in open_positions)
        _, _, _, snapshot_dd = await equity_metrics(db, account.id, marked)
        max_dd_pct = max(max_dd_pct, snapshot_dd)

    # Breakdown by underlying
    by_underlying = {}
    for p in closed:
        u = p.underlying
        bucket = by_underlying.setdefault(u, {"underlying": u, "trades": 0, "wins": 0, "net_pnl": 0.0, "fees": 0.0})
        bucket["trades"] += 1
        if p.realized_pnl > 0:
            bucket["wins"] += 1
        bucket["net_pnl"] = round(bucket["net_pnl"] + p.realized_pnl, 2)
        bucket["fees"] = round(bucket["fees"] + p.total_fees, 2)

    return {
        "total_closed_trades": len(closed),
        "winning_trades": len(wins),
        "losing_trades": len(losses),
        "win_rate_pct": round(win_rate, 2),
        "profit_factor": round(profit_factor, 2) if profit_factor is not None else None,
        "net_realized_pnl": round(net_realized, 2),
        "gross_profit": round(gross_profit, 2),
        "gross_loss": round(gross_loss, 2),
        "avg_win": round(avg_win, 2),
        "avg_loss": round(avg_loss, 2),
        "total_fees": round(total_fees, 2),
        "total_slippage": round(total_slippage, 2),
        "max_drawdown_pct": round(max_dd_pct, 2),
        "realized_curve": curve,
        "by_underlying": list(by_underlying.values()),
    }


@router.get("/settings")
async def get_runtime_settings():
    return {
        "project_name": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "operational_mode": settings.OPERATIONAL_MODE,
        "initial_virtual_capital": settings.INITIAL_VIRTUAL_CAPITAL,
        "currency": settings.CURRENCY,
        "data_provider": settings.DATA_PROVIDER,
        "target_indices": settings.TARGET_INDICES,
        "slippage_bps": settings.SLIPPAGE_BPS,
        "brokerage_per_order": settings.BROKERAGE_PER_ORDER,
        "stt_options_sell_pct": settings.STT_OPTIONS_SELL_PCT,
        "exchange_turnover_pct": settings.EXCHANGE_TURNOVER_PCT,
        "gst_pct": settings.GST_PCT,
        "stamp_duty_buy_pct": settings.STAMP_DUTY_BUY_PCT,
        "telegram_enabled": settings.TELEGRAM_ENABLED,
        "telegram_configured": bool(settings.TELEGRAM_BOT_TOKEN and settings.TELEGRAM_CHAT_ID),
        "upstox_configured": bool(settings.UPSTOX_ACCESS_TOKEN),
        "angel_configured": bool(settings.ANGEL_API_KEY),
        "schedule": {
            "market_tz": settings.MARKET_TZ,
            "pre_market": settings.TIME_PRE_MARKET.strftime("%H:%M"),
            "market_open": settings.TIME_MARKET_OPEN.strftime("%H:%M"),
            "no_trade_open": settings.TIME_NO_TRADE_OPEN.strftime("%H:%M"),
            "wind_down": settings.TIME_WIND_DOWN.strftime("%H:%M"),
            "auto_square_off": settings.TIME_AUTO_SQUARE_OFF.strftime("%H:%M"),
            "market_close": settings.TIME_MARKET_CLOSE.strftime("%H:%M"),
        },
    }


@router.patch("/settings")
async def update_runtime_settings(req: SettingsUpdate, db: AsyncSession = Depends(get_db)):
    if req.lot_size_nifty is not None or req.lot_size_banknifty is not None:
        raise HTTPException(422, "The instrument master supplies lot sizes for each expiry")
    if req.data_provider is not None:
        if req.data_provider not in ("mock", "upstox"):
            raise HTTPException(422, "Unsupported data provider")
        if req.data_provider == "upstox" and not settings.UPSTOX_ACCESS_TOKEN:
            raise HTTPException(422, "Set UPSTOX_ACCESS_TOKEN on the server first")
        if settings.DATA_PROVIDER != req.data_provider:
            live_feed.clear_quotes()
        settings.DATA_PROVIDER = req.data_provider
        await _persist_config(db, "DATA_PROVIDER", req.data_provider)
    if req.slippage_bps is not None and 0.0 <= req.slippage_bps <= 100.0:
        settings.SLIPPAGE_BPS = req.slippage_bps
        await _persist_config(db, "SLIPPAGE_BPS", req.slippage_bps)
    if req.brokerage_per_order is not None and 0.0 <= req.brokerage_per_order <= 200.0:
        settings.BROKERAGE_PER_ORDER = req.brokerage_per_order
        await _persist_config(db, "BROKERAGE_PER_ORDER", req.brokerage_per_order)
    if req.telegram_enabled is not None:
        settings.TELEGRAM_ENABLED = req.telegram_enabled
        await _persist_config(db, "TELEGRAM_ENABLED", req.telegram_enabled)
    await db.commit()
    return {"status": "UPDATED"}
