from app.core.clock import utc_now
from datetime import datetime, timedelta
import asyncio
import json
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi import Request
from fastapi.responses import JSONResponse
from pathlib import Path
from app.api.auth import authorized, router as auth_router
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from sqlalchemy import select, func
from app.risk.engine import enforce_loss_limits
from app.data.live_feed import executable
from app.data.live_feed import IST, LiveMarketDataFeed
from app.data.recording import policy_id, record, watched_contracts
import os

from app.core.config import settings
from app.core.engine_state import engine_state, write_lock, CONTROL_KEY
from app.execution.ledger import DoubleEntryLedger
from app.models.database import (
    init_db,
    AsyncSessionLocal,
    OrderDB,
    DecisionDB,
    SignalOutcomeDB,
    EquitySnapshotDB,
    EpisodicMemoryDB,
    PositionDB,
    PostMortemDB,
    PendingShadowDB,
    RuntimeConfigDB,
)
from app.models.domain import (
    DecisionAction, PositionStatus
)
from app.data.live_feed import live_feed, fresh
from app.data.aggregator import CandleAggregator
from app.decision.arbiter import arbiter
from app.decision.calibration import calibrator
from app.execution.entry import enter_signal
from app.execution.position_manager import PositionManager
from app.memory.counterfactual import CounterfactualEngine
from app.memory.vector_store import vector_store, MemoryCase
from app.notifications.telegram import notifier
from app.api.routes import router as api_router
from app.api.websocket import telemetry_hub

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
logger = logging.getLogger("neuroquant.main")

aggregator = CandleAggregator(timeframe_minutes=1)
background_tasks = set()
managed_symbols = set()
_last_snapshot_at: datetime | None = None


async def hydrate_runtime_state():
    """Loads persisted RuntimeConfigDB, EpisodicMemoryDB, and PostMortemDB rows into memory."""
    async with AsyncSessionLocal() as session:
        cfg_res = await session.execute(select(RuntimeConfigDB))
        for row in cfg_res.scalars().all():
            if row.key == CONTROL_KEY:
                for key, value in json.loads(row.value).items():
                    if key in ("entries_paused", "emergency_stopped", "flatten_pending", "circuit_breaker_tripped", "circuit_breaker_reason"):
                        setattr(engine_state, key, value)
                continue
            if row.key in {"DATA_PROVIDER", "SLIPPAGE_BPS", "BROKERAGE_PER_ORDER", "TELEGRAM_ENABLED",
                        "MAX_DAILY_LOSS_PCT", "MAX_TRADE_RISK_PCT", "MAX_PORTFOLIO_DRAWDOWN_PCT",
                        "MAX_CONCURRENT_POSITIONS", "MIN_REWARD_RISK_RATIO"}:
                current_val = getattr(settings, row.key)
                try:
                    if isinstance(current_val, bool):
                        setattr(settings, row.key, row.value.lower() == "true")
                    elif isinstance(current_val, int):
                        setattr(settings, row.key, int(row.value))
                    elif isinstance(current_val, float):
                        setattr(settings, row.key, float(row.value))
                    else:
                        setattr(settings, row.key, row.value)
                except ValueError:
                    pass

        if settings.DATA_PROVIDER not in ("mock", "upstox"):
            settings.DATA_PROVIDER = "mock"
        await DoubleEntryLedger(session).get_or_create_account()
        ep_res = await session.execute(select(EpisodicMemoryDB).order_by(EpisodicMemoryDB.created_at))
        for c in ep_res.scalars().all():
            try:
                feats = json.loads(c.features_json or "[]")
            except Exception:
                feats = []
            vector_store.add_case(
                MemoryCase(
                    case_id=c.case_id,
                    instrument=c.instrument,
                    regime=c.regime,
                    features=feats,
                    action=c.action,
                    outcome_pnl=c.outcome_pnl,
                    outcome_won=c.outcome_won,
                    return_r=c.return_r,
                    created_at=c.created_at.isoformat() if c.created_at else "",
                )
            )

        pm_res = await session.execute(select(PostMortemDB).where(select(OrderDB.id).where(
            OrderDB.position_id == PostMortemDB.position_id, OrderDB.decision_id.is_not(None)).exists()).order_by(PostMortemDB.created_at))
        for pm in pm_res.scalars().all():
            calibrator.record_outcome(pm.forecast_prob, pm.won)


