"""Timestamped quote snapshots for the two supported index derivatives desks."""
import asyncio
import gzip
import json
import logging
import math
import time
import urllib.request
from datetime import datetime, time as clock_time, timezone
from typing import List
from zoneinfo import ZoneInfo

import httpx

from app.core.config import settings
from app.data.greeks import calculate_greeks, calculate_implied_volatility
from app.models.domain import Candle, InstrumentType, OptionContract, Tick

IST = ZoneInfo("Asia/Kolkata")
UTC = timezone.utc
INDEX_KEYS = {"NIFTY": "NSE_INDEX|Nifty 50", "BANKNIFTY": "NSE_INDEX|Nifty Bank", "VIX": "NSE_INDEX|India VIX"}
YAHOO_SYMBOLS = {"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK", "VIX": "^INDIAVIX"}
MASTER_URL = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz"
logger = logging.getLogger(__name__)


def fresh(timestamp, now=None):
    if timestamp is None or timestamp.tzinfo is None:
        return False
    age = ((now or datetime.now(UTC)) - timestamp).total_seconds()
    return 0 <= age <= settings.MAX_QUOTE_AGE_SECONDS


def executable(quote, now=None):
    return (fresh(quote.quoted_at, now) and quote.ltp > 0 and
            0 < quote.bid <= quote.ask and math.isfinite(quote.ask) and
            quote.bid_qty > 0 and quote.ask_qty > 0)


def exchange_time(raw):
    if isinstance(raw, (int, float)) or str(raw).isdigit():
        epoch = float(raw)
        return datetime.fromtimestamp(epoch / 1000 if epoch > 1e11 else epoch, UTC)
    stamp = datetime.fromisoformat(raw)
    if stamp.tzinfo is None:
        raise ValueError("Quote timestamp is missing its timezone")
    return stamp.astimezone(UTC)


