from datetime import timedelta

from app.api.routes import get_equity_history
from app.core.clock import utc_now
from app.models.database import EquitySnapshotDB


async def test_daily_chart_samples_large_history_and_keeps_endpoints(isolated_session):
    start = utc_now() - timedelta(minutes=3)
    for i in range(121):
        isolated_session.add(EquitySnapshotDB(account_id="default_user", equity=500000 + i,
                                              timestamp=start + timedelta(seconds=i)))
    await isolated_session.commit()

    points = await get_equity_history("1D", isolated_session)
    assert len(points) == 120
    assert points[0]["equity"] == 500000
    assert points[-1]["equity"] == 500120
