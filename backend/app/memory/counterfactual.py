from app.core.clock import utc_now
import json
from datetime import timezone
from app.core.state_machine import market_lifecycle
from app.execution.position_manager import exit_decision
from app.risk.formulas import calculate_slippage, order_charges
from app.models.database import SignalOutcomeDB
from sqlalchemy import select
from app.models.database import CounterfactualDB, PendingShadowDB


class CounterfactualEngine:
    def __init__(self, session):
        self.session = session

    async def register_rejected_trade(self, decision_id, instrument, shadow_entry_price, stop_loss, target, side, started_at=None):
        self.session.add(PendingShadowDB(decision_id=decision_id, instrument=instrument,
                                         underlying=instrument.split("_")[0], entry=shadow_entry_price,
                                         stop=stop_loss, target=target, side=side, started_at=started_at or utc_now()))
        await self.session.commit()

    async def update_quote(self, quote, now=None, force_flatten=False, exit_policy="book", trailing=True):
        now = now or market_lifecycle.get_current_ist_time()
        stamp = now.astimezone(timezone.utc).replace(tzinfo=None)
        rows = await self.session.scalars(select(PendingShadowDB).where(PendingShadowDB.instrument == quote.symbol))
        for trade in rows:
            age = int((stamp - trade.started_at).total_seconds())
            if age < 0:
                continue
            audit = await self.session.get(SignalOutcomeDB, trade.decision_id)
            if audit and audit.contract_json:
                costs = json.loads(audit.contract_json)
                qty = costs["quantity"]
                price = quote.bid if exit_policy == "book" else quote.ltp
                action, trade.stop = exit_decision("LONG", price, trade.entry, trade.stop, trade.target,
                    trade.started_at, now, force_flatten, trailing)
                if not action:
                    continue
                exit_price = calculate_slippage(price, qty, quote.bid, quote.ask, "SELL", quote.bid_qty)
                fees = costs["entry_fee"] + order_charges(exit_price, qty, "SELL")["total_friction"]
                pnl = exit_price - trade.entry - fees / qty
            else:
                # Legacy shadows have no recorded size or entry fees.
                exit_price = quote.ltp
                if min(trade.stop, trade.target) < exit_price < max(trade.stop, trade.target) and age < 3600:
                    continue
                pnl = (exit_price - trade.entry) * (1 if trade.side == "BUY" else -1)
            self.session.add(CounterfactualDB(id=trade.decision_id, decision_id=trade.decision_id,
                instrument=quote.symbol, shadow_entry_price=trade.entry, shadow_exit_price=exit_price,
                hypothetical_pnl=round(pnl, 2), hypothetical_pnl_pct=round(100 * pnl / trade.entry, 2),
                tracking_duration_sec=age, evaluated_at=stamp))
            await self.session.delete(trade)
        await self.session.commit()
