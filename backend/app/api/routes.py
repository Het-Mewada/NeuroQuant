import json
import urllib.request
from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, desc
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel

from app.core.config import settings
from app.core.engine_state import engine_state
from app.core.state_machine import market_lifecycle
from app.data.live_feed import live_feed
from app.decision.calibration import calibrator
from app.execution.ledger import DoubleEntryLedger
from app.execution.paper_engine import PaperExecutionEngine
from app.execution.position_manager import PositionManager
from app.memory.vector_store import vector_store
from app.models.database import (
    AsyncSessionLocal,
    AccountDB,
    PositionDB,
    OrderDB,
    DecisionDB,
    LedgerTransactionDB,
    CounterfactualDB,
)
from app.models.domain import Order, OrderSide, OrderType, PositionStatus
from app.risk.engine import RiskEngineGate

router = APIRouter(prefix="/api/v1")


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


class CapitalActionRequest(BaseModel):
    amount: float
    account_id: str = "default_user"


class ManualExitRequest(BaseModel):
    account_id: str = "default_user"


class EmergencyStopRequest(BaseModel):
    flatten: bool = True
    account_id: str = "default_user"


class PaperOrderRequest(BaseModel):
    underlying: str = "NIFTY"
    instrument: str
    side: str = "BUY"
    quantity: int
    price: float
    stop_loss: float
    take_profit: float
    account_id: str = "default_user"


class RiskConfigUpdate(BaseModel):
    max_daily_loss_pct: Optional[float] = None
    max_trade_risk_pct: Optional[float] = None
    max_portfolio_drawdown_pct: Optional[float] = None
    max_concurrent_positions: Optional[int] = None
    min_reward_risk_ratio: Optional[float] = None


class SettingsUpdate(BaseModel):
    data_provider: Optional[str] = None
    slippage_bps: Optional[float] = None
    brokerage_per_order: Optional[float] = None
    telegram_enabled: Optional[bool] = None
    lot_size_nifty: Optional[int] = None
    lot_size_banknifty: Optional[int] = None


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

    market_state = market_lifecycle.determine_state()

    return {
        "account_id": account.id,
        "total_equity": round(account.total_equity + unrealized_pnl, 2),
        "available_cash": round(account.available_cash, 2),
        "reserved_margin": round(account.reserved_margin, 2),
        "unrealized_pnl": round(unrealized_pnl, 2),
        "realized_pnl": round(realized_pnl, 2),
        "open_positions_count": len(open_positions),
        "market_state": market_state.value,
        "currency": account.currency,
        "nifty_spot": live_feed.spots.get("NIFTY", 22936.75),
        "banknifty_spot": live_feed.spots.get("BANKNIFTY", 54909.65),
    }


@router.get("/engine/status")
async def get_engine_status():
    return {
        "entries_paused": engine_state.entries_paused,
        "emergency_stopped": engine_state.emergency_stopped,
        "circuit_breaker_tripped": engine_state.circuit_breaker_tripped,
        "circuit_breaker_reason": engine_state.circuit_breaker_reason,
        "ticks_processed": engine_state.ticks_processed,
        "last_tick_at": engine_state.last_tick_at.isoformat() if engine_state.last_tick_at else None,
        "market_state": market_lifecycle.determine_state().value,
        "operational_mode": settings.OPERATIONAL_MODE,
    }


@router.post("/engine/pause")
async def pause_engine():
    engine_state.entries_paused = True
    return {"status": "PAUSED", "entries_paused": True, "emergency_stopped": engine_state.emergency_stopped}


@router.post("/engine/resume")
async def resume_engine():
    engine_state.entries_paused = False
    engine_state.emergency_stopped = False
    return {"status": "ACTIVE", "entries_paused": False, "emergency_stopped": False}


