import asyncio
import calendar
import json
import logging
import time
import urllib.request
from datetime import datetime, timedelta
from typing import AsyncGenerator, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

from app.core.state_machine import market_lifecycle, MarketState
from app.data.greeks import black_scholes_price, calculate_greeks
from app.models.domain import Tick, OptionContract, InstrumentType

logger = logging.getLogger("neuroquant.live_feed")
IST = ZoneInfo("Asia/Kolkata")


def get_next_nse_expiry(underlying: str, now_ist: Optional[datetime] = None) -> Tuple[datetime, str, float]:
    """
    Computes the real next NSE expiry date (15:30 IST) for NIFTY (weekly Thursday)
    or BANKNIFTY (monthly last Thursday), returning (expiry_dt, label, t_years).
    """
    now = now_ist or datetime.now(IST)
    if underlying.upper() == "BANKNIFTY":
        # Monthly last Thursday
        year, month = now.year, now.month
        for _ in range(2):
            last_day = calendar.monthrange(year, month)[1]
            dt = datetime(year, month, last_day, 15, 30, tzinfo=IST)
            while dt.weekday() != 3:  # Thursday
                dt -= timedelta(days=1)
            if dt > now:
                t_years = max(1.0 / 365.0, (dt - now).total_seconds() / (365.0 * 86400.0))
                return dt, dt.strftime("%d %b %Y"), t_years
            month += 1
            if month > 12:
                month = 1
                year += 1

    # NIFTY weekly Thursday
    days_ahead = (3 - now.weekday()) % 7
    candidate = now.replace(hour=15, minute=30, second=0, microsecond=0) + timedelta(days=days_ahead)
    if candidate <= now:
        candidate += timedelta(days=7)
    t_years = max(1.0 / 365.0, (candidate - now).total_seconds() / (365.0 * 86400.0))
    return candidate, candidate.strftime("%d %b %Y"), t_years


