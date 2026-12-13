from app.core.clock import utc_now
import json
import uuid
from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.database import (
    PositionDB,
    OrderDB,
    DecisionDB,
    PostMortemDB,
    EpisodicMemoryDB,
)
from app.models.domain import (
    Order, Position, OrderStatus, PositionStatus, OrderSide, PositionDirection
)
from app.risk.formulas import calculate_slippage, order_charges
from app.execution.ledger import DoubleEntryLedger
from app.decision.calibration import calibrator
from app.memory.post_mortem import post_mortem
from app.memory.vector_store import vector_store, MemoryCase


class PaperExecutionEngine:
    """
    Simulated order fill engine featuring realistic slippage, regulatory Indian F&O fees,
    and double-entry ledger settlement.
    """

    def __init__(self, session: AsyncSession, update_memory=True):
        self.session = session
        self.update_memory = update_memory
        self.ledger = DoubleEntryLedger(session)

    async def execute_entry_order(
        self,
        order: Order,
        bid: float,
        ask: float,
        stop_loss: float,
        take_profit: float,
        underlying: str,
        account_id: str = "default_user",
        depth_vol: int = 500,
        event_time: Optional[datetime] = None
    ) -> tuple[Optional[PositionDB], OrderDB]:
        """
        Executes a paper order to open a new position.
        """
        stamp = event_time.astimezone(timezone.utc).replace(tzinfo=None) if event_time else utc_now()
        existing = await self.session.get(OrderDB, order.id)
        if existing:
            position = await self.session.get(PositionDB, existing.position_id) if existing.position_id else None
            return position, existing
        fill_price = calculate_slippage(
            order_price=order.price,
            quantity=order.quantity,
            bid=bid,
            ask=ask,
            order_side=order.side.value,
            depth_vol=depth_vol
        )
        slippage_paid = round(abs(fill_price - order.price) * order.quantity, 2)
        total_order_cost = round(fill_price * order.quantity, 2)

        entry_fee = order_charges(fill_price, order.quantity, order.side.value)["total_friction"]

        # Reserve margin in ledger
        margin_reserved = await self.ledger.reserve_margin(
            account_id=account_id,
            amount=total_order_cost,
            order_id=order.id
        )
        if not margin_reserved:
            order.status = OrderStatus.REJECTED
            order.rejection_reason = "Insufficient funds to reserve margin"
            order_db = OrderDB(
                id=order.id,
                decision_id=order.decision_id,
                instrument=order.instrument,
                side=order.side.value,
                order_type=order.order_type.value,
                price=order.price,
                quantity=order.quantity,
                status=OrderStatus.REJECTED.value,
                rejection_reason=order.rejection_reason
            )
            self.session.add(order_db)
            await self.session.commit()
            return None, order_db

        # Order filled
        order.status = OrderStatus.FILLED
        order.executed_at = stamp
        order.slippage_paid = slippage_paid
        order.fee_incurred = entry_fee

        order_db = OrderDB(
            id=order.id,
            position_id=order.position_id,
            decision_id=order.decision_id,
            instrument=order.instrument,
            side=order.side.value,
            order_type=order.order_type.value,
            price=fill_price,
            quantity=order.quantity,
            status=OrderStatus.FILLED.value,
            slippage_paid=slippage_paid,
            fee_incurred=entry_fee,
            submitted_at=stamp if event_time else order.submitted_at,
            executed_at=order.executed_at
        )
        self.session.add(order_db)

        # Create Open Position
        pos_id = str(uuid.uuid4())
        order_db.position_id = pos_id

        position_db = PositionDB(
            id=pos_id,
            account_id=account_id,
            instrument=order.instrument,
            underlying=underlying,
            direction=PositionDirection.LONG.value if order.side == OrderSide.BUY else PositionDirection.SHORT.value,
            quantity=order.quantity,
            entry_price=fill_price,
            current_price=fill_price,
            stop_loss=stop_loss,
            initial_stop_loss=stop_loss,
            take_profit=take_profit,
            capital_allocated=total_order_cost,
            unrealized_pnl=-entry_fee,
            realized_pnl=0.0,
            total_fees=entry_fee,
            status=PositionStatus.OPEN.value,
            opened_at=stamp
        )
        self.session.add(position_db)
        await self.session.commit()
        await self.session.refresh(position_db)
        return position_db, order_db

    async def execute_exit_order(
        self,
        position: PositionDB,
        bid: float,
        ask: float,
        exit_reason: str,
        account_id: str = "default_user",
        depth_vol: int = 500,
        event_time: Optional[datetime] = None
    ) -> OrderDB:
        """
        Executes a paper exit order, liquidates position, settles P&L and fees in ledger.
        """
        stamp = event_time.astimezone(timezone.utc).replace(tzinfo=None) if event_time else utc_now()
        exit_id = str(uuid.uuid5(uuid.NAMESPACE_URL, "neuroquant:exit:" + position.id))
        claimed = await self.session.execute(
            update(PositionDB).where(PositionDB.id == position.id, PositionDB.status == PositionStatus.OPEN.value)
            .values(status=PositionStatus.CLOSED.value)
        )
        if not claimed.rowcount:
            existing = await self.session.scalar(select(OrderDB).where(
                OrderDB.position_id == position.id, OrderDB.id == exit_id))
            if existing:
                return existing
            raise ValueError("Position has already been settled")
        exit_side = OrderSide.SELL if position.direction == PositionDirection.LONG.value else OrderSide.BUY
        fill_price = calculate_slippage(
            order_price=position.current_price,
            quantity=position.quantity,
            bid=bid,
            ask=ask,
            order_side=exit_side.value,
            depth_vol=depth_vol
        )

        exit_fee = order_charges(fill_price, position.quantity, exit_side.value)["total_friction"]
        total_fees = round(position.total_fees + exit_fee, 2)

        # Gross P&L
        if position.direction == PositionDirection.LONG.value:
            gross_pnl = (fill_price - position.entry_price) * position.quantity
        else:
            gross_pnl = (position.entry_price - fill_price) * position.quantity

        gross_pnl = round(gross_pnl, 2)
        net_pnl = round(gross_pnl - total_fees, 2)

        # Release reserved margin and settle PnL
        await self.ledger.release_margin(
            account_id=account_id,
            amount=position.capital_allocated,
            order_id=position.id
        )
        await self.ledger.settle_trade(
            account_id=account_id,
            realized_pnl=gross_pnl,
            fees=total_fees,
            position_id=position.id
        )

        # Update position record
        position_entry_fee = position.total_fees
        position_mark = position.current_price
        position.current_price = fill_price
        position.status = PositionStatus.CLOSED.value
        position.realized_pnl = net_pnl
        position.unrealized_pnl = 0.0
        position.total_fees = total_fees
        position.exit_reason = exit_reason
        position.closed_at = stamp

        exit_order = OrderDB(
            id=exit_id,
            position_id=position.id,
            instrument=position.instrument,
            side=exit_side.value,
            order_type="MARKET",
            price=fill_price,
            quantity=position.quantity,
            status=OrderStatus.FILLED.value,
            fee_incurred=round(total_fees - position_entry_fee, 2),
            slippage_paid=round(abs(fill_price - position_mark) * position.quantity, 2),
            executed_at=stamp,
            submitted_at=stamp
        )
        self.session.add(exit_order)

        # Post-Mortem Attribution, Calibration Outcome & Episodic Memory
        mfe = float(position.max_favorable_excursion or 0.0)
        mae = float(position.max_adverse_excursion or 0.0)
        if mfe == 0.0 and net_pnl > 0:
            mfe = abs(fill_price - position.entry_price)
        if mae == 0.0 and net_pnl < 0:
            mae = abs(fill_price - position.entry_price)

        pm = post_mortem.analyze_trade(position, mae, mfe)

        # Lookup entry decision to recover calibrated forecast probability and features
        forecast_prob = 0.50
        regime = "UNKNOWN"
        feature_vec = []
        entry_ord_res = await self.session.execute(
            select(OrderDB).where(OrderDB.position_id == position.id, OrderDB.id != exit_id).order_by(OrderDB.submitted_at)
        )
        entry_order = entry_ord_res.scalars().first()
        if entry_order and entry_order.decision_id:
            dec_res = await self.session.execute(
                select(DecisionDB).where(DecisionDB.id == entry_order.decision_id)
            )
            dec = dec_res.scalars().first()
            if dec:
                forecast_prob = float(dec.calibrated_probability)
                regime = dec.regime
                try:
                    f_dict = json.loads(dec.features_json or "{}")
                    feature_vec = [float(v) for v in f_dict.values() if isinstance(v, (int, float))]
                except Exception:
                    feature_vec = []

        won = bool(pm["won"])

        risk_dist = max(0.05, abs(position.entry_price - (position.initial_stop_loss or position.stop_loss)) * position.quantity)
        return_r = round(net_pnl / risk_dist, 2)

        pm_db = PostMortemDB(
            id=str(uuid.uuid4()),
            position_id=position.id,
            instrument=position.instrument,
            realized_pnl=net_pnl,
            won=won,
            verdict=pm["verdict"],
            fee_drag_pct=pm["fee_drag_pct"],
            mae_ratio=pm["mae_ratio"],
            mfe_ratio=pm["mfe_ratio"],
            forecast_prob=forecast_prob,
            insight=pm["insight"],
        )
        self.session.add(pm_db)

        case_id = str(uuid.uuid4())
        created_iso = stamp.isoformat()
        case = MemoryCase(
                case_id=case_id,
                instrument=position.instrument,
                regime=regime,
                features=feature_vec,
                action=position.direction,
                outcome_pnl=net_pnl,
                outcome_won=won,
                return_r=return_r,
                created_at=created_iso,
            )
        self.session.add(
            EpisodicMemoryDB(
                case_id=case_id,
                instrument=position.instrument,
                regime=regime,
                features_json=json.dumps(feature_vec),
                action=position.direction,
                outcome_pnl=net_pnl,
                outcome_won=won,
                return_r=return_r,
            )
        )

        await self.session.commit()
        if self.update_memory:
            vector_store.add_case(case)
            if entry_order and entry_order.decision_id:
                calibrator.record_outcome(forecast_prob, won)
        return exit_order
