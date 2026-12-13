import json
from datetime import timezone

from app.core.config import settings
from app.core.engine_state import engine_state
from app.data.live_feed import executable, fresh
from app.execution.ledger import DoubleEntryLedger
from app.execution.paper_engine import PaperExecutionEngine
from app.memory.counterfactual import CounterfactualEngine
from app.models.database import SignalOutcomeDB
from app.models.domain import DecisionAction, InstrumentType, Order, OrderSide, OrderType
from app.risk.engine import RiskEngineGate
from app.risk.formulas import calculate_kelly_position_size, calculate_slippage, order_charges


def contract_costs(q, qty, stop, target):
    spread = q.ask - q.bid
    fill = calculate_slippage(q.ask, qty, q.bid, q.ask, "BUY", q.ask_qty)
    entry_fee = order_charges(fill, qty, "BUY")["total_friction"]

    def proceeds(level):
        exit_fill = calculate_slippage(level, qty, level, level + spread, "SELL", q.bid_qty)
        return exit_fill * qty - order_charges(exit_fill, qty, "SELL")["total_friction"]

    cost = fill * qty + entry_fee
    return dict(symbol=q.symbol, quoted_at=q.quoted_at.isoformat(), bid=q.bid, ask=q.ask,
                bid_qty=q.bid_qty, ask_qty=q.ask_qty, quantity=qty, spread=spread,
                modeled_fill=fill, entry_fee=entry_fee, cost=cost, stop=stop, target=target,
                risk=round(cost - proceeds(stop), 2), reward=round(proceeds(target) - cost, 2))


async def enter_signal(session, decision, tick, chain, now=None, state=engine_state, sizing="fixed",
                       max_cost_share=None):
    if decision.action not in (DecisionAction.ENTER_LONG, DecisionAction.ENTER_SHORT):
        return None
    audit = SignalOutcomeDB(decision_id=decision.id, status="PENDING")
    session.add(audit)

    async def skip(status, reason):
        audit.status, audit.reason = status, reason
        await session.commit()

    async def track_rejection(status, reason, costs):
        if not fresh(tick.timestamp, now) or not executable(q, now):
            return await skip("UNPRICEABLE", "Quote expired during evaluation")
        audit.status, audit.reason = status, reason
        await CounterfactualEngine(session).register_rejected_trade(
            decision.id, q.symbol, costs["modeled_fill"], stop, target, "BUY",
            now.astimezone(timezone.utc).replace(tzinfo=None) if now else None)

    kind = InstrumentType.OPTION_CE if decision.action == DecisionAction.ENTER_LONG else InstrumentType.OPTION_PE
    candidates = [q for q in chain if q.underlying == tick.instrument and q.option_type == kind
                  and q.delta and executable(q, now)]
    if not candidates or not fresh(tick.timestamp, now):
        return await skip("UNPRICEABLE", "Missing current index, option book or delta")
    q = min(candidates, key=lambda c: (abs(c.strike - tick.ltp), c.ask - c.bid, c.expiry))
    stop = max(0.05, q.ask - abs(q.delta * (tick.ltp - decision.features["stop_loss"])))
    target = q.ask + abs(q.delta * (decision.features["target"] - tick.ltp))
    account = await DoubleEntryLedger(session).get_or_create_account()
    budget = account.available_cash * settings.MAX_TRADE_RISK_PCT / 100
    max_lots = 10
    if sizing == "kelly":
        qty, _, _ = calculate_kelly_position_size(account.available_cash, q.ask, stop,
            decision.calibrated_probability, target, q.lot_size, settings.MAX_TRADE_RISK_PCT)
        max_lots = qty // q.lot_size
    elif sizing != "fixed":
        raise ValueError("Unknown sizing policy")

    costs = contract_costs(q, q.lot_size, stop, target)
    for lots in range(max_lots, 0, -1):
        costs = contract_costs(q, lots * q.lot_size, stop, target)
        if costs["cost"] <= account.available_cash and 0 < costs["risk"] <= budget:
            break
    else:
        audit.contract_json = json.dumps(costs)
        return await track_rejection("UNSIZED", "One-lot shadow only: sizing policy, cash or risk limit", costs)

    qty = costs["quantity"]
    costs["reward_risk"] = costs["reward"] / costs["risk"]
    probability = decision.calibrated_probability
    costs["heuristic_expected_pnl"] = round(probability * costs["reward"] - (1 - probability) * costs["risk"], 2)
    audit.contract_json = json.dumps(costs)
    order = Order(instrument=q.symbol, side=OrderSide.BUY, order_type=OrderType.MARKET,
                  price=q.ask, quantity=qty, decision_id=decision.id)
    gross_reward = (target - q.ask) * qty
    if max_cost_share is not None and (gross_reward <= 0 or costs["reward"] < gross_reward * (1 - max_cost_share)):
        approved, reason = False, "Modeled costs exceed the candidate share of target profit"
    elif costs["reward_risk"] < settings.MIN_REWARD_RISK_RATIO:
        approved, reason = False, "Option reward-to-risk after modeled entry and exit costs is below minimum"
    else:
        approved, reason = await RiskEngineGate(session, state).evaluate_order_proposal(
            order,
            stop,
            target,
            current_dt=now,
            quote=q,
            underlying=tick.instrument,
            calibrated_prob=decision.calibrated_probability,
            expected_r=decision.expected_value_r,
        )
    if not fresh(tick.timestamp, now) or not executable(q, now):
        return await skip("UNPRICEABLE", "Quote expired during evaluation")
    if not approved:
        return await track_rejection("REJECTED", reason, costs)
    audit.status = "FILLED"
    position, fill = await PaperExecutionEngine(session).execute_entry_order(
        order, q.bid, q.ask, stop, target, tick.instrument, depth_vol=q.ask_qty, event_time=now)
    if not position:
        return await skip("REJECTED", fill.rejection_reason)
    return position, fill
