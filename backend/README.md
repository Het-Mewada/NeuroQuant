
## Evaluate the entry score on recorded market sessions

Run the backend during market hours with a working market-data feed. By default it appends files to `research-recordings` relative to its working directory. Set `RESEARCH_RECORDING_DIR` to a persistent volume on hosted deployments, or an empty string to disable capture. Monitor free space and archive completed sessions. Use one backend writer per directory.

The daily decision file captures the candles, tick, session inputs, VIX timestamp, decision, gate outcome, selected contract terms, and the available option chain. Separate daily tick and mark files preserve the index feed and the books used to manage actual and shadow positions. The recorder also requests a chain on eligible no-trade minutes to provide comparison entries. This adds provider traffic and can slow the polling loop. Missing data stays missing.

From the backend directory, choose a future IST session as the first holdout day and register it **before inspecting those sessions**. Use the same effective risk and cost settings as the backend process. For example, in PowerShell:

```powershell
$firstHoldout = (Get-Date).AddDays(7).ToString('yyyy-MM-dd')
.\.venv\Scripts\python.exe -m app.research research-recordings --holdout-from $firstHoldout --register
.\.venv\Scripts\python.exe -m app.research research-recordings --holdout-from $firstHoldout --trades
```

Registration saves the policy fingerprint, score floor, and split date. Reports reject conflicting code, settings, or a changed registered split. Start a separate recording directory for each new experiment. Without registration the split is retrospective. Rerun the report as sessions accumulate. The separate `app.replay` CLI consumes its documented observation format.

The candidate keeps accepted entries with raw score at least `RESEARCH_SCORE_FLOOR` (default 0.80). Each decision records that choice prospectively. The report models one lot for every priceable signal with the same fill, fee, stop, target, and trailing rules. It reports three fixed score bands and separates accepted, candidate, and skipped entries. A matched control uses the next unused eligible no-trade observation of the same contract in the same half-hour and session, with the signal's stop and target distances. The paired comparison counts only pairs where both outcomes resolved. Inspect unmatched and unresolved counts for selection bias.

New recordings use the executable books from position management. A separate polling task follows each priceable signal contract through the session, including after the engine closes its position so a later matched entry still has coverage. Both loops wait two seconds between passes. Network latency, provider caching, rate limits and the number of contracts affect the actual observation interval. The research-only task has a separate feed lock. No observed book can establish the path between polls.

The one-lot comparison uses the first observed exit and reports missing books and long gaps as unresolved. For accepted positions the report repeats the simulation at the engine's actual quantity and compares the exit reason, time and fill against the position ID in the mark log. Manual or unrecorded exits can appear as missing. Inspect the reconciliation counts before interpreting score or cost results. Diagnostics distinguish moves that never cleared the entry ask, positive quoted moves erased by costs, and profit given back between the best observed bid and exit. Giveback alone does not establish that an earlier exit rule would perform better.

Use a new recording directory and register the current fingerprint for a new forward experiment. From the backend directory:

```powershell
.\.venv\Scripts\python.exe -m app.research research-recordings --holdout-from $firstHoldout --portfolios --trades
.\.venv\Scripts\python.exe -m app.research research-recordings --holdout-from $firstHoldout --follow
```

The portfolio report starts four independent accounts with the same initial cash in each partition. Both the current rule and candidate see every recorded, priceable signal. Each account applies its own sizing, cash, fees, position limits, exits and loss controls. The stress arms double the modeled fill penalty on both sides. The candidate defaults to the registered score threshold. To investigate one different hypothesis, set the score floor to zero and either set `RESEARCH_MAX_COST_SHARE` (maximum modeled friction as a fraction of the pre-cost target profit) or disable `RESEARCH_TRAILING` **before** registering. Use the same settings for capture and evaluation.

Follow mode runs in a separate process, repeatedly evaluating a fixed copy of the complete recorded lines available at each refresh. It can be restarted from the recordings. The account report shows realized results, remaining open positions, marked equity, drawdown and quote gaps. After a gap it can value or exit a position at the next available book, so treat those account results as coverage-limited. Check the holdout separately from development. Day-bootstrap intervals on the one-lot report have little evidential value with few sessions.
