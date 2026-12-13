from datetime import datetime, timezone
from typing import List, Optional
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.database import PositionDB
from app.models.domain import PositionStatus, PositionDirection
from app.execution.paper_engine import PaperExecutionEngine
from app.core.state_machine import market_lifecycle


def exit_decision(direction, price, entry, stop, target, opened_at, now, force_flatten=False, trailing=True):
    sign = 1 if direction == "LONG" else -1
    if sign * (price - stop) <= 0:
        return "EXITED_SL", stop
    if sign * (price - target) >= 0:
        return "EXITED_TP", stop
    opened_day = opened_at.replace(tzinfo=timezone.utc).astimezone(market_lifecycle.tz).date()
    if force_flatten:
        return "EXITED_EMERGENCY", stop
    if now.date() > opened_day or market_lifecycle.should_force_exit_intraday(now):
        return "EXITED_EOD_SQUAREOFF", stop
    if trailing and sign * (price - entry) >= abs(target - entry) * 0.5:
        candidate = round(entry + (price - entry) * 0.5, 2)
        if sign * (candidate - stop) > 0:
            stop = candidate
    return None, stop


class PositionManager:
    """
    Tracks and manages active positions, mark-to-market updates,
    trailing stop-loss evaluation, and autonomous/manual exits.
    """

    def __init__(self, session: AsyncSession, update_memory=True, exit_policy="book", trailing=True):
        self.exit_policy = exit_policy
        self.trailing = trailing
        self.session = session
        self.engine = PaperExecutionEngine(session, update_memory=update_memory)

    async def get_open_positions(self, account_id: str = "default_user") -> List[PositionDB]:
        result = await self.session.execute(
            select(PositionDB).where(
                PositionDB.account_id == account_id,
                PositionDB.status == PositionStatus.OPEN.value
            )
        )
        return list(result.scalars().all())

    async def update_mark_to_market(
        self,
        instrument: str,
        current_ltp: float,
        bid: float,
        ask: float,
        account_id: str = "default_user",
        current_dt: Optional[datetime] = None,
        depth_vol: int = 500,
        force_flatten: bool = False,
        quote_time: Optional[datetime] = None,
        ask_depth: Optional[int] = None
    ) -> List[dict]:
        """
        Updates unrealized PnL for matching positions and triggers autonomous exits if SL/TP hit.
        """
        open_positions = await self.get_open_positions(account_id)
        updates = []

        for pos in open_positions:
            if pos.instrument != instrument:
                continue

            mark = quote_time or current_dt or datetime.now(timezone.utc)
            pos.marked_at = mark.astimezone(timezone.utc).replace(tzinfo=None)
            exit_depth = ask_depth if pos.direction == 'SHORT' and ask_depth is not None else depth_vol
            price = current_ltp if self.exit_policy == "last" else (bid if pos.direction == "LONG" else ask)
            pos.current_price = price
            if pos.direction == PositionDirection.LONG.value:
                pos.unrealized_pnl = round((price - pos.entry_price) * pos.quantity - pos.total_fees, 2)
                price_excursion = price - pos.entry_price
            else:
                pos.unrealized_pnl = round((pos.entry_price - price) * pos.quantity - pos.total_fees, 2)
                price_excursion = pos.entry_price - price

            if price_excursion > (pos.max_favorable_excursion or 0.0):
                pos.max_favorable_excursion = round(price_excursion, 2)
            if price_excursion < 0 and abs(price_excursion) > (pos.max_adverse_excursion or 0.0):
                pos.max_adverse_excursion = round(abs(price_excursion), 2)

            now = current_dt or market_lifecycle.get_current_ist_time()
            action, pos.stop_loss = exit_decision(pos.direction, price, pos.entry_price, pos.stop_loss,
                pos.take_profit, pos.opened_at, now, force_flatten, self.trailing)
            if action:
                fill = await self.engine.execute_exit_order(pos, bid, ask, action, pos.account_id,
                    event_time=current_dt, depth_vol=exit_depth)
                updates.append({"position_id": pos.id, "action": action, "price": fill.price})
                continue
            updates.append({"position_id": pos.id, "action": "MTM_UPDATE", "unrealized_pnl": pos.unrealized_pnl})

        await self.session.commit()
        return updates

    async def manual_exit_position(
        self,
        position_id: str,
        bid: float,
        ask: float,
        account_id: str = "default_user",
        depth_vol: int = 500,
        reason: str = "Manual exit"
    ) -> tuple[bool, str]:
        """
        Manually liquidates an open position on demand from the dashboard.
        """
        result = await self.session.execute(
            select(PositionDB).where(
                PositionDB.id == position_id,
                PositionDB.account_id == account_id,
                PositionDB.status == PositionStatus.OPEN.value
            )
        )
        pos = result.scalars().first()
        if not pos:
            return False, "Position not found or already closed."

        await self.engine.execute_exit_order(
            position=pos,
            bid=bid,
            ask=ask,
            exit_reason=reason, depth_vol=depth_vol,
            account_id=pos.account_id
        )
        return True, f"Successfully liquidated position {pos.instrument} at market."
