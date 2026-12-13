from datetime import datetime
import zoneinfo
import pytest
from app.models.domain import Order, OrderSide, OrderType, PositionStatus
from app.execution.ledger import DoubleEntryLedger
from app.execution.paper_engine import PaperExecutionEngine
from app.execution.position_manager import PositionManager
from app.risk.engine import RiskEngineGate


@pytest.mark.asyncio
async def test_full_trade_lifecycle_and_ledger_invariants(isolated_session):
    ledger = DoubleEntryLedger(isolated_session)
    exec_engine = PaperExecutionEngine(isolated_session)
    pos_manager = PositionManager(isolated_session)

    # Simulated active market time: Wednesday 10:30 AM IST
    ist_tz = zoneinfo.ZoneInfo("Asia/Kolkata")
    active_mkt_time = datetime(2026, 10, 28, 10, 30, tzinfo=ist_tz)

    # 1. Initialize account with ₹5,00,000
    account = await ledger.get_or_create_account("test_user")
    assert account.available_cash == 500000.0
    assert account.total_equity == 500000.0
    assert account.reserved_margin == 0.0

    # 2. Submit Buy Order for Nifty 24500 CE (50 units @ ₹120.0)
    order = Order(
        instrument="NIFTY_24500_CE",
        side=OrderSide.BUY,
        order_type=OrderType.MARKET,
        price=120.0,
        quantity=50
    )

    pos_db, order_db = await exec_engine.execute_entry_order(
        order=order,
        bid=119.5,
        ask=120.5,
        stop_loss=100.0,
        take_profit=150.0,
        underlying="NIFTY",
        account_id="test_user"
    )

    assert pos_db is not None
    assert pos_db.status == PositionStatus.OPEN.value
    # Reserved margin should equal allocated capital
    await isolated_session.refresh(account)
    assert account.reserved_margin == pos_db.capital_allocated
    assert account.available_cash == 500000.0 - pos_db.capital_allocated

    # 3. Mark to Market: Price rises to ₹140.0 during active market hours
    updates = await pos_manager.update_mark_to_market(
        instrument="NIFTY_24500_CE",
        current_ltp=140.0,
        bid=139.5,
        ask=140.5,
        account_id="test_user",
        current_dt=active_mkt_time
    )
    assert len(updates) > 0
    await isolated_session.refresh(pos_db)
    assert pos_db.unrealized_pnl > 0

    # 4. Take Profit triggered: Price hits ₹152.0 (Target was 150.0)
    exit_updates = await pos_manager.update_mark_to_market(
        instrument="NIFTY_24500_CE",
        current_ltp=152.0,
        bid=151.5,
        ask=152.5,
        account_id="test_user",
        current_dt=active_mkt_time
    )
    assert any(u.get("action") == "EXITED_TP" for u in exit_updates)

    # 5. Verify ledger post-trade settlement
    await isolated_session.refresh(account)
    await isolated_session.refresh(pos_db)
    assert pos_db.status == PositionStatus.CLOSED.value
    assert pos_db.realized_pnl > 0.0
    assert account.reserved_margin == 0.0  # All margin must be completely released!
    assert account.total_equity > 500000.0  # Profitable trade increased total equity
    assert round(account.total_equity, 2) == round(account.available_cash, 2)


@pytest.mark.asyncio
async def test_retry_and_rollback_keep_account_balanced(isolated_session):
    ledger = DoubleEntryLedger(isolated_session)
    engine = PaperExecutionEngine(isolated_session)
    account = await ledger.get_or_create_account()
    first = await ledger.deposit(account.id, 1000, "deposit-1")
    assert (await ledger.deposit(account.id, 1000, "deposit-1")).id == first.id
    with pytest.raises(ValueError, match="different transaction"):
        await ledger.deposit(account.id, 1001, "deposit-1")
    assert await ledger.reserve_margin(account.id, 2000, "uncommitted-order")
    await isolated_session.rollback()
    await isolated_session.refresh(account)
    assert account.available_cash == 501000 and account.reserved_margin == 0

    order = Order(instrument="NIFTY_2026-12-15_25000_CE", side="BUY", order_type="MARKET", price=100, quantity=65)
    position, _ = await engine.execute_entry_order(order, 99, 100, 90, 125, "NIFTY")
    again, _ = await engine.execute_entry_order(order, 99, 100, 90, 125, "NIFTY")
    assert position.id == again.id
    manager = PositionManager(isolated_session)
    await manager.update_mark_to_market(order.instrument, 100, 99, 100, force_flatten=True)
    settled = account.total_equity
    await engine.execute_exit_order(position, 99, 100, "retry")
    await isolated_session.refresh(account)
    assert account.total_equity == settled
    assert account.reserved_margin == 0
    assert round(account.total_equity, 2) == round(501000 + position.realized_pnl, 2)


@pytest.mark.asyncio
async def test_drawdown_excludes_cash_flows_and_breaker_survives_db_read(isolated_session, monkeypatch):
    from app.core.engine_state import CONTROL_KEY, engine_state
    from app.models.database import RuntimeConfigDB
    from app.risk.engine import enforce_loss_limits
    from app.risk.equity import equity_metrics
    ledger = DoubleEntryLedger(isolated_session)
    account = await ledger.get_or_create_account()
    await ledger.withdraw(account.id, 100000, "withdrawal-1")
    day_pnl, _, drawdown, _ = await equity_metrics(isolated_session, account.id, 400000)
    assert day_pnl == 0 and drawdown == 0
    monkeypatch.setattr(engine_state, "circuit_breaker_tripped", False)
    monkeypatch.setattr(engine_state, "circuit_breaker_reason", None)
    reason = await enforce_loss_limits(isolated_session, account.id, 375000)
    assert reason == "Daily loss limit reached"
    assert reason in (await isolated_session.get(RuntimeConfigDB, CONTROL_KEY)).value