async def autonomous_trading_engine_loop():
    """
    Core autonomous orchestration loop.
    Consumes live market data, marks open positions to market,
    evaluates strategy signals, runs risk gates, and executes paper orders.
    """
    logger.info("Starting NeuroQuant Autonomous Trading Engine background loop...")
    await asyncio.sleep(2.0)  # Brief warm-up

    # Backfill recent 1m candles on startup so strategy evaluation works immediately
    for inst in ("NIFTY", "BANKNIFTY"):
        try:
            recent_candles = await asyncio.to_thread(live_feed.fetch_recent_candles, inst, 50)
            loaded = aggregator.seed_history(inst, recent_candles)
            logger.info(f"Startup candle backfill for {inst}: loaded {loaded} historical 1m candles.")
        except Exception as e:
            logger.warning(f"Startup candle backfill failed for {inst}: {e}")

    async for tick in live_feed.stream_ticks(live_interval_seconds=2.0):
        try:
            snapshot = None
            chain = None
            engine_state.last_tick_at = tick.timestamp
            engine_state.ticks_processed += 1
            if settings.RESEARCH_RECORDING_DIR:
                await record(dict(kind="tick", observed_at=datetime.now(IST).isoformat(),
                    tick=tick.model_dump(mode="json"), provider=live_feed.source(), vix=live_feed.vix))

            async with write_lock, AsyncSessionLocal() as session:

                # 2. Feed tick into candle aggregator
                closed_candle = aggregator.process_tick(tick)

                # Broadcast live tick to dashboard
                await telemetry_hub.broadcast("TickReceived", {
                    "instrument": tick.instrument,
                    "ltp": tick.ltp,
                    "bid": tick.bid,
                    "ask": tick.ask,
                    "volume": tick.volume,
                    "vix": live_feed.vix,
                    "vix_change_pct": live_feed.change_pcts.get("VIX", 0.0),
                    "nifty": live_feed.spots.get("NIFTY", 0.0),
                    "nifty_change_pct": live_feed.change_pcts.get("NIFTY", 0.0),
                    "banknifty": live_feed.spots.get("BANKNIFTY", 0.0),
                    "banknifty_change_pct": live_feed.change_pcts.get("BANKNIFTY", 0.0),
                    "timestamp": tick.timestamp.isoformat()
                })

                # 3. If a 1-minute candle closed, evaluate trading opportunities
                if closed_candle and fresh(tick.timestamp) and fresh(live_feed.timestamps.get("VIX")) and not engine_state.emergency_stopped:
                    vwap = aggregator.get_session_vwap(tick.instrument)
                    sess_high = aggregator.session_highs.get(tick.instrument, tick.ltp)
                    sess_low = aggregator.session_lows.get(tick.instrument, tick.ltp)

                    # Fetch real rolling candle history from aggregator
                    history = aggregator.get_history(tick.instrument, limit=50)

                    decision = arbiter.evaluate_opportunity(
                        instrument=tick.instrument,
                        candles=history,
                        vwap=vwap,
                        session_high=sess_high,
                        session_low=sess_low,
                        vix=live_feed.vix
                    )

                    # Persist decision to audit log
                    dec_db = DecisionDB(
                        id=decision.id,
                        instrument=decision.instrument,
                        action=decision.action.value,
                        raw_confidence=decision.raw_confidence,
                        calibrated_probability=decision.calibrated_probability,
                        expected_value_r=decision.expected_value_r,
                        regime=decision.regime,
                        features_json=json.dumps(decision.features),
                        veto_reason=decision.veto_reason,
                        rationale=decision.rationale
                    )
                    session.add(dec_db)
                    await session.commit()

                    await telemetry_hub.broadcast("DecisionEvaluated", {
                        "id": decision.id,
                        "instrument": decision.instrument,
                        "action": decision.action.value,
                        "regime": decision.regime,
                        "calibrated_prob": decision.calibrated_probability,
                        "expected_r": decision.expected_value_r,
                        "rationale": decision.rationale
                    })

                    # 4. If an entry signal was generated, run deterministic Risk Gate
                    if settings.RESEARCH_RECORDING_DIR:
                        snapshot = dict(policy=policy_id(), exit_sampling="managed_books", provider=live_feed.source(),
                            entries_paused=engine_state.entries_paused,
                            tick=tick.model_dump(mode="json"), vix=live_feed.vix,
                            vix_at=live_feed.timestamps["VIX"].isoformat(), vwap=vwap,
                            session_high=sess_high, session_low=sess_low,
                            candles=[c.model_dump(mode="json") for c in history],
                            decision=decision.model_dump(mode="json"), status="NO_TRADE",
                            candidate=False, score_floor=settings.RESEARCH_SCORE_FLOOR)
                    if (
                        decision.action in (DecisionAction.ENTER_LONG, DecisionAction.ENTER_SHORT)
                    ):
                        chain = await live_feed.generate_option_chain(tick.instrument)
                        observed_at = datetime.now(IST)
                        result = await enter_signal(session, decision, tick, chain)
                        if snapshot is not None:
                            audit = await session.get(SignalOutcomeDB, decision.id)
                            snapshot.update(status=audit.status, reason=audit.reason,
                                contract=json.loads(audit.contract_json or "null"),
                                candidate=audit.status == "FILLED" and decision.raw_confidence >= settings.RESEARCH_SCORE_FLOOR)
                            if snapshot["contract"]:
                                watched_contracts(observed_at).add((tick.instrument, snapshot["contract"]["symbol"]))
                            if result:
                                snapshot["position_id"] = result[0].id
                        if result:
                            pos, fill = result
                            await notifier.notify_trade_opened(pos.instrument, fill.side, pos.quantity,
                                pos.entry_price, pos.stop_loss, pos.take_profit, decision.rationale)
                            await telemetry_hub.broadcast("PositionOpened", {"position_id": pos.id,
                                "instrument": pos.instrument, "quantity": pos.quantity, "entry_price": pos.entry_price})
            if snapshot is not None:
                if chain is None:
                    chain = await live_feed.generate_option_chain(tick.instrument)
                    observed_at = datetime.now(IST)
                snapshot.update(observed_at=observed_at.isoformat(),
                    options=[q.model_dump(mode="json") for q in chain])
                await record(snapshot)
        except Exception as e:
            logger.error(f"Error in autonomous engine loop: {e}", exc_info=True)
            await asyncio.sleep(1.0)


