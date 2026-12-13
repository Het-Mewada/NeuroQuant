"""Evaluate recorded decisions and a prospective score filter on common one-lot terms."""
import argparse
import asyncio
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from heapq import merge
import json
from pathlib import Path
import random
import tempfile
import time

from app.core.config import settings
from app.core.state_machine import market_lifecycle
from app.data.live_feed import IST, executable
from app.data.recording import policy_id
from app.execution.entry import contract_costs
from app.execution.position_manager import exit_decision
from app.models.domain import OptionContract
from app.risk.formulas import calculate_slippage, order_charges


def simulate(row, quote, risk, reward, series, quantity=None):
    now = row["time"]
    stop, target = max(0.05, quote.ask - risk), quote.ask + reward
    qty = quantity or quote.lot_size
    terms = contract_costs(quote, qty, stop, target)
    entry = terms["modeled_fill"]
    result = dict(day=now.date().isoformat(), entered_at=now.isoformat(), symbol=quote.symbol,
                  quantity=qty, entry=entry, entry_bid=quote.bid, entry_ask=quote.ask,
                  entry_fee=terms["entry_fee"], entry_spread=terms["spread"],
                  entry_slippage=round(entry - quote.ask, 2), net=None, reason="recording_ended")
    best = worst = None
    previous = quote.quoted_at
    start = bisect_right(series, now, key=lambda item: item[0])
    for index in range(start, len(series)):
        seen, book, forced = series[index]
        if book.quoted_at < previous:
            continue
        if (book.quoted_at - previous).total_seconds() > settings.MAX_QUOTE_AGE_SECONDS:
            result["reason"] = "quote_gap"
            break
        previous = book.quoted_at
        best = book.bid if best is None else max(best, book.bid)
        worst = book.bid if worst is None else min(worst, book.bid)
        reason, stop = exit_decision("LONG", book.bid, entry, stop, target,
            now.astimezone(timezone.utc).replace(tzinfo=None), seen, force_flatten=forced)
        if reason:
            fill = calculate_slippage(book.bid, qty, book.bid, book.ask, "SELL", book.bid_qty)
            fees = terms["entry_fee"] + order_charges(fill, qty, "SELL")["total_friction"]
            result.update(reason=reason, exited_at=seen.isoformat(), exit=fill,
                          exit_slippage=round(book.bid - fill, 2), fees=round(fees, 2),
                          net=round((fill - entry) * qty - fees, 2))
            break
    if best is None and result["reason"] == "recording_ended":
        result["reason"] = "no_followup_book"
    result.update(best_observed_bid=best, worst_observed_bid=worst)
    if result["net"] is not None:
        result["quoted_bid_move_pnl"] = round((book.bid - quote.ask) * qty, 2)
        result["giveback_from_best_bid"] = round((best - book.bid) * qty, 2)
        result["fees_and_fill_impact"] = round(result["quoted_bid_move_pnl"] - result["net"], 2)
    return result


def _read_book_file(path):
    if path.exists():
        with path.open(encoding="utf-8") as stream:
            previous = None
            for number, line in enumerate(stream, 1):
                try:
                    row = json.loads(line)
                    seen = datetime.fromisoformat(row["observed_at"])
                    q = OptionContract.model_validate(row["book"])
                    if (seen.tzinfo is None or seen.astimezone(IST).date().isoformat() != path.name[:10]
                            or (previous and seen < previous) or not executable(q, seen)):
                        raise ValueError("invalid managed book or timestamp")
                    previous = seen
                    yield seen.astimezone(IST), q, row
                except (KeyError, TypeError, ValueError) as exc:
                    raise ValueError(f"{path}:{number}: {exc}") from exc


def read_marks(path):
    coverage = path.with_name(path.name.replace(".marks.jsonl", ".coverage.jsonl"))
    return merge(_read_book_file(path), _read_book_file(coverage), key=lambda item: item[0])


