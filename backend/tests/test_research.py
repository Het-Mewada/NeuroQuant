from datetime import date, datetime, timedelta
import json

import pytest

from app.core.config import settings
from app.data.live_feed import IST
from app.data.recording import append, policy_id
from app.research import analyze


def write_session(day, minutes):
    start = datetime.combine(day, datetime.min.time(), IST).replace(hour=10)
    symbol = "NIFTY_2026-12-31_26000_CE"
    for i, minute in enumerate(minutes):
        now = start + timedelta(minutes=minute)
        bid = 100 if i < 2 else 115
        q = dict(underlying="NIFTY", symbol=symbol, option_type="OPTION_CE", lot_size=25,
                 strike=26000, expiry="2026-12-31", quoted_at=now.isoformat(), bid=bid,
                 ask=bid+1, ltp=bid, bid_qty=100, ask_qty=100)
        append(dict(observed_at=now.isoformat(), policy=policy_id(), provider="fixture",
                    options=[q], status="FILLED" if i == 0 else "NO_TRADE",
                    contract=dict(symbol=symbol, stop=96, target=110) if i == 0 else None,
                    candidate=i == 0, decision=dict(raw_confidence=0.83, id=now.isoformat())))


def test_matched_score_report_and_holdout(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "RESEARCH_RECORDING_DIR", str(tmp_path))
    split = date(2026, 12, 11)
    write_session(split - timedelta(days=1), [0, 1, 2])
    write_session(split, [0, 1, 4])
    result = analyze(tmp_path, split, True)
    dev = result["development"]
    assert dev["candidate"]["closed"] == dev["accepted"]["closed"] == 1
    assert dev["matched"]["paired_difference"]["net"] == 0
    assert dev["matched"]["complete"] == 1
    trade = dev["trades"][0]
    assert trade["net"] == round((trade["exit"]-trade["entry"])*25-trade["fees"], 2)
    assert trade["best_observed_bid"] == 115 and trade["worst_observed_bid"] == 100
    assert trade["control"]["entered_at"] > trade["entered_at"]
    assert result["holdout"]["trades"][0]["reason"] == "quote_gap"
    assert result["holdout"]["candidate"]["mean_net"] is None
    assert result["holdout"]["matched"]["complete"] == 0
    (tmp_path / "holdout.json").write_text(json.dumps(dict(policy=policy_id(), holdout_from=str(split))))
    assert analyze(tmp_path, split)["prospectively_registered"]
    with pytest.raises(ValueError, match="registered"):
        analyze(tmp_path, split + timedelta(days=1))
    monkeypatch.setattr(settings, "SLIPPAGE_BPS", settings.SLIPPAGE_BPS + 1)
    with pytest.raises(ValueError, match="registered"):
        analyze(tmp_path, split)


def test_managed_crossing_reconciliation_and_independent_capital(tmp_path, monkeypatch):
    from app.research import forward_report
    from app.risk.formulas import calculate_slippage
    monkeypatch.setattr(settings, "RESEARCH_RECORDING_DIR", str(tmp_path))
    monkeypatch.setattr(settings, "MAX_CONCURRENT_POSITIONS", 1)
    start = datetime(2026, 12, 11, 10, tzinfo=IST)
    symbol = "NIFTY_2026-12-31_26000_CE"

    def book(seen, bid):
        return dict(underlying="NIFTY", symbol=symbol, option_type="OPTION_CE", lot_size=25,
                    strike=26000, expiry="2026-12-31", quoted_at=seen.isoformat(), bid=bid,
                    ask=bid + 1, ltp=bid, bid_qty=500, ask_qty=500, delta=0.5)

    for i, (score, status) in enumerate(((0.71, "FILLED"), (0.85, "REJECTED"))):
        seen = start + timedelta(seconds=i*10)
        append(dict(observed_at=seen.isoformat(), provider="fixture", policy=policy_id(),
                    tick=dict(instrument="NIFTY", timestamp=seen.isoformat(), ltp=26000),
                    options=[book(seen, 100)], status=status, exit_sampling="managed_books",
                    contract=dict(symbol=symbol, stop=91, target=141, quantity=250),
                    position_id="live" if i == 0 else None, candidate=False,
                    decision=dict(id=str(i), instrument="NIFTY", action="ENTER_LONG",
                        raw_confidence=score, calibrated_probability=0.65, expected_value_r=1,
                        regime="trend", features=dict(stop_loss=25980, target=26080))))
    for seconds, bid in ((14, 88), (20, 150)):
        seen = start + timedelta(seconds=seconds)
        fill = calculate_slippage(bid, 250, bid, bid+1, "SELL", 500)
        append(dict(kind="mark" if seconds == 14 else "coverage", observed_at=seen.isoformat(), book=book(seen, bid),
                    updates=[dict(position_id="live", action="EXITED_SL", price=fill)] if seconds == 14 else []))
    with (tmp_path / f"{start.date()}.jsonl").open("ab") as f:
        f.write(b'{"unfinished":')
    holdout = forward_report(tmp_path, start.date(), True, portfolios=True)["holdout"]
    assert holdout["exit_reconciliation"] == {"matched": 1}
    assert holdout["trades"][0]["reason"] == "EXITED_SL"
    assert holdout["trades"][0]["best_observed_bid"] == 88
    current = holdout["portfolios"]["current_1x_fill_impact"]
    candidate = holdout["portfolios"]["candidate_1x_fill_impact"]
    assert current["outcomes"] == {"filled": 1, "gate_or_data_rejection": 1}
    assert candidate["outcomes"] == {"score_filter": 1, "filled": 1}
    assert candidate["fills_skipped_by_live_engine"] == 1
    assert candidate["closed"] == 1 and candidate["open"] == 0
    assert holdout["portfolios"]["candidate_2x_fill_impact"]["realized_net"] < candidate["realized_net"]
