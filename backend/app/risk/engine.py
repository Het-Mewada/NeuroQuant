from typing import Optional
from datetime import datetime
import asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import settings
from app.core.engine_state import engine_state, persist_controls
from app.risk.equity import equity_metrics
from app.risk.formulas import calculate_slippage, order_charges
from app.core.state_machine import market_lifecycle
from app.models.database import AccountDB, PositionDB
from app.models.domain import Order, PositionStatus


class RiskEngineGate:
    """
    Deterministic capital safety engine.
    Has absolute veto authority over the Decision Engine and Machine Learning signals.
    """

    def __init__(self, session: AsyncSession, state=engine_state):
        self.session = session
        self.state = state

    async def evaluate_order_proposal(
        self,
        order: Order,
        stop_loss: float,
        target: float,
        account_id: str = "default_user",
        current_dt: Optional[datetime] = None,
        quote=None,
        underlying: Optional[str] = None,
        calibrated_prob: Optional[float] = None,
        expected_r: Optional[float] = None,
    ) -> tuple[bool, Optional[str]]:
        """
        Runs exhaustive pre-trade risk checks. Returns (Approved: bool, Reason: str).
        """
        # 1. Circuit Breaker Check
        if self.state.emergency_stopped or self.state.entries_paused or self.state.circuit_breaker_tripped:
            return False, self.state.circuit_breaker_reason or "Order entry is paused"

        # 2. Market Schedule Check
        can_trade, schedule_msg = await asyncio.to_thread(market_lifecycle.can_open_new_position, current_dt.astimezone(market_lifecycle.tz) if current_dt else None)
        if not can_trade:
            return False, f"Schedule rejection: {schedule_msg}"

        # 3. Account Health & Daily Drawdown Check
        acc_result = await self.session.execute(select(AccountDB).where(AccountDB.id == account_id))
        account = acc_result.scalars().first()
        if not account:
            return False, "Account record missing in ledger."

        # Fetch open positions
        pos_result = await self.session.execute(
            select(PositionDB).where(
                PositionDB.account_id == account_id,
                PositionDB.status == PositionStatus.OPEN.value
            )
        )
        open_positions = pos_result.scalars().all()

        equity = account.total_equity + sum(p.unrealized_pnl for p in open_positions)
        reason = await enforce_loss_limits(self.session, account_id, equity, current_dt, self.state)
        if reason:
            return False, reason
        if len(open_positions) >= settings.MAX_CONCURRENT_POSITIONS:
            return False, f"Maximum concurrent positions ({settings.MAX_CONCURRENT_POSITIONS}) reached."

        # Check per-underlying exposure & cross-index correlation guards
        target_underlying = underlying or order.instrument.split("_")[0]
        new_opt_side = "CE" if order.instrument.endswith("_CE") else ("PE" if order.instrument.endswith("_PE") else None)

        for pos in open_positions:
            pos_underlying = pos.underlying or pos.instrument.split("_")[0]
            if pos_underlying == target_underlying:
                return False, (
                    f"Open position already exists for {target_underlying} ({pos.instrument}); "
                    "blocking duplicate or conflicting CE/PE entry."
                )

            # Another index is already open: require high conviction & aligned direction
            existing_opt_side = "CE" if pos.instrument.endswith("_CE") else ("PE" if pos.instrument.endswith("_PE") else None)
            if new_opt_side and existing_opt_side and new_opt_side != existing_opt_side:
                return False, (
                    f"Cross-index directional conflict: holding {pos.instrument} "
                    f"while attempting opposite {order.instrument}."
                )
            if calibrated_prob is not None and calibrated_prob < 0.64:
                return False, (
                    f"Dual-index exposure requires high confidence (P(Win) >= 64%, got {calibrated_prob*100:.1f}%) "
                    f"while {pos.instrument} is already open."
                )
            if expected_r is not None and expected_r < 0.25:
                return False, (
                    f"Dual-index exposure requires strong expectancy (E[R] >= 0.25, got {expected_r:.2f}) "
                    f"while {pos.instrument} is already open."
                )

        # 4. Cash and Margin Availability Check
        buy = order.side.value == "BUY"
        fill = calculate_slippage(order.price, order.quantity, quote.bid, quote.ask, order.side.value,
                                  quote.ask_qty if buy else quote.bid_qty) if quote else order.price
        if not (stop_loss < fill < target if buy else target < fill < stop_loss):
            return False, "Modeled fill lies outside the stop and target"
        entry_fee = order_charges(fill, order.quantity, order.side.value)["total_friction"]
        order_cost = fill * order.quantity + entry_fee
        if account.available_cash < order_cost:
            return False, f"Insufficient available cash: Required ₹{order_cost:,.2f}, Available: ₹{account.available_cash:,.2f}"

        # 5. Risk-Reward Ratio Sanity Check
        exit_side = "SELL" if buy else "BUY"
        stop_fees = order_charges(stop_loss, order.quantity, exit_side)["total_friction"] + entry_fee
        target_fees = order_charges(target, order.quantity, exit_side)["total_friction"] + entry_fee
        per_unit_risk = abs(fill - stop_loss) + stop_fees / order.quantity
        per_unit_reward = abs(target - fill) - target_fees / order.quantity
        if per_unit_risk <= 0.05:
            return False, "Invalid stop loss: Risk distance is near zero."

        rr_ratio = per_unit_reward / per_unit_risk
        if rr_ratio < settings.MIN_REWARD_RISK_RATIO:
            return False, f"Reward-to-risk ({rr_ratio:.2f}) is below minimum acceptable {settings.MIN_REWARD_RISK_RATIO}:1"

        # 6. Single-Trade Maximum Capital Risk Check
        trade_risk_rupees = per_unit_risk * order.quantity
        max_allowed_trade_risk = account.total_equity * (settings.MAX_TRADE_RISK_PCT / 100.0)
        if trade_risk_rupees > max_allowed_trade_risk:
            return False, f"Single-trade risk (₹{trade_risk_rupees:,.2f}) exceeds max allowed (₹{max_allowed_trade_risk:,.2f})"

        return True, "Risk checks passed successfully."



async def enforce_loss_limits(session, account_id, equity, current_dt=None, state=engine_state):
    daily_pnl, opening, drawdown, _ = await equity_metrics(session, account_id, equity, current_dt)
    reason = None
    if daily_pnl < 0 and -daily_pnl >= max(0, opening) * settings.MAX_DAILY_LOSS_PCT / 100:
        reason = "Daily loss limit reached"
    elif drawdown >= settings.MAX_PORTFOLIO_DRAWDOWN_PCT:
        reason = "Portfolio drawdown limit reached"
    if reason:
        await persist_controls(session, state, circuit_breaker_tripped=True, circuit_breaker_reason=reason)
    return reason