def evaluate_day(rows, marks=()):
    books = defaultdict(list)
    controls = defaultdict(list)
    signals = []
    used = set()
    actual_exits = {}
    managed = any(row.get("exit_sampling") == "managed_books" for row in rows)
    if managed and any(row.get("exit_sampling") != "managed_books" for row in rows):
        raise ValueError("Mixed exit sampling methods within one session")
    for seen, q, mark in (marks if managed else ()):
        books[q.symbol].append((seen, q, mark.get("force_flatten", False)))
        for update in mark["updates"]:
            if update["action"].startswith("EXITED"):
                actual_exits[update["position_id"]] = dict(time=seen.isoformat(),
                    reason=update["action"], price=update["price"])
    for row in rows:
        when = row["time"]
        window = (when.hour, when.minute // 30)
        for q in row["books"].values():
            if not managed:
                books[q.symbol].append((when, q, False))
            if row["status"] == "NO_TRADE" and market_lifecycle.can_open_new_position(when)[0]:
                controls[q.symbol, window].append((when, row, q))
    for row in rows:
        terms = row.get("contract")
        if not terms:
            continue
        q = row["books"].get(terms["symbol"])
        if q is None:
            continue
        risk, reward = q.ask - terms["stop"], terms["target"] - q.ask
        result = simulate(row, q, risk, reward, books[q.symbol])
        result.update(id=row["decision"]["id"], status=row["status"],
                      score=row["decision"]["raw_confidence"], candidate=row["candidate"])
        if row["status"] == "FILLED":
            if row.get("exit_sampling") == "managed_books":
                expected = simulate(row, q, risk, reward, books[q.symbol], terms["quantity"])
                actual = actual_exits.get(row.get("position_id"))
                status = "missing_engine_exit" if not actual else "unresolved_research_exit"
                if actual and expected["net"] is not None:
                    status = "matched" if (actual["time"], actual["reason"], actual["price"]) == (
                        expected["exited_at"], expected["reason"], expected["exit"]) else "different"
                result["reconciliation"] = dict(status=status, engine=actual, modeled_reason=expected["reason"],
                    modeled_price=expected.get("exit"), modeled_time=expected.get("exited_at"))
            when = row["time"]
            pool = controls[q.symbol, (when.hour, when.minute // 30)]
            # Match without inspecting future returns. Only subsequent no-signal minutes qualify.
            for other, control, book in pool:
                if other > when and (other, q.symbol) not in used:
                    used.add((other, q.symbol))
                    result["control"] = simulate(control, book, risk, reward, books[q.symbol])
                    break
        signals.append(result)
    return signals


def summary(trades):
    closed = [t for t in trades if t["net"] is not None]
    days = defaultdict(list)
    for trade in closed:
        days[trade["day"]].append(trade["net"])
    total = sum(t["net"] for t in closed)
    interval = None
    if len(days) >= 2:
        blocks = [(sum(values), len(values)) for values in days.values()]
        rng = random.Random(17)
        estimates = []
        for _ in range(1000):
            sample = rng.choices(blocks, k=len(blocks))
            estimates.append(sum(v for v, _ in sample) / sum(n for _, n in sample))
        estimates.sort()
        interval = [round(estimates[i], 2) for i in (24, 974)]
    equity = peak = drawdown = 0
    for day in sorted(days):
        equity += sum(days[day])
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
    return dict(total=len(trades), closed=len(closed), unresolved=len(trades) - len(closed),
                days_with_exits=len(days), net=round(total, 2),
                mean_net=round(total / len(closed), 2) if closed else None,
                day_bootstrap_mean_net_95=interval, end_of_day_realized_drawdown=round(drawdown, 2))


def report(trades, counts, include_trades):
    accepted = [t for t in trades if t["status"] == "FILLED"]
    matched = [t for t in accepted if "control" in t]
    paired = [t for t in matched if t["net"] is not None and t["control"]["net"] is not None]
    bands = {"below_0.70": [], "0.70_to_below_0.80": [], "0.80_and_above": []}
    for t in trades:
        key = list(bands)[int(t["score"] >= 0.70) + int(t["score"] >= 0.80)]
        bands[key].append(t)
    result = dict(decision_statuses=dict(counts), one_lot_score_bands={k: summary(v) for k, v in bands.items()},
                  accepted=summary(accepted), candidate=summary([t for t in accepted if t["candidate"]]),
                  skipped_priceable=summary([t for t in trades if t["status"] != "FILLED"]),
                  matched=dict(found=len(matched), unmatched=len(accepted)-len(matched), complete=len(paired),
                               accepted=summary(paired), baseline=summary([t["control"] for t in paired]),
                               paired_difference=summary([dict(t, net=t["net"]-t["control"]["net"]) for t in paired])))
    if include_trades:
        result["trades"] = trades
    closed = [t for t in accepted if t["net"] is not None]
    result["exit_reconciliation"] = dict(Counter(t["reconciliation"]["status"] for t in accepted if "reconciliation" in t))
    result["accepted_exit_diagnostics"] = dict(closed=len(closed),
        never_observed_above_entry_ask=sum(t["best_observed_bid"] <= t["entry_ask"] for t in closed),
        positive_quoted_move_erased_by_costs=sum(t["quoted_bid_move_pnl"] > 0 and t["net"] <= 0 for t in closed),
        total_giveback_from_best_bid=round(sum(t["giveback_from_best_bid"] for t in closed), 2),
        total_fees_and_fill_impact=round(sum(t["fees_and_fill_impact"] for t in closed), 2))
    return result


def analyze(folder, holdout, include_trades=False, portfolios=False):
    groups = {"development": ([], Counter()), "holdout": ([], Counter())}
    fingerprint = policy_id()
    registration = folder / "holdout.json"
    registered = registration.is_file()
    if registered:
        plan = json.loads(registration.read_text(encoding="utf-8"))
        if (plan["policy"], plan["holdout_from"]) != (fingerprint, holdout.isoformat()):
            raise ValueError("Report must use the registered policy and holdout date")
    providers = set()
    sessions = []
    for path in sorted(folder.glob("????-??-??.jsonl")):
        day = date.fromisoformat(path.stem)
        trades, counts = groups["holdout" if day >= holdout else "development"]
        rows = []
        with path.open(encoding="utf-8") as stream:
            for number, line in enumerate(stream, 1):
                try:
                    row = json.loads(line)
                    if row["policy"] != fingerprint:
                        raise ValueError("policy or settings differ from the recording")
                    providers.add(row["provider"])
                    if len(providers) > 1:
                        raise ValueError("separate recordings from different providers")
                    when = datetime.fromisoformat(row["observed_at"])
                    if when.tzinfo is None or when.astimezone(IST).date() != day:
                        raise ValueError("observation timestamp disagrees with session")
                    row["time"] = when.astimezone(IST)
                    if rows and row["time"] < rows[-1]["time"]:
                        raise ValueError("observations out of order")
                    quotes = map(OptionContract.model_validate, row.pop("options"))
                    row["books"] = {q.symbol: q for q in quotes if executable(q, when) and q.lot_size > 0}
                    row.pop("candles", None)
                    counts[row["status"]] += 1
                    rows.append(row)
                except (ValueError, KeyError, TypeError) as exc:
                    raise ValueError(f"{path}:{number}: {exc}") from exc
        if rows:
            sessions.append(day.isoformat())
        trades.extend(evaluate_day(rows, read_marks(path.with_suffix(".marks.jsonl"))))
    if not sessions:
        raise ValueError("No recorded decision sessions found")
    result = dict(policy=fingerprint, provider=next(iter(providers)), sessions=sessions,
                holdout_from=holdout.isoformat(), prospectively_registered=registered,
                candidate_score_floor=settings.RESEARCH_SCORE_FLOOR,
                candidate_max_cost_share=settings.RESEARCH_MAX_COST_SHARE,
                candidate_trailing=settings.RESEARCH_TRAILING,
                **{k: report(*v, include_trades) for k, v in groups.items()})
    if portfolios:
        from app.shadow_portfolio import compare
        for name in groups:
            paths = [folder / f"{day}.jsonl" for day in sessions
                     if (date.fromisoformat(day) >= holdout) == (name == "holdout")]
            result[name]["portfolios"] = asyncio.run(compare(paths))
    return result


def forward_report(folder, holdout, include_trades, portfolios):
    """Pin newline-complete input prefixes so every arm sees identical events."""
    if not folder.is_dir():
        raise ValueError("Recording directory does not exist")
    with tempfile.TemporaryDirectory() as tmp:
        snapshot = Path(tmp)
        registration = folder / "holdout.json"
        if registration.exists():
            (snapshot / registration.name).write_bytes(registration.read_bytes())
        for path in sorted(folder.glob("????-??-??.jsonl")):
            # Bound decisions first. A later mark can legitimately settle a captured decision.
            for source in (path, path.with_suffix(".marks.jsonl"), path.with_suffix(".coverage.jsonl")):
                if not source.exists():
                    continue
                size = source.stat().st_size
                with source.open("rb") as stream, (snapshot / source.name).open("wb") as target:
                    while size:
                        line = stream.readline(size)
                        if not line.endswith(b"\n"):
                            break
                        target.write(line)
                        size -= len(line)
        return analyze(snapshot, holdout, include_trades, portfolios)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--holdout-from", type=date.fromisoformat, required=True)
    parser.add_argument("--trades", action="store_true")
    parser.add_argument("--portfolios", action="store_true",
                        help="Run independent current and candidate portfolios with normal and stressed fills")
    parser.add_argument("--follow", action="store_true",
                        help="Refresh the registered forward portfolio comparison every five minutes")
    parser.add_argument("--register", action="store_true",
                        help="Lock this policy and a future holdout date before observing results")
    args = parser.parse_args()
    try:
        if args.register:
            now = datetime.now(IST)
            if args.holdout_from <= now.date():
                raise ValueError("Register a future IST session")
            args.directory.mkdir(parents=True, exist_ok=True)
            with (args.directory / "holdout.json").open("x", encoding="utf-8") as stream:
                json.dump(dict(policy=policy_id(), registered_at=now.isoformat(),
                               holdout_from=args.holdout_from.isoformat(),
                               score_floor=settings.RESEARCH_SCORE_FLOOR,
                               max_cost_share=settings.RESEARCH_MAX_COST_SHARE,
                               trailing=settings.RESEARCH_TRAILING), stream, indent=2)
            print("Registered holdout")
            return
        if args.follow and not (args.directory / "holdout.json").is_file():
            raise ValueError("Register a holdout before following forward results")
        while True:
            if args.follow and not any(args.directory.glob("????-??-??.jsonl")):
                print("Waiting for the first recorded session", flush=True)
            else:
                result = forward_report(args.directory, args.holdout_from, args.trades, args.portfolios or args.follow)
                print(json.dumps(result, indent=2), flush=True)
            if not args.follow:
                break
            time.sleep(300)
    except KeyboardInterrupt:
        return
    except (ValueError, OSError) as exc:
        parser.exit(2, f"{exc}\n")


if __name__ == "__main__":
    main()
