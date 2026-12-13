# NeuroQuant

NeuroQuant is a multi-user research workstation for NIFTY and BANKNIFTY options. Market prices come from external providers. The application models fills and keeps its own cash, margin, fees and positions in each user’s private workspace. All capital actions operate on that ledger.

## Run locally

Use Python 3.14 with the pinned backend dependencies and a Node.js version supported by the project's Vite installation. From the repository root, install the frontend dependencies and build the dashboard.

```powershell
npm --prefix frontend ci
npm --prefix frontend run build
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Open the sign-up form to create a username and password. Each new account receives ₹5,00,000 in virtual cash once. Launch from `backend`. Local development defaults to a SQLite identity catalog and a sibling `nq-workspaces` directory. For PostgreSQL, set `DATABASE_URL` to a persistent PostgreSQL database whose application role can create schemas.

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1
```

Open [the workstation](http://127.0.0.1:8000). For frontend development, run `npm --prefix frontend run dev` from the repository root alongside the backend. Vite proxies login, API and WebSocket requests to port 8000. Use one backend worker per database. Requests and autonomous trades serialize writes within each workspace.

## Quotes, fills and risk

- The public provider uses Yahoo Finance index quotes, NSE option books and the Upstox contract master for expiry and lot size. Charts use Yahoo historical candles. The alternative quote provider uses `UPSTOX_ACCESS_TOKEN` and can be selected with the server setting `DATA_PROVIDER=upstox`. The upstream timestamp governs freshness. Closing quotes can remain visible after hours.
- The engine sizes option purchases in whole lots against available cash, uses modeled delta to translate strategy levels into premium levels, and reads the matching contract's bid, ask and depth to model fills. Greeks and fees are estimates. A missing index volume disables VWAP-dependent signals. Price-pattern signals can still run.
- Daily loss and portfolio drawdown account for external cash flows. The engine persists pauses, emergency stops, breaker state and pending shadow trades. A requested emergency flatten retries each unresolved position when a fresh quote arrives. Resuming cancels pending emergency flatten requests. The breaker has a separate reset control.
- Entries and exits settle position, order and ledger changes together. A repeated capital request with the same idempotency key returns its original transaction. Manual orders support a request ID. The position inspector shows the latest verified option mark.
- Older positions can have symbols without expiries. The Execution Book lets the operator link an independently verified original expiry while that contract still has a fresh quote. Expired or unidentifiable positions require historical settlement evidence. Their last recorded value is preserved.
- Decision scores use fixed shrinkage toward 0.5. The memory screen measures forecast errors against observed strategy outcomes. Traded outcomes reflect the engine's own selection and execution assumptions. Standard weekday trading windows apply. Special exchange sessions and expiry exercise settlement require separate handling.

Trading notifications stay private to the workspace. The shared market-data provider is managed on the server.

## Recorded market replay

Run `python -m app.replay quotes.jsonl` from `backend` with the project environment active. Replay uses an in-memory ledger, the recorded clock, the strategy, risk checks and option execution logic. Use chronological JSON Lines with a timezone-aware event time, observed index price and VIX, incremental traded volume and an array of option quotes. Each option needs its full symbol, expiry, lot size, bid, ask, last price, depth, delta and original observation time. Supply an empty array when the book was unavailable. The following line illustrates the format.

```json
{"timestamp":"2026-12-11T10:30:00+05:30","instrument":"NIFTY","ltp":25000,"volume":100,"vix":14,"options":[{"symbol":"NIFTY_2026-12-15_25000_CE","underlying":"NIFTY","expiry":"2026-12-15","strike":25000,"option_type":"OPTION_CE","lot_size":65,"ltp":150,"bid":149.9,"ask":150.1,"bid_qty":650,"ask_qty":650,"delta":0.5,"quoted_at":"2026-12-11T10:30:00+05:30"}]}
```

The JSON result reports decision counts, realized P&L, open trades, equity at the last available mark, win rate and maximum observed drawdown. Use independently collected quote recordings for performance evaluation. The test fixtures exercise engine behavior.

### Comparing entry and exit policies

The running engine sizes whole lots using the configured maximum risk percentage of available cash. It accounts for modeled entry and exit friction when estimating the loss at the stop. Quotes at the future stop and target are unknown, so the estimate uses the observed spread and depth. The Decision Intelligence inspector shows the recorded outcome and contract estimates for new signals.

Run the replay command with the additional option **--compare** to evaluate fixed-risk sizing, score-based Kelly sizing, last-price exit triggers and disabled trailing stops. Each variant starts with a fresh ledger and the same recordings. Resulting fills can differ as cash, exit timing and risk gates change. Use earlier sessions for policy selection and reserve later sessions for evaluation.

New priceable rejected signals follow the same stop, target, trailing, session and execution-cost rules as positions. Unsized signals use a hypothetical single lot. Shadow P&L is reported in net premium points per unit. Existing shadows without quantity and fee records retain their original calculation.

## Verification and hosting

Run `python -m pytest -q` in the backend environment, and `npm --prefix frontend run lint` and `npm --prefix frontend run build` from the repository root. The `/health` endpoint reports background worker status. Quote availability is reported separately in the dashboard.

The Render Blueprint connects the web service to a separate managed PostgreSQL database. Redeploy the web service against the same database. Each signup gets a separate trading schema, while identities and revocable sessions live in the catalog. The persistent disk holds research recordings and any previous SQLite ledger. First provisioning of the configured database incurs a hosting charge.

For an existing installation, back up the previous database and recordings before cutover. The original single-operator ledger has no verified user identity and is retained separately. Public signups always start fresh. Keep database backups outside the service and test a restore into a separate PostgreSQL database. Back up the research volume separately. On local SQLite installations, back up the identity catalog and all workspace files together while the app is stopped.

Market-data format and fee references are available in the [Upstox instrument documentation](https://upstox.com/developer/api-documentation/instruments/), [full quote documentation](https://upstox.com/developer/api-documentation/get-full-market-quote/) and [published charges schedule](https://zerodha.com/charges/).
