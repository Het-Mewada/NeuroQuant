import math
from contextvars import ContextVar
from app.core.config import settings

# Isolated replay tasks can stress fills without changing the service's settings.
fill_impact_multiplier = ContextVar("fill_impact_multiplier", default=1.0)


def order_charges(price, quantity, side, is_option=True):
    """Estimated charges for one executed order, using premium turnover for options."""
    turnover = price * quantity
    brokerage = settings.BROKERAGE_PER_ORDER
    stt_rate = settings.STT_OPTIONS_SELL_PCT if is_option else 0.05
    exchange_rate = settings.EXCHANGE_TURNOVER_PCT if is_option else 0.00183
    stamp_rate = settings.STAMP_DUTY_BUY_PCT if is_option else 0.002
    exchange = turnover * exchange_rate / 100
    sebi = turnover * settings.SEBI_CHARGES_PER_CRORE / 10_000_000
    charges = {
        "brokerage": brokerage,
        "stt": turnover * stt_rate / 100 if side == "SELL" else 0,
        "exchange_charges": exchange,
        "gst": (brokerage + exchange + sebi) * settings.GST_PCT / 100,
        "sebi_charges": sebi,
        "stamp_duty": turnover * stamp_rate / 100 if side == "BUY" else 0,
    }
    charges["total_friction"] = sum(charges.values())
    return {key: round(value, 2) for key, value in charges.items()}


def calculate_indian_fo_taxes(entry_price, exit_price, quantity, is_option=True):
    entry = order_charges(entry_price, quantity, "BUY", is_option)
    exit_cost = order_charges(exit_price, quantity, "SELL", is_option)
    return {key: round(value + exit_cost[key], 2) for key, value in entry.items()}


def calculate_slippage(
    order_price: float,
    quantity: int,
    bid: float,
    ask: float,
    order_side: str,
    depth_vol: int = 500
) -> float:
    """
    Computes realistic fill price including bid-ask spread penalty and size impact.
    """
    spread = max(0.05, abs(ask - bid))
    size_impact = min(2.0, max(0.0, quantity / max(1, depth_vol)))
    slippage_points = order_price * settings.SLIPPAGE_BPS / 10000.0 + (spread * 0.5) * (1.0 + size_impact * 0.5)
    slippage_points *= fill_impact_multiplier.get()

    if order_side.upper() == "BUY":
        return round(ask + slippage_points, 2)
    else:
        return round(max(0.05, bid - slippage_points), 2)


def calculate_kelly_position_size(
    available_capital: float,
    entry_price: float,
    stop_loss_price: float,
    calibrated_win_prob: float,
    target_price: float,
    lot_size: int,
    max_trade_risk_pct: float = 1.0
) -> tuple[int, float, str]:
    """
    Calculates contract lot quantity via Quarter-Kelly formula constrained by lot size.
    Returns: (allocated_quantity, allocated_capital, sizing_rationale)
    """
    per_unit_risk = abs(entry_price - stop_loss_price)
    per_unit_reward = abs(target_price - entry_price)

    if per_unit_risk <= 0.01:
        return 0, 0.0, "Invalid risk: Entry and stop loss are virtually identical."

    win_loss_ratio = per_unit_reward / per_unit_risk
    if win_loss_ratio < settings.MIN_REWARD_RISK_RATIO:
        return 0, 0.0, f"Reward-to-risk {win_loss_ratio:.2f} is below minimum {settings.MIN_REWARD_RISK_RATIO}:1"

    # Full Kelly: f = p - (1 - p)/b
    b = win_loss_ratio
    p = calibrated_win_prob
    full_kelly = p - ((1.0 - p) / b)

    if full_kelly <= 0:
        return 0, 0.0, f"Negative Kelly expectancy ({full_kelly:.4f}) with win prob {p:.2f}."

    # Quarter Kelly for defensive risk management
    quarter_kelly = max(0.0, full_kelly * 0.25)
    max_risk_cap = max_trade_risk_pct / 100.0
    effective_risk_pct = min(quarter_kelly, max_risk_cap)

    # Maximum rupee amount we can lose on this trade
    max_loss_rupees = available_capital * effective_risk_pct

    # Max units allowed based on stop distance
    max_units_by_risk = math.floor(max_loss_rupees / per_unit_risk)

    # Round down to complete lot size
    lots = math.floor(max_units_by_risk / lot_size)
    affordable_lots = math.floor(available_capital / (entry_price * lot_size))
    lots = min(lots, affordable_lots, 10)
    if lots < 1:
        return 0, 0.0, "Available cash or risk budget is insufficient for one lot."
    final_quantity = lots * lot_size
    allocated_capital = round(final_quantity * entry_price, 2)

    rationale = (
        f"Kelly: {effective_risk_pct*100:.2f}% risk allocation -> {lots} lots "
        f"({final_quantity} qty). Max loss: ₹{final_quantity * per_unit_risk:.2f}"
    )
    return final_quantity, allocated_capital, rationale
