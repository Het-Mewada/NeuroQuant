from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo
from sqlalchemy import select, func
from app.core.config import settings
from app.models.database import AccountDB, EquitySnapshotDB, LedgerTransactionDB, PositionDB


async def equity_metrics(session, account_id, equity, now=None):
    """Compare marks on a common capital basis, adjusting for external cash flows."""
    now = now or datetime.now(timezone.utc)
    ist = ZoneInfo(settings.MARKET_TZ)
    midnight = datetime.combine(now.astimezone(ist).date(), time.min, ist).astimezone(timezone.utc).replace(tzinfo=None)
    flows = (await session.execute(select(LedgerTransactionDB.created_at, LedgerTransactionDB.amount)
        .where(LedgerTransactionDB.account_id == account_id, LedgerTransactionDB.tx_type.in_(("DEPOSIT", "WITHDRAWAL")))
        .order_by(LedgerTransactionDB.created_at))).all()
    marks = (await session.execute(select(EquitySnapshotDB.timestamp, EquitySnapshotDB.equity)
        .where(EquitySnapshotDB.account_id == account_id).order_by(EquitySnapshotDB.timestamp))).all()
    account = await session.get(AccountDB, account_id)
    realized = await session.scalar(select(func.sum(PositionDB.realized_pnl)).where(
        PositionDB.account_id == account_id, PositionDB.status == "CLOSED"))
    total_flow = sum(amount for _, amount in flows)
    start = account.total_equity - (realized or 0) - total_flow
    peak = start
    max_dd = 0.0
    idx = 0
    cumulative_flow = 0.0
    opening = None
    for stamp, value in marks:
        while idx < len(flows) and flows[idx][0] <= stamp:
            cumulative_flow += flows[idx][1]
            idx += 1
        adjusted = value - cumulative_flow
        peak = max(peak, adjusted)
        max_dd = max(max_dd, 100 * (peak - adjusted) / max(1, peak + cumulative_flow))
        if stamp < midnight:
            opening = adjusted

    if opening is None:
        prior_pnl = await session.scalar(select(func.sum(PositionDB.realized_pnl)).where(
            PositionDB.account_id == account_id, PositionDB.closed_at < midnight))
        opening = start + (prior_pnl or 0)
    adjusted = equity - total_flow
    peak = max(peak, adjusted)
    dd = 100 * (peak - adjusted) / max(1, peak + total_flow)
    day_open = opening + sum(amount for stamp, amount in flows if stamp < midnight)
    return adjusted - opening, day_open, dd, max(max_dd, dd)
