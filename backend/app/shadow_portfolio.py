"""Independent capital-constrained portfolios on the recorded forward decision stream."""
from collections import Counter
from datetime import datetime, timezone
from heapq import merge
import json

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import settings
from app.core.engine_state import EngineRuntimeState
from app.data.live_feed import IST
from app.execution.entry import enter_signal
from app.execution.ledger import DoubleEntryLedger
from app.execution.position_manager import PositionManager
from app.models.database import Base, EquitySnapshotDB, PositionDB, SignalOutcomeDB
from app.models.domain import DecisionRecord, OptionContract, Tick
from app.research import read_marks
from app.risk.engine import enforce_loss_limits
from app.risk.formulas import fill_impact_multiplier


def signals(path):
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row.get("exit_sampling") != "managed_books":
                raise ValueError("Independent portfolios require managed-book recordings")
            if row["decision"]["action"] in ("ENTER_LONG", "ENTER_SHORT"):
                yield datetime.fromisoformat(row["observed_at"]).astimezone(IST), "signal", row


async def evaluate(session, paths, candidate):
    state = EngineRuntimeState()
    manager = PositionManager(session, update_memory=False, trailing=settings.RESEARCH_TRAILING if candidate else True)
    account = await DoubleEntryLedger(session).get_or_create_account()
    peak = equity = account.total_equity
    max_drawdown = 0
    last_snapshot = None
    active = {}
    gaps = Counter()
    outcomes = Counter()
    rejections = Counter()
    independent_fills = 0
    for path in paths:
        marks = ((seen, "mark", (q, data)) for seen, q, data in read_marks(path.with_suffix(".marks.jsonl")))
        for seen, kind, data in merge(signals(path), marks, key=lambda e: e[0]):
            if kind == "signal":
                if not data.get("contract"):
                    outcomes["untracked_or_unpriceable"] += 1
                    continue
                if candidate and data["decision"]["raw_confidence"] < settings.RESEARCH_SCORE_FLOOR:
                    outcomes["score_filter"] += 1
                    continue
                state.entries_paused = data.get("entries_paused", False)
                decision = DecisionRecord.model_validate(data["decision"])
                result = await enter_signal(session, decision, Tick.model_validate(data["tick"]),
                    [OptionContract.model_validate(q) for q in data["options"]], seen, state,
                    max_cost_share=settings.RESEARCH_MAX_COST_SHARE if candidate else None)
                if result:
                    position, _ = result
                    active.setdefault(position.instrument, seen)
                    outcomes["filled"] += 1
                    independent_fills += int(data["status"] != "FILLED")
                else:
                    outcomes["gate_or_data_rejection"] += 1
                    audit = await session.get(SignalOutcomeDB, decision.id)
                    rejections[audit.reason or audit.status] += 1
            else:
                q, mark = data
                if q.symbol not in active:
                    continue
                if (seen - active[q.symbol]).total_seconds() > settings.MAX_QUOTE_AGE_SECONDS:
                    gaps[q.symbol] += 1
                active[q.symbol] = seen
                await manager.update_mark_to_market(q.symbol, q.ltp, q.bid, q.ask, current_dt=seen,
                    depth_vol=q.bid_qty, ask_depth=q.ask_qty, quote_time=q.quoted_at,
                    force_flatten=mark.get("force_flatten", False))
            positions = await manager.get_open_positions()
            active = {p.instrument: active[p.instrument] for p in positions}
            unrealized = sum(p.unrealized_pnl for p in positions)
            await session.refresh(account)
            equity = account.total_equity + unrealized
            peak = max(peak, equity)
            max_drawdown = max(max_drawdown, 100 * (peak-equity) / peak)
            if last_snapshot is None or (seen-last_snapshot).total_seconds() >= 30:
                session.add(EquitySnapshotDB(account_id=account.id, equity=equity, unrealized_pnl=unrealized,
                    timestamp=seen.astimezone(timezone.utc).replace(tzinfo=None)))
                await session.commit()
                await enforce_loss_limits(session, account.id, equity, seen, state)
                last_snapshot = seen
    closed = list(await session.scalars(select(PositionDB).where(PositionDB.status == "CLOSED")))
    return dict(outcomes=dict(outcomes), rejection_reasons=dict(rejections), fills_skipped_by_live_engine=independent_fills,
                closed=len(closed), open=len(await manager.get_open_positions()),
                cash=round(account.available_cash, 2), ending_marked_equity=round(equity, 2),
                realized_net=round(sum(p.realized_pnl for p in closed), 2),
                closed_fees=round(sum(p.total_fees for p in closed), 2),
                max_marked_drawdown_pct=round(max_drawdown, 4), quote_gaps=dict(gaps),
                circuit_breaker=state.circuit_breaker_reason)


async def compare(paths):
    reports = {}
    if not paths:
        return reports
    for name in ("current", "candidate"):
        for multiplier in (1, 2):
            engine = create_async_engine("sqlite+aiosqlite:///:memory:")
            token = fill_impact_multiplier.set(multiplier)
            try:
                async with engine.begin() as conn:
                    await conn.run_sync(Base.metadata.create_all)
                async with async_sessionmaker(engine, expire_on_commit=False)() as session:
                    reports[f"{name}_{multiplier}x_fill_impact"] = await evaluate(session, paths, name == "candidate")
            finally:
                fill_impact_multiplier.reset(token)
                await engine.dispose()
    return reports