@router.post("/engine/emergency-stop")
async def emergency_stop_engine(req: EmergencyStopRequest, db: AsyncSession = Depends(get_db)):
    engine_state.emergency_stopped = True
    engine_state.entries_paused = True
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
            bid = max(0.05, pos.current_price - 0.5)
            ask = pos.current_price + 0.5
            ok, _ = await manager.manual_exit_position(pos.id, bid, ask, req.account_id)
            if ok:
                closed_count += 1
    return {
        "status": "STOPPED",
        "emergency_stopped": True,
        "entries_paused": True,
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
    return pos_res.scalars().all()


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
    return pos_res.scalars().all()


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

    bid = max(0.05, pos.current_price - 0.5)
    ask = pos.current_price + 0.5
    success, msg = await manager.manual_exit_position(position_id, bid, ask, req.account_id)
    if not success:
        raise HTTPException(status_code=400, detail=msg)
    return {"status": "SUCCESS", "message": msg}


@router.get("/orders")
async def get_orders(limit: int = 100, db: AsyncSession = Depends(get_db)):
    res = await db.execute(
        select(OrderDB).order_by(desc(OrderDB.submitted_at)).limit(limit)
    )
    return res.scalars().all()


@router.post("/orders/paper")
async def place_paper_order(req: PaperOrderRequest, db: AsyncSession = Depends(get_db)):
    if req.quantity <= 0 or req.price <= 0:
        raise HTTPException(status_code=400, detail="Quantity and price must be positive")
    side = OrderSide.BUY if req.side.upper() == "BUY" else OrderSide.SELL
    order = Order(
        instrument=req.instrument,
        side=side,
        order_type=OrderType.MARKET,
        price=req.price,
        quantity=req.quantity,
    )
    risk_gate = RiskEngineGate(db)
    approved, risk_reason = await risk_gate.evaluate_order_proposal(
        order=order,
        stop_loss=req.stop_loss,
        target=req.take_profit,
        account_id=req.account_id,
    )
    if not approved:
        raise HTTPException(status_code=400, detail=risk_reason or "Rejected by Risk Gate")

    exec_engine = PaperExecutionEngine(db)
    bid = max(0.05, round(req.price * 0.995, 2))
    ask = round(req.price * 1.005, 2)
    pos_db, order_db = await exec_engine.execute_entry_order(
        order=order,
        bid=bid,
        ask=ask,
        stop_loss=req.stop_loss,
        take_profit=req.take_profit,
        underlying=req.underlying.upper(),
        account_id=req.account_id,
        depth_vol=1000,
    )
    if not pos_db:
        raise HTTPException(status_code=400, detail=order_db.rejection_reason or "Order rejected")
    return {"status": "FILLED", "position_id": pos_db.id, "order_id": order_db.id, "fill_price": order_db.price}


@router.post("/capital/deposit")
async def deposit_capital(req: CapitalActionRequest, db: AsyncSession = Depends(get_db)):
    ledger = DoubleEntryLedger(db)
    try:
        tx = await ledger.deposit(req.account_id, req.amount)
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
        tx = await ledger.withdraw(req.account_id, req.amount)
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
    return res.scalars().all()


@router.get("/ledger")
async def get_ledger_history(limit: int = 100, db: AsyncSession = Depends(get_db)):
    res = await db.execute(
        select(LedgerTransactionDB).order_by(desc(LedgerTransactionDB.created_at)).limit(limit)
    )
    return res.scalars().all()


@router.get("/options/chain")
async def get_options_chain(underlying: str = "NIFTY"):
    underlying = underlying.upper()
    if underlying not in ["NIFTY", "BANKNIFTY"]:
        raise HTTPException(status_code=400, detail="Invalid underlying index")
    chain = live_feed.generate_option_chain(underlying, num_strikes=5)
    return {
        "underlying": underlying,
        "spot": live_feed.spots[underlying],
        "vix": live_feed.vix,
        "chain": [c.model_dump() for c in chain],
    }


@router.get("/candles")
async def get_market_candles(instrument: str = "NIFTY", interval: str = "5m", limit: int = 40):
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

    candles = []
    try:
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{yahoo_sym}?interval={yf_interval}&range={yf_range}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode())
            result = payload["chart"]["result"][0]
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
                candles.append({
                    "timestamp": datetime.fromtimestamp(ts).isoformat(),
                    "open": round(float(o), 2),
                    "high": round(float(h), 2),
                    "low": round(float(l), 2),
                    "close": round(float(c), 2),
                    "volume": int(v),
                })
    except Exception:
        candles = []

    candles = candles[-limit:]
    # Compute real VWAP and EMA-20 series from returned candles
    cum_pv = 0.0
    cum_vol = 0.0
    ema = None
    k = 2.0 / (20 + 1)
    for bar in candles:
        typical = (bar["high"] + bar["low"] + bar["close"]) / 3.0
        vol = max(1, bar["volume"])
        cum_pv += typical * vol
        cum_vol += vol
        bar["vwap"] = round(cum_pv / cum_vol, 2)
        ema = bar["close"] if ema is None else (bar["close"] * k + ema * (1 - k))
        bar["ema20"] = round(ema, 2)

    return {
        "instrument": inst,
        "interval": yf_interval,
        "spot": live_feed.spots.get(inst, 0.0),
        "vix": live_feed.vix,
        "candles": candles,
    }


