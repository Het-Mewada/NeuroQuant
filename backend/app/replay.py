"""Replay chronological observations against a private in-memory workspace."""
import argparse
import asyncio
from collections import Counter
from datetime import timezone
import json
from pathlib import Path
from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.engine_state import EngineRuntimeState
from app.data.aggregator import CandleAggregator
from app.data.live_feed import IST, executable
from app.decision.arbiter import DecisionArbiter
from app.execution.entry import enter_signal
from app.execution.ledger import DoubleEntryLedger
from app.execution.position_manager import PositionManager
from app.models.database import Base, DecisionDB, EquitySnapshotDB, PositionDB, SignalOutcomeDB
from app.models.domain import OptionContract, Tick
from app.memory.counterfactual import CounterfactualEngine
from app.risk.engine import enforce_loss_limits


class Observation(BaseModel):
    timestamp: AwareDatetime
    instrument: Literal["NIFTY", "BANKNIFTY"]
    ltp: float = Field(gt=0, allow_inf_nan=False)
    volume: int = Field(default=0, ge=0)
    vix: float = Field(gt=0, allow_inf_nan=False)
    options: list[OptionContract]


def observations(lines):
    previous = None
    for number, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            event = Observation.model_validate_json(line)
            if previous and event.timestamp < previous:
                raise ValueError("observations must be chronological")
            for q in event.options:
                if not q.quoted_at or not q.quoted_at.tzinfo or q.quoted_at > event.timestamp:
                    raise ValueError("option quotes require an observed timestamp at or before the event")
                kind = q.option_type.value.removeprefix("OPTION_")
                expected = f"{event.instrument}_{q.expiry}_{q.strike:g}_{kind}"
                if (kind not in ("CE", "PE") or q.symbol != expected or q.underlying != event.instrument
                        or q.lot_size <= 0 or q.expiry < event.timestamp.astimezone(IST).date().isoformat()):
                    raise ValueError("invalid option identity, expiry or lot size")
            previous = event.timestamp
        except ValueError as exc:
            raise ValueError(f"Line {number}: {exc}") from exc
        yield event


async def replay(lines, sizing="fixed", exit_policy="book", trailing=True):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            return await evaluate(session, observations(lines), sizing, exit_policy, trailing)
    finally:
        await engine.dispose()


async def evaluate(session, events, sizing, exit_policy, trailing):
    candles, arbiter = CandleAggregator(), DecisionArbiter()
    manager = PositionManager(session, update_memory=False, exit_policy=exit_policy, trailing=trailing)
    state = EngineRuntimeState()
    shadows = CounterfactualEngine(session)
    account = await DoubleEntryLedger(session).get_or_create_account()
    actions = Counter()
    count = 0
    max_dd = 0.0
    peak = account.total_equity
    last_snapshot = None
    for event in events:
        count += 1
        now = event.timestamp.astimezone(IST)
        stamp = now.astimezone(timezone.utc).replace(tzinfo=None)
        tick = Tick(instrument=event.instrument, timestamp=now, ltp=event.ltp, volume=event.volume)
        for quote in event.options:
            if executable(quote, now):
                await manager.update_mark_to_market(quote.symbol, quote.ltp, quote.bid, quote.ask,
                                                    current_dt=now, depth_vol=quote.bid_qty, ask_depth=quote.ask_qty)
                await shadows.update_quote(quote, now, exit_policy=exit_policy, trailing=trailing)
        closed = candles.process_tick(tick)
        if closed:
            decision = arbiter.evaluate_opportunity(event.instrument, candles.get_history(event.instrument),
                candles.get_session_vwap(event.instrument), candles.session_highs[event.instrument],
                candles.session_lows[event.instrument], event.vix)
            actions[decision.action.value] += 1
            session.add(DecisionDB(id=decision.id, timestamp=stamp, instrument=event.instrument,
                action=decision.action.value, regime=decision.regime, raw_confidence=decision.raw_confidence,
                calibrated_probability=decision.calibrated_probability, expected_value_r=decision.expected_value_r,
                features_json=json.dumps(decision.features), rationale=decision.rationale, veto_reason=decision.veto_reason))
            await session.commit()
            await enter_signal(session, decision, tick, event.options, now, state, sizing)
        await session.refresh(account)
        open_positions = await manager.get_open_positions()
        unrealized = sum(p.unrealized_pnl for p in open_positions)
        equity = account.total_equity + unrealized
        peak = max(peak, equity)
        max_dd = max(max_dd, (peak - equity) / peak * 100)
        if last_snapshot is None or (stamp - last_snapshot).total_seconds() >= 30:
            session.add(EquitySnapshotDB(account_id=account.id, equity=equity, timestamp=stamp,
                                         unrealized_pnl=unrealized))
            await session.commit()
            await enforce_loss_limits(session, account.id, equity, now, state)
            last_snapshot = stamp
    if not count:
        raise ValueError("No observations in recording")
    closed = list(await session.scalars(select(PositionDB).where(PositionDB.status == "CLOSED")))
    outcomes = Counter(await session.scalars(select(SignalOutcomeDB.status)))
    return {"entry_outcomes": dict(outcomes), "closed_trade_fees": round(sum(p.total_fees for p in closed), 2),
            "observations": count, "decisions": dict(actions), "closed_trades": len(closed),
            "open_trades": len(open_positions), "realized_pnl": round(sum(p.realized_pnl for p in closed), 2),
            "unrealized_pnl_at_last_mark": round(unrealized, 2), "ending_marked_equity": round(equity, 2),
            "max_drawdown_pct": round(max_dd, 4),
            "win_rate_pct": round(100 * sum(p.realized_pnl > 0 for p in closed) / len(closed), 2) if closed else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path)
    parser.add_argument("--compare", action="store_true", help="Replay four policies on the same recording")
    args = parser.parse_args()
    try:
        with args.recording.open(encoding="utf-8") as lines:
            if args.compare:
                result = {}
                for label, sizing, exits, trailing in (
                    ("fixed_book", "fixed", "book", True), ("kelly_book", "kelly", "book", True),
                    ("fixed_last", "fixed", "last", True), ("fixed_book_no_trail", "fixed", "book", False)):
                    lines.seek(0)
                    result[label] = asyncio.run(replay(lines, sizing, exits, trailing))
            else:
                result = asyncio.run(replay(lines))
            print(json.dumps(result, indent=2))
    except (OSError, ValueError) as exc:
        parser.exit(2, f"{exc}\n")


if __name__ == "__main__":
    main()