async def snapshot_equity(session, now_utc):
    account = await DoubleEntryLedger(session).get_or_create_account()
    positions = await PositionManager(session).get_open_positions()
    unrealized = sum(p.unrealized_pnl for p in positions)
    realized = await session.scalar(select(func.sum(PositionDB.realized_pnl)).where(
        PositionDB.account_id == account.id, PositionDB.status == "CLOSED"))
    equity = round(account.total_equity + unrealized, 2)
    session.add(EquitySnapshotDB(account_id=account.id, equity=equity, unrealized_pnl=round(unrealized, 2),
                                 realized_pnl=round(realized or 0, 2), timestamp=now_utc))
    await session.commit()
    if not engine_state.circuit_breaker_tripped:
        reason = await enforce_loss_limits(session, account.id, equity)
        if reason:
            await notifier.notify_circuit_breaker(reason)


async def manage_contracts():
    global _last_snapshot_at
    while True:
        try:
            async with AsyncSessionLocal() as session:
                positions = await PositionManager(session).get_open_positions()
                shadows = await session.scalars(select(PendingShadowDB))
                symbols = {(p.underlying, p.instrument) for p in [*positions, *shadows]}
            managed_symbols.clear()
            managed_symbols.update(symbols)
            for underlying, symbol in sorted(symbols):
                quote = await live_feed.quote(underlying, symbol)
                if not quote:
                    continue
                async with write_lock, AsyncSessionLocal() as session:
                    seen = datetime.now(IST)
                    if not executable(quote, seen):
                        continue
                    forced = engine_state.flatten_pending
                    updates = await PositionManager(session).update_mark_to_market(
                        symbol, quote.ltp, quote.bid, quote.ask, depth_vol=quote.bid_qty,
                        current_dt=seen, force_flatten=forced, ask_depth=quote.ask_qty, quote_time=quote.quoted_at)
                    for update in updates:
                        if update["action"].startswith("EXITED"):
                            pos = await session.get(PositionDB, update["position_id"])
                            await notifier.notify_trade_closed(pos.instrument, pos.realized_pnl, pos.total_fees, pos.exit_reason)
                    await CounterfactualEngine(session).update_quote(quote, force_flatten=forced)
                if settings.RESEARCH_RECORDING_DIR:
                    await record(dict(kind="mark", observed_at=seen.isoformat(), force_flatten=forced,
                        book=quote.model_dump(mode="json"), updates=updates))
                if updates:
                    await telemetry_hub.broadcast("PositionsMarkedToMarket", {"updates": updates})
            now = utc_now()
            if _last_snapshot_at is None or now - _last_snapshot_at >= timedelta(seconds=30):
                async with write_lock, AsyncSessionLocal() as session:
                    await snapshot_equity(session, now)
                    _last_snapshot_at = now
        except Exception:
            logger.exception("Option position update failed")
        await asyncio.sleep(2)