@router.get("/memory")
async def get_memory_and_learning(db: AsyncSession = Depends(get_db)):
    cf_res = await db.execute(
        select(CounterfactualDB).order_by(desc(CounterfactualDB.evaluated_at)).limit(50)
    )
    counterfactuals = cf_res.scalars().all()

    dec_res = await db.execute(select(DecisionDB))
    all_decisions = dec_res.scalars().all()
    vetoed_count = sum(1 for d in all_decisions if d.veto_reason or "VETO" in d.action.upper())

    return {
        "brier_score": calibrator.get_brier_score(),
        "calibration_samples": len(calibrator.history),
        "episodic_cases_count": len(vector_store.cases),
        "episodic_cases": [c.model_dump() for c in vector_store.cases[-30:]],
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
                "evaluated_at": c.evaluated_at.isoformat() if c.evaluated_at else None,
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
    risk_at_stop = sum(abs(p.entry_price - p.stop_loss) * p.quantity for p in open_positions)
    daily_loss_limit_inr = round(account.total_equity * (settings.MAX_DAILY_LOSS_PCT / 100.0), 2)
    single_trade_limit_inr = round(account.total_equity * (settings.MAX_TRADE_RISK_PCT / 100.0), 2)

    return {
        "circuit_breaker_tripped": engine_state.circuit_breaker_tripped,
        "circuit_breaker_reason": engine_state.circuit_breaker_reason,
        "market_state": market_lifecycle.determine_state().value,
        "open_positions_count": len(open_positions),
        "max_concurrent_positions": settings.MAX_CONCURRENT_POSITIONS,
        "max_daily_loss_pct": settings.MAX_DAILY_LOSS_PCT,
        "max_trade_risk_pct": settings.MAX_TRADE_RISK_PCT,
        "max_portfolio_drawdown_pct": settings.MAX_PORTFOLIO_DRAWDOWN_PCT,
        "min_reward_risk_ratio": settings.MIN_REWARD_RISK_RATIO,
        "daily_loss_limit_inr": daily_loss_limit_inr,
        "single_trade_limit_inr": single_trade_limit_inr,
        "current_unrealized_pnl": round(unrealized_pnl, 2),
        "risk_at_stop_inr": round(risk_at_stop, 2),
        "risk_at_stop_pct": round((risk_at_stop / max(1.0, effective_equity)) * 100.0, 2),
        "reserved_margin": round(account.reserved_margin, 2),
        "total_equity": round(effective_equity, 2),
    }


@router.patch("/risk")
async def update_risk_config(req: RiskConfigUpdate):
    if req.max_daily_loss_pct is not None and 0.5 <= req.max_daily_loss_pct <= 20.0:
        settings.MAX_DAILY_LOSS_PCT = req.max_daily_loss_pct
    if req.max_trade_risk_pct is not None and 0.25 <= req.max_trade_risk_pct <= 10.0:
        settings.MAX_TRADE_RISK_PCT = req.max_trade_risk_pct
    if req.max_portfolio_drawdown_pct is not None and 1.0 <= req.max_portfolio_drawdown_pct <= 25.0:
        settings.MAX_PORTFOLIO_DRAWDOWN_PCT = req.max_portfolio_drawdown_pct
    if req.max_concurrent_positions is not None and 1 <= req.max_concurrent_positions <= 10:
        settings.MAX_CONCURRENT_POSITIONS = req.max_concurrent_positions
    if req.min_reward_risk_ratio is not None and 1.0 <= req.min_reward_risk_ratio <= 5.0:
        settings.MIN_REWARD_RISK_RATIO = req.min_reward_risk_ratio
    return {"status": "UPDATED"}


@router.post("/risk/reset-breaker")
async def reset_circuit_breaker():
    engine_state.circuit_breaker_tripped = False
    engine_state.circuit_breaker_reason = None
    return {"status": "RESET", "circuit_breaker_tripped": False}


@router.get("/analytics")
async def get_performance_analytics(db: AsyncSession = Depends(get_db)):
    closed_res = await db.execute(
        select(PositionDB)
        .where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.CLOSED.value,
        )
        .order_by(PositionDB.closed_at)
    )
    closed = closed_res.scalars().all()

    open_res = await db.execute(
        select(PositionDB).where(
            PositionDB.account_id == "default_user",
            PositionDB.status == PositionStatus.OPEN.value,
        )
    )
    open_positions = open_res.scalars().all()

    orders_res = await db.execute(select(OrderDB))
    orders = orders_res.scalars().all()

    wins = [p for p in closed if p.realized_pnl > 0]
    losses = [p for p in closed if p.realized_pnl <= 0]
    gross_profit = sum(p.realized_pnl for p in wins)
    gross_loss = abs(sum(p.realized_pnl for p in losses))
    net_realized = sum(p.realized_pnl for p in closed)
    total_fees = sum(p.total_fees for p in closed) + sum(p.total_fees for p in open_positions)
    total_slippage = sum(o.slippage_paid for o in orders)
    win_rate = (len(wins) / len(closed) * 100.0) if closed else 0.0
    profit_factor = (gross_profit / gross_loss) if gross_loss > 0 else (gross_profit if gross_profit > 0 else 0.0)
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
            "timestamp": p.closed_at.isoformat() if p.closed_at else p.opened_at.isoformat(),
            "equity": round(cum, 2),
            "pnl": round(p.realized_pnl, 2),
            "instrument": p.instrument,
        })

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
        "profit_factor": round(profit_factor, 2),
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
        "lot_size_nifty": settings.LOT_SIZE_NIFTY,
        "lot_size_banknifty": settings.LOT_SIZE_BANKNIFTY,
        "slippage_bps": settings.SLIPPAGE_BPS,
        "brokerage_per_order": settings.BROKERAGE_PER_ORDER,
        "stt_options_sell_pct": settings.STT_OPTIONS_SELL_PCT,
        "exchange_turnover_pct": settings.EXCHANGE_TURNOVER_PCT,
        "gst_pct": settings.GST_PCT,
        "stamp_duty_buy_pct": settings.STAMP_DUTY_BUY_PCT,
        "telegram_enabled": settings.TELEGRAM_ENABLED,
        "telegram_configured": bool(settings.TELEGRAM_BOT_TOKEN and settings.TELEGRAM_CHAT_ID),
        "upstox_configured": bool(settings.UPSTOX_API_KEY),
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
async def update_runtime_settings(req: SettingsUpdate):
    if req.data_provider is not None and req.data_provider in ("mock", "upstox", "angelone"):
        settings.DATA_PROVIDER = req.data_provider
    if req.slippage_bps is not None and 0.0 <= req.slippage_bps <= 100.0:
        settings.SLIPPAGE_BPS = req.slippage_bps
    if req.brokerage_per_order is not None and 0.0 <= req.brokerage_per_order <= 200.0:
        settings.BROKERAGE_PER_ORDER = req.brokerage_per_order
    if req.telegram_enabled is not None:
        settings.TELEGRAM_ENABLED = req.telegram_enabled
    if req.lot_size_nifty is not None and 1 <= req.lot_size_nifty <= 500:
        settings.LOT_SIZE_NIFTY = req.lot_size_nifty
    if req.lot_size_banknifty is not None and 1 <= req.lot_size_banknifty <= 500:
        settings.LOT_SIZE_BANKNIFTY = req.lot_size_banknifty
    return {"status": "UPDATED"}