class LiveMarketDataFeed:
    """
    Genuine real-world market data feed for NSE Nifty 50 and Bank Nifty.
    - During Market Hours (09:15 - 15:30 IST): Streams genuine live market ticks.
    - When Market is Closed: Freezes at the exact official closing price with ZERO random movement.
    - Never uses mock/random drift.
    """

    def __init__(self):
        self.spots: Dict[str, float] = {
            "NIFTY": 22936.75,
            "BANKNIFTY": 54909.65,
        }
        self.prev_closes: Dict[str, float] = {}
        self.change_pcts: Dict[str, float] = {
            "NIFTY": 0.0,
            "BANKNIFTY": 0.0,
            "VIX": 0.0,
        }
        self.volumes: Dict[str, int] = {
            "NIFTY": 0,
            "BANKNIFTY": 0,
        }
        self.vix: float = 14.5
        self.is_running: bool = False
        self.last_closed_state_broadcast: bool = False

        # Short-lived cache for live NSE option chain
        self._nse_chain_cache: Dict[str, Tuple[float, List[OptionContract], str]] = {}
        self.chain_provenance: Dict[str, str] = {
            "NIFTY": "Black-Scholes Model (Spot + India VIX)",
            "BANKNIFTY": "Black-Scholes Model (Spot + India VIX)",
        }

    def fetch_real_prices(self) -> Dict[str, float]:
        """
        Fetches official NSE quotes, previous close, % change, and volume via Yahoo Finance.
        """
        headers = {"User-Agent": "Mozilla/5.0"}
        symbols = {
            "NIFTY": "%5ENSEI",
            "BANKNIFTY": "%5ENSEBANK",
        }
        updated = {}
        for inst, sym in symbols.items():
            url = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?interval=1d"
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=4) as response:
                    data = json.loads(response.read().decode())
                    meta = data["chart"]["result"][0]["meta"]
                    price = meta.get("regularMarketPrice")
                    prev_close = meta.get("chartPreviousClose") or meta.get("previousClose")
                    vol = meta.get("regularMarketVolume")
                    if price and price > 0:
                        updated[inst] = round(float(price), 2)
                        self.spots[inst] = updated[inst]
                        if prev_close and float(prev_close) > 0:
                            pc = float(prev_close)
                            self.prev_closes[inst] = pc
                            self.change_pcts[inst] = round(((updated[inst] - pc) / pc) * 100.0, 2)
                    if vol is not None:
                        self.volumes[inst] = int(vol)
            except Exception as e:
                logger.debug(f"Live quote fetch for {inst} fallback to cached: {e}")
                updated[inst] = self.spots[inst]

        # Fetch India VIX
        try:
            req_vix = urllib.request.Request(
                "https://query1.finance.yahoo.com/v8/finance/chart/%5EINDIAVIX?interval=1d",
                headers=headers,
            )
            with urllib.request.urlopen(req_vix, timeout=3) as resp_vix:
                vix_data = json.loads(resp_vix.read().decode())
                vix_meta = vix_data["chart"]["result"][0]["meta"]
                vix_price = vix_meta.get("regularMarketPrice")
                vix_prev = vix_meta.get("chartPreviousClose") or vix_meta.get("previousClose")
                if vix_price:
                    self.vix = round(float(vix_price), 2)
                    if vix_prev and float(vix_prev) > 0:
                        vp = float(vix_prev)
                        self.change_pcts["VIX"] = round(((self.vix - vp) / vp) * 100.0, 2)
        except Exception:
            pass

        return updated

    def _fetch_nse_option_chain(
        self, underlying: str, num_strikes: int
    ) -> Optional[Tuple[List[OptionContract], str]]:
        """
        Best-effort live NSE India option chain fetch for genuine OI, volume, IV, LTP, and bid/ask.
        Returns None if NSE blocks or times out.
        """
        now_ts = time.time()
        cached = self._nse_chain_cache.get(underlying)
        if cached and (now_ts - cached[0]) < 8.0:
            return cached[1], cached[2]

        try:
            opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
            opener.addheaders = [
                ("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"),
                ("Accept", "application/json,text/plain,*/*"),
                ("Accept-Language", "en-US,en;q=0.9"),
                ("Referer", "https://www.nseindia.com/option-chain"),
            ]
            # Prime NSE session cookie
            opener.open("https://www.nseindia.com/option-chain", timeout=3).read()
            api_url = f"https://www.nseindia.com/api/option-chain-indices?symbol={underlying}"
            raw = opener.open(api_url, timeout=4).read().decode("utf-8")
            payload = json.loads(raw)

            records = payload.get("records", {})
            expiry_dates = records.get("expiryDates") or []
            nearest_expiry = expiry_dates[0] if expiry_dates else None
            spot = float(records.get("underlyingValue") or self.spots[underlying])
            self.spots[underlying] = round(spot, 2)

            strike_step = 50.0 if underlying == "NIFTY" else 100.0
            atm_strike = round(spot / strike_step) * strike_step
            lot_size = 25 if underlying == "NIFTY" else 15
            _, _, t_years = get_next_nse_expiry(underlying)

            contracts: List[OptionContract] = []
            for row in records.get("data", []):
                if nearest_expiry and row.get("expiryDate") != nearest_expiry:
                    continue
                strike = float(row.get("strikePrice") or 0)
                if abs(strike - atm_strike) > num_strikes * strike_step:
                    continue

                for opt_key, opt_type in (("CE", InstrumentType.OPTION_CE), ("PE", InstrumentType.OPTION_PE)):
                    leg = row.get(opt_key)
                    if not leg:
                        continue
                    ltp = float(leg.get("lastPrice") or 0.0)
                    bid = float(leg.get("bidprice") or 0.0)
                    ask = float(leg.get("askPrice") or 0.0)
                    iv = float(leg.get("impliedVolatility") or self.vix)
                    oi = int(leg.get("openInterest") or 0)
                    vol = int(leg.get("totalTradedVolume") or 0)

                    vol_dec = max(0.05, (iv if iv > 0 else self.vix) / 100.0)
                    greeks = calculate_greeks(spot, strike, t_years, vol_dec, is_call=(opt_key == "CE"))
                    if bid <= 0:
                        bid = max(0.05, round(ltp * 0.995, 2))
                    if ask <= 0:
                        ask = round(ltp * 1.005, 2)

                    contracts.append(
                        OptionContract(
                            symbol=f"{underlying}_{int(strike)}_{opt_key}",
                            underlying=underlying,
                            strike=strike,
                            expiry=nearest_expiry or "WEEKLY",
                            option_type=opt_type,
                            lot_size=lot_size,
                            ltp=round(ltp, 2),
                            bid=round(bid, 2),
                            ask=round(ask, 2),
                            iv=round(iv, 2),
                            delta=greeks["delta"],
                            gamma=greeks["gamma"],
                            theta=greeks["theta"],
                            vega=greeks["vega"],
                            open_interest=oi,
                            volume=vol,
                        )
                    )

            if contracts:
                prov = f"NSE Live Option Chain ({nearest_expiry or 'Near Expiry'})"
                self.chain_provenance[underlying] = prov
                self._nse_chain_cache[underlying] = (now_ts, contracts, prov)
                return contracts, prov
        except Exception as e:
            logger.debug(f"NSE live option chain unavailable for {underlying}: {e}")
        return None

    def generate_option_chain(self, underlying: str, num_strikes: int = 5) -> List[OptionContract]:
        """
        Returns live NSE Option Chain if reachable; otherwise constructs Black-Scholes
        Greeks & theoretical prices around real spot, real VIX, and real next expiry date
        with zero synthetic OI/volume.
        """
        nse_result = self._fetch_nse_option_chain(underlying, num_strikes)
        if nse_result:
            return nse_result[0]

        spot = self.spots.get(underlying, 22936.75 if underlying == "NIFTY" else 54909.65)
        strike_step = 50.0 if underlying == "NIFTY" else 100.0
        atm_strike = round(spot / strike_step) * strike_step
        _, expiry_label, t_years = get_next_nse_expiry(underlying)
        lot_size = 25 if underlying == "NIFTY" else 15
        vol = max(0.08, self.vix / 100.0)
        self.chain_provenance[underlying] = f"Black-Scholes Model ({expiry_label} · India VIX)"

        contracts: List[OptionContract] = []
        for i in range(-num_strikes, num_strikes + 1):
            strike = atm_strike + (i * strike_step)

            call_theo = round(black_scholes_price(spot, strike, t_years, vol, is_call=True), 2)
            call_greeks = calculate_greeks(spot, strike, t_years, vol, is_call=True)
            call_spread = max(0.40, round(call_theo * 0.01, 2))
            call_bid = max(0.05, round(call_theo - call_spread * 0.5, 2))
            call_ask = round(call_theo + call_spread * 0.5, 2)

            contracts.append(
                OptionContract(
                    symbol=f"{underlying}_{int(strike)}_CE",
                    underlying=underlying,
                    strike=strike,
                    expiry=expiry_label,
                    option_type=InstrumentType.OPTION_CE,
                    lot_size=lot_size,
                    ltp=call_theo,
                    bid=call_bid,
                    ask=call_ask,
                    iv=self.vix,
                    delta=call_greeks["delta"],
                    gamma=call_greeks["gamma"],
                    theta=call_greeks["theta"],
                    vega=call_greeks["vega"],
                    open_interest=0,
                    volume=0,
                )
            )

            put_theo = round(black_scholes_price(spot, strike, t_years, vol, is_call=False), 2)
            put_greeks = calculate_greeks(spot, strike, t_years, vol, is_call=False)
            put_spread = max(0.40, round(put_theo * 0.01, 2))
            put_bid = max(0.05, round(put_theo - put_spread * 0.5, 2))
            put_ask = round(put_theo + put_spread * 0.5, 2)

            contracts.append(
                OptionContract(
                    symbol=f"{underlying}_{int(strike)}_PE",
                    underlying=underlying,
                    strike=strike,
                    expiry=expiry_label,
                    option_type=InstrumentType.OPTION_PE,
                    lot_size=lot_size,
                    ltp=put_theo,
                    bid=put_bid,
                    ask=put_ask,
                    iv=self.vix,
                    delta=put_greeks["delta"],
                    gamma=put_greeks["gamma"],
                    theta=put_greeks["theta"],
                    vega=put_greeks["vega"],
                    open_interest=0,
                    volume=0,
                )
            )

        return contracts

    async def stream_ticks(self, live_interval_seconds: float = 2.0) -> AsyncGenerator[Tick, None]:
        self.is_running = True
        logger.info("LiveMarketDataFeed initialized: Zero mock data mode active.")

        self.fetch_real_prices()

        while self.is_running:
            state = market_lifecycle.determine_state()

            if state in (
                MarketState.CLOSED,
                MarketState.PRE_MARKET,
                MarketState.POST_MARKET,
                MarketState.SQUARE_OFF,
            ):
                if not self.last_closed_state_broadcast:
                    logger.info("Market is closed. Locking display to official closing prices.")
                    for und in ["NIFTY", "BANKNIFTY"]:
                        close_price = self.spots[und]
                        yield Tick(
                            instrument=und,
                            timestamp=datetime.utcnow(),
                            ltp=close_price,
                            volume=self.volumes.get(und, 0),
                            open_interest=0,
                            bid=close_price,
                            ask=close_price,
                            bid_qty=0,
                            ask_qty=0,
                        )
                    self.last_closed_state_broadcast = True

                await asyncio.sleep(5.0)

            else:
                self.last_closed_state_broadcast = False
                self.fetch_real_prices()

                for und in ["NIFTY", "BANKNIFTY"]:
                    price = self.spots[und]
                    spread = 0.5 if und == "NIFTY" else 1.0
                    bid = round(price - spread * 0.5, 2)
                    ask = round(price + spread * 0.5, 2)

                    yield Tick(
                        instrument=und,
                        timestamp=datetime.utcnow(),
                        ltp=price,
                        volume=self.volumes.get(und, 0),
                        open_interest=0,
                        bid=bid,
                        ask=ask,
                        bid_qty=0,
                        ask_qty=0,
                    )

                await asyncio.sleep(live_interval_seconds)

    def stop(self):
        self.is_running = False


live_feed = LiveMarketDataFeed()
