"""Append decision-time observations to local, daily research files."""
import asyncio
import hashlib
import json
import logging
from datetime import datetime
from functools import lru_cache
from pathlib import Path

from app.core.config import settings
from app.data.live_feed import IST

log = logging.getLogger(__name__)
_watch_by_folder = {}


def watched_contracts(now):
    """Keep priceable signals covered through their possible matched control's exit."""
    key = (settings.RESEARCH_RECORDING_DIR, now.date())
    if not key[0] or now.time() > settings.TIME_MARKET_CLOSE:
        return set()
    day, watched = _watch_by_folder.get(key[0], (None, None))
    if day != now.date():
        watched = set()
        path = Path(key[0]) / f"{now.date()}.jsonl"
        if path.exists():
            with path.open(encoding="utf-8") as stream:
                for line in stream:
                    try:
                        row = json.loads(line)
                        if row.get("contract"):
                            watched.add((row["tick"]["instrument"], row["contract"]["symbol"]))
                    except (ValueError, KeyError):
                        log.warning("Skipped malformed research row while restoring quote coverage")
        _watch_by_folder[key[0]] = (now.date(), watched)
    return watched
POLICY_FIELDS = (
    "INITIAL_VIRTUAL_CAPITAL", "SLIPPAGE_BPS", "BROKERAGE_PER_ORDER",
    "STT_OPTIONS_SELL_PCT", "EXCHANGE_TURNOVER_PCT", "GST_PCT", "SEBI_CHARGES_PER_CRORE",
    "STAMP_DUTY_BUY_PCT", "TIME_NO_TRADE_OPEN", "TIME_WIND_DOWN", "TIME_AUTO_SQUARE_OFF",
    "MAX_QUOTE_AGE_SECONDS", "MIN_REWARD_RISK_RATIO", "MAX_TRADE_RISK_PCT",
    "MAX_CONCURRENT_POSITIONS", "MAX_DAILY_LOSS_PCT", "MAX_PORTFOLIO_DRAWDOWN_PCT",
    "TIME_MARKET_OPEN", "TIME_MARKET_CLOSE", "RESEARCH_SCORE_FLOOR",
    "RESEARCH_MAX_COST_SHARE", "RESEARCH_TRAILING",
)


@lru_cache
def code_version():
    root = Path(__file__).resolve().parents[1]
    digest = hashlib.sha256()
    for folder in ("decision", "risk", "execution", "core", "data"):
        for path in sorted((root / folder).glob("*.py")):
            digest.update(path.read_bytes().replace(b"\r\n", b"\n"))
    for name in ("main.py", "research.py", "shadow_portfolio.py", "models/domain.py"):
        digest.update((root / name).read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()


def policy_id():
    values = {key: getattr(settings, key) for key in POLICY_FIELDS}
    return hashlib.sha256((code_version() + json.dumps(values, default=str, sort_keys=True)).encode()).hexdigest()


def append(row):
    folder = Path(settings.RESEARCH_RECORDING_DIR)
    folder.mkdir(parents=True, exist_ok=True)
    day = datetime.fromisoformat(row["observed_at"]).astimezone(IST).date()
    suffix = {"tick": ".ticks", "mark": ".marks", "coverage": ".coverage"}.get(row.get("kind"), "")
    with (folder / f"{day}{suffix}.jsonl").open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(row, separators=(",", ":"), allow_nan=False) + "\n")


async def record(row):
    try:
        await asyncio.to_thread(append, row)
    except (OSError, ValueError):
        log.exception("Could not persist research observation %s", row["observed_at"])