@pytest.mark.asyncio
async def test_shadow_ignores_last_price_spike_and_accounts_for_book_costs(isolated_session):
    import json
    from types import SimpleNamespace
    from app.memory.counterfactual import CounterfactualEngine
    from app.models.database import SignalOutcomeDB, PendingShadowDB, CounterfactualDB
    from app.risk.formulas import order_charges, calculate_slippage

    now = datetime(2026, 12, 11, 10, 0, tzinfo=zoneinfo.ZoneInfo("Asia/Kolkata"))
    symbol = "NIFTY_2026-12-15_25000_CE"
    qty = 65
    fee = order_charges(100, qty, "BUY")["total_friction"]
    isolated_session.add(SignalOutcomeDB(decision_id="shadow", status="REJECTED",
        contract_json=json.dumps({"quantity": qty, "entry_fee": fee})))
    shadow = CounterfactualEngine(isolated_session)
    await shadow.register_rejected_trade("shadow", symbol, 100, 90, 120, "BUY",
                                         now.astimezone(zoneinfo.ZoneInfo("UTC")).replace(tzinfo=None))
    q = SimpleNamespace(symbol=symbol, bid=111, ask=113, ltp=121, bid_qty=130)
    await shadow.update_quote(q, now)
    pending = await isolated_session.get(PendingShadowDB, "shadow")
    assert pending.stop == 105.5
    q.bid, q.ask = 105, 107
    await shadow.update_quote(q, now)
    result = await isolated_session.get(CounterfactualDB, "shadow")
    fill = calculate_slippage(105, qty, 105, 107, "SELL", 130)
    assert result.shadow_exit_price == fill
    assert result.hypothetical_pnl == round(fill - 100 - (fee + order_charges(fill, qty, "SELL")["total_friction"]) / qty, 2)


@pytest.mark.asyncio
async def test_risk_gate_blocks_conflicting_ce_pe_and_low_conf_dual_index(isolated_session, monkeypatch):
    from app.core.state_machine import market_lifecycle
    monkeypatch.setattr(market_lifecycle, "can_open_new_position", lambda *a, **kw: (True, "Active trading window"))

    ledger = DoubleEntryLedger(isolated_session)
    exec_engine = PaperExecutionEngine(isolated_session)
    risk_gate = RiskEngineGate(isolated_session)

    await ledger.get_or_create_account("test_user")

    # Open BANKNIFTY PE position
    pe_order = Order(
        instrument="BANKNIFTY_63500_PE",
        side=OrderSide.BUY,
        order_type=OrderType.MARKET,
        price=200.0,
        quantity=15,
    )
    await exec_engine.execute_entry_order(
        order=pe_order,
        bid=199.0,
        ask=201.0,
        stop_loss=150.0,
        take_profit=300.0,
        underlying="BANKNIFTY",
        account_id="test_user",
    )

    # 1. Opposite CE on same underlying (BANKNIFTY) must be blocked
    ce_same_underlying = Order(
        instrument="BANKNIFTY_63500_CE",
        side=OrderSide.BUY,
        order_type=OrderType.MARKET,
        price=200.0,
        quantity=15,
    )
    approved, reason = await risk_gate.evaluate_order_proposal(
        order=ce_same_underlying,
        stop_loss=150.0,
        target=300.0,
        account_id="test_user",
        underlying="BANKNIFTY",
        calibrated_prob=0.70,
        expected_r=0.50,
    )
    assert not approved
    assert "conflicting CE/PE" in reason

    # 2. Opposite direction (CE) on NIFTY while BANKNIFTY PE is open must be blocked
    nifty_ce = Order(
        instrument="NIFTY_25650_CE",
        side=OrderSide.BUY,
        order_type=OrderType.MARKET,
        price=120.0,
        quantity=25,
    )
    approved, reason = await risk_gate.evaluate_order_proposal(
        order=nifty_ce,
        stop_loss=90.0,
        target=180.0,
        account_id="test_user",
        underlying="NIFTY",
        calibrated_prob=0.70,
        expected_r=0.50,
    )
    assert not approved
    assert "Cross-index directional conflict" in reason

    # 3. Same direction (PE) on NIFTY with low confidence must be blocked
    nifty_pe = Order(
        instrument="NIFTY_25650_PE",
        side=OrderSide.BUY,
        order_type=OrderType.MARKET,
        price=120.0,
        quantity=25,
    )
    approved, reason = await risk_gate.evaluate_order_proposal(
        order=nifty_pe,
        stop_loss=90.0,
        target=180.0,
        account_id="test_user",
        underlying="NIFTY",
        calibrated_prob=0.61,
        expected_r=0.30,
    )
    assert not approved
    assert "high confidence" in reason

    # 4. Same direction (PE) on NIFTY with high confidence & strong expectancy passes
    approved, reason = await risk_gate.evaluate_order_proposal(
        order=nifty_pe,
        stop_loss=90.0,
        target=180.0,
        account_id="test_user",
        underlying="NIFTY",
        calibrated_prob=0.66,
        expected_r=0.40,
    )
    assert approved, reason