class LiveMarketDataFeed:
    def __init__(self):
        self.spots = {}
        self.timestamps = {}
        self.prev_closes = {}
        self.change_pcts = {}
        self.vix = None
        self.chain_provenance = {}
        self.catalog = {}
        self.catalog_day = None
        self.chain_cache = {}
        self.chain_lock = asyncio.Lock()
        self.is_running = False
        self.volumes = {}

    def clear_quotes(self):
        for cache in (self.spots, self.timestamps, self.prev_closes, self.change_pcts, self.volumes, self.chain_cache):
            cache.clear()
        self.vix = None

    def source(self):
        return "Upstox" if settings.DATA_PROVIDER == "upstox" else "Yahoo Finance"

    async def _upstox_quotes(self, client, keys):
        resp = await client.get("https://api.upstox.com/v2/market-quote/quotes",
                                params={"instrument_key": ",".join(keys)},
                                headers={"Authorization": f"Bearer {settings.UPSTOX_ACCESS_TOKEN}"})
        resp.raise_for_status()
        return {r["instrument_token"]: r for r in resp.json()["data"].values()}

    async def _index_quotes(self, client):
        if settings.DATA_PROVIDER == "upstox":
            quotes = await self._upstox_quotes(client, INDEX_KEYS.values())
            return [(name, q["last_price"], q["ohlc"]["close"], q.get("volume", 0), exchange_time(q["timestamp"]))
                    for name, key in INDEX_KEYS.items() if (q := quotes.get(key))]
        async def yahoo(name, symbol):
            res = await client.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}",
                                   params={"interval": "1d"})
            res.raise_for_status()
            meta = res.json()["chart"]["result"][0]["meta"]
            return (name, meta["regularMarketPrice"], meta.get("chartPreviousClose"),
                    meta.get("regularMarketVolume", 0), exchange_time(meta["regularMarketTime"]))
        results = await asyncio.gather(*(yahoo(*item) for item in YAHOO_SYMBOLS.items()), return_exceptions=True)
        return [row for row in results if isinstance(row, tuple)]

    def fetch_recent_candles(self, instrument: str, count: int = 50) -> List[Candle]:
        """
        Fetches recent 1-minute historical candles from Yahoo Finance for instant startup warmup.
        """
        symbols = {
            "NIFTY": "%5ENSEI",
            "BANKNIFTY": "%5ENSEBANK"
        }
        sym = symbols.get(instrument)
        if not sym:
            return []

        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?interval=1m&range=1d"
        headers = {"User-Agent": "Mozilla/5.0"}
        candles: List[Candle] = []
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=5) as response:
                data = json.loads(response.read().decode())
                result = data["chart"]["result"][0]
                timestamps = result.get("timestamp") or []
                quote = result["indicators"]["quote"][0]
                opens = quote.get("open") or []
                highs = quote.get("high") or []
                lows = quote.get("low") or []
                closes = quote.get("close") or []
                volumes = quote.get("volume") or []

                for ts, o, h, l, c, v in zip(timestamps, opens, highs, lows, closes, volumes):
                    if None in (ts, o, h, l, c):
                        continue
                    dt = datetime.fromtimestamp(ts, tz=timezone.utc).replace(tzinfo=None)
                    candles.append(
                        Candle(
                            instrument=instrument,
                            timeframe="1m",
                            timestamp=dt,
                            open=round(float(o), 2),
                            high=round(float(h), 2),
                            low=round(float(l), 2),
                            close=round(float(c), 2),
                            volume=int(v or 100),
                            open_interest=1000000
                        )
                    )
        except Exception as e:
            logger.warning(f"Startup candle backfill failed for {instrument}: {e}")
            return []

        return candles[-count:]

    async def stream_ticks(self, live_interval_seconds=2.0):
        self.is_running = True
        async with httpx.AsyncClient(timeout=5, headers={"User-Agent": "Mozilla/5.0"}) as client:
            while self.is_running:
                try:
                    provider = settings.DATA_PROVIDER
                    rows = await self._index_quotes(client)
                    for name, price, previous, volume, stamp in rows:
                        if provider != settings.DATA_PROVIDER:
                            break
                        old = self.timestamps.get(name)
                        if not math.isfinite(price) or price <= 0 or (old and stamp <= old):
                            continue
                        self.timestamps[name] = stamp
                        if previous and previous > 0:
                            self.prev_closes[name] = previous
                            self.change_pcts[name] = round(100 * (price / previous - 1), 2)
                        if name == "VIX":
                            self.vix = price
                            continue
                        self.spots[name] = price
                        old_volume = self.volumes.get(name)
                        volume = int(volume or 0)
                        day = stamp.astimezone(IST).date()
                        delta = max(0, volume - old_volume[1]) if old_volume and old_volume[0] == day else 0
                        self.volumes[name] = (day, volume)
                        if fresh(stamp):
                            yield Tick(instrument=name, timestamp=stamp, ltp=price, volume=delta)
                except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
                    logger.warning("Index feed unavailable (%s)", type(exc).__name__)
                await asyncio.sleep(live_interval_seconds)

    async def _load_catalog(self, client):
        today = datetime.now(IST).date()
        if self.catalog_day == today:
            return
        response = await client.get(MASTER_URL)
        response.raise_for_status()
        rows = json.loads(gzip.decompress(response.content))
        catalog = {}
        for row in rows:
            name = row.get("underlying_symbol")
            kind = row.get("instrument_type")
            if name not in ("NIFTY", "BANKNIFTY") or kind not in ("CE", "PE"):
                continue
            expiry = exchange_time(row["expiry"]).astimezone(IST).date()
            if expiry >= today:
                strike = float(row["strike_price"])
                catalog[(name, expiry.isoformat(), strike, kind)] = row
        if not catalog:
            raise ValueError("Instrument master contains no current index options")
        self.catalog, self.catalog_day = catalog, today

    def _contract(self, key, row, ltp, bid, ask, iv, oi, volume, stamp, bqty, aqty, source):
        name, expiry, strike, kind = key
        spot = self.spots.get(name)
        end = datetime.combine(datetime.fromisoformat(expiry).date(), clock_time(15, 30), IST)
        years = max(0, (end - stamp).total_seconds()) / (365 * 86400)
        greeks = {}
        if spot and ltp > 0 and years > 0:
            if not iv:
                iv = 100 * calculate_implied_volatility(ltp, spot, strike, years, is_call=kind == "CE")
            if iv:
                greeks = calculate_greeks(spot, strike, years, iv / 100, is_call=kind == "CE")
        return OptionContract(symbol=f"{name}_{expiry}_{strike:g}_{kind}", underlying=name,
                              expiry=expiry, strike=strike, lot_size=row["lot_size"],
                              option_type=InstrumentType[f"OPTION_{kind}"], ltp=ltp,
                              bid=bid, ask=ask, iv=iv or 0, open_interest=oi, volume=volume,
                              quoted_at=stamp, bid_qty=bqty, ask_qty=aqty, source=source, **greeks)

    async def _fetch_chain(self, client, underlying, expiry, wanted):
        await self._load_catalog(client)
        expiry = expiry or min(k[1] for k in self.catalog if k[0] == underlying)
        contracts = {k: row for k, row in self.catalog.items() if k[:2] == (underlying, expiry)}
        if not contracts:
            return []
        if settings.DATA_PROVIDER == "upstox":
            spot = self.spots.get(underlying)
            if wanted:
                contracts = {k: v for k, v in contracts.items()
                             if f"{k[0]}_{k[1]}_{k[2]:g}_{k[3]}" == wanted}
            elif spot:
                strikes = sorted({k[2] for k in contracts}, key=lambda s: abs(s - spot))[:21]
                contracts = {k: v for k, v in contracts.items() if k[2] in strikes}
            else:
                return []
            if not contracts:
                return []
            quotes = await self._upstox_quotes(client, [r["instrument_key"] for r in contracts.values()])
            result = []
            for k, row in contracts.items():
                q = quotes.get(row["instrument_key"])
                if not q:
                    continue
                depth = q.get("depth") or {}
                b = (depth.get("buy") or [{}])[0]
                a = (depth.get("sell") or [{}])[0]
                result.append(self._contract(k, row, q["last_price"], b.get("price", 0), a.get("price", 0),
                                             None, q.get("oi", 0), q.get("volume", 0), exchange_time(q["timestamp"]),
                                             b.get("quantity", 0), a.get("quantity", 0), "Upstox"))
            return result

        response = await client.get("https://www.nseindia.com/api/option-chain-v3", params={
            "type": "Indices", "symbol": underlying, "expiry": datetime.fromisoformat(expiry).strftime("%d-%b-%Y")
        })
        response.raise_for_status()
        records = response.json()["records"]
        stamp = datetime.strptime(records["timestamp"], "%d-%b-%Y %H:%M:%S").replace(tzinfo=IST)
        result = []
        for entry in records["data"]:
            for kind in ("CE", "PE"):
                leg = entry.get(kind)
                if not leg:
                    continue
                expiry_text = leg.get("expiryDate") or entry.get("expiryDates") or entry.get("expiryDate")
                if not expiry_text or not leg.get("lastPrice"):
                    continue
                try:
                    date_format = "%d-%m-%Y" if expiry_text.split("-")[1].isdigit() else "%d-%b-%Y"
                    actual_expiry = datetime.strptime(expiry_text, date_format).date().isoformat()
                except (IndexError, ValueError):
                    continue
                key = (underlying, actual_expiry, float(entry["strikePrice"]), kind)
                if key in contracts:
                    result.append(self._contract(key, contracts[key], leg.get("lastPrice", 0),
                                                 leg.get("buyPrice1", leg.get("bidprice", 0)), leg.get("sellPrice1", leg.get("askPrice", 0)),
                                                 leg.get("impliedVolatility"), leg.get("openInterest", 0),
                                                 leg.get("totalTradedVolume", 0), stamp, leg.get("buyQuantity1", leg.get("bidQty", 0)),
                                                 leg.get("sellQuantity1", leg.get("askQty", 0)), "NSE"))
        return result

    async def generate_option_chain(self, underlying, expiry=None, wanted=None):
        cache_key = (settings.DATA_PROVIDER, underlying, expiry, wanted if settings.DATA_PROVIDER == "upstox" else None)
        async with self.chain_lock:
            cached = self.chain_cache.get(cache_key)
            if cached and time.monotonic() - cached[0] < 5:
                return cached[1]
            try:
                async with httpx.AsyncClient(timeout=8, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"}) as client:
                    chain = await self._fetch_chain(client, underlying, expiry, wanted)
            except (httpx.HTTPError, KeyError, TypeError, ValueError, OSError, IndexError) as exc:
                logger.warning("Options feed unavailable for %s (%s)", underlying, type(exc).__name__)
                chain = []
            self.chain_cache[cache_key] = time.monotonic(), chain
            return chain

    async def quote(self, underlying, symbol):
        parts = symbol.split("_")
        if len(parts) != 4 or parts[0] != underlying:
            return None
        chain = await self.generate_option_chain(underlying, parts[1], symbol)
        return next((q for q in chain if q.symbol == symbol and executable(q)), None)

    def stop(self):
        self.is_running = False


live_feed = LiveMarketDataFeed()