async def poll_research_contracts():
    # A slow research-only request must not hold the live feed's chain lock.
    feed = LiveMarketDataFeed()
    while True:
        try:
            feed.spots.update(live_feed.spots)
            for underlying, symbol in sorted(watched_contracts(datetime.now(IST)) - managed_symbols):
                book = await feed.quote(underlying, symbol)
                seen = datetime.now(IST)
                if book and executable(book, seen) and (underlying, symbol) not in managed_symbols:
                    await record(dict(kind="coverage", observed_at=seen.isoformat(),
                        book=book.model_dump(mode="json"), updates=[], force_flatten=engine_state.flatten_pending))
        except Exception:
            logger.exception("Research contract polling failed")
        await asyncio.sleep(2)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Initialize Database
    logger.info("Initializing NeuroQuant Database...")
    calibrator.history.clear()
    vector_store.cases.clear()
    await init_db()
    await hydrate_runtime_state()

    # Launch autonomous background runner task
    tasks = [asyncio.create_task(autonomous_trading_engine_loop()), asyncio.create_task(manage_contracts())]
    if settings.RESEARCH_RECORDING_DIR:
        tasks.append(asyncio.create_task(poll_research_contracts()))
    background_tasks.update(tasks)
    try:
        yield
    finally:
        live_feed.stop()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        background_tasks.difference_update(tasks)


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    lifespan=lifespan
)

app.include_router(auth_router)


@app.middleware("http")
async def require_operator(request: Request, call_next):
    if request.url.path.startswith("/api/") and not authorized(request):
        return JSONResponse({"detail": "Operator sign-in required"}, status_code=401)
    if request.url.path.startswith("/api/") and request.method in {"POST", "PATCH", "PUT", "DELETE"}:
        async with write_lock:
            return await call_next(request)
    return await call_next(request)


@app.get("/health")
async def health():
    running = bool(background_tasks) and all(not task.done() for task in background_tasks)
    return JSONResponse({"engine_running": running}, status_code=200 if running else 503)


app.include_router(api_router)


@app.websocket("/ws/telemetry")
async def websocket_telemetry_endpoint(websocket: WebSocket):
    if not authorized(websocket):
        await websocket.close(code=1008)
        return
    await telemetry_hub.connect(websocket)
    try:
        while True:
            # Keepalive receiver
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        telemetry_hub.disconnect(websocket)


# Mount built React frontend assets if dist folder exists
frontend_dist = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "dist"))
if os.path.exists(frontend_dist):
    assets_dir = os.path.join(frontend_dist, "assets")
    if os.path.exists(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        file_path = (Path(frontend_dist) / full_path).resolve()
        if file_path.is_relative_to(Path(frontend_dist).resolve()) and file_path.is_file():
            return FileResponse(file_path)
        return FileResponse(os.path.join(frontend_dist, "index.html"))

