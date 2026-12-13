import { useCallback, useEffect, useState } from 'react';
import type { RiskOverview, RuntimeSettings, ThemeMode } from '../../types';

interface SettingsScreenProps {
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  wsConnected: boolean;
  marketState: string;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

const BACKEND_HTTP = window.location.origin;

export function SettingsScreen({
  theme,
  onChangeTheme,
  wsConnected,
  marketState,
  onNotify,
}: SettingsScreenProps) {
  const [settingsData, setSettingsData] = useState<RuntimeSettings | null>(null);

  const [dataProvider, setDataProvider] = useState('mock');
  const [slippageBps, setSlippageBps] = useState('8');
  const [brokerage, setBrokerage] = useState('20');
  const [telegramEnabled, setTelegramEnabled] = useState(true);

  const [maxDailyLoss, setMaxDailyLoss] = useState('4');
  const [maxTradeRisk, setMaxTradeRisk] = useState('2');
  const [maxDrawdown, setMaxDrawdown] = useState('5');
  const [maxConcurrent, setMaxConcurrent] = useState('3');
  const [minRR, setMinRR] = useState('1.5');

  const [riskLoaded, setRiskLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const [setRes, riskRes] = await Promise.all([
        fetch(`${BACKEND_HTTP}/api/v1/settings`),
        fetch(`${BACKEND_HTTP}/api/v1/risk`),
      ]);
      setLoadError(!setRes.ok || !riskRes.ok);
      if (setRes.ok) {
        const s: RuntimeSettings = await setRes.json();
        setSettingsData(s);
        setDataProvider(s.data_provider);
        setSlippageBps(String(s.slippage_bps));
        setBrokerage(String(s.brokerage_per_order));
        setTelegramEnabled(s.telegram_enabled);
      }
      if (riskRes.ok) {
        const r: RiskOverview = await riskRes.json();
        setMaxDailyLoss(String(r.max_daily_loss_pct));
        setMaxTradeRisk(String(r.max_trade_risk_pct));
        setMaxDrawdown(String(r.max_portfolio_drawdown_pct));
        setMaxConcurrent(String(r.max_concurrent_positions));
        setMinRR(String(r.min_reward_risk_ratio));
        setRiskLoaded(true);
      }
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSave = async () => {
    setSaving(true);
    setSavedNotice(false);
    try {
      const [sRes, rRes] = await Promise.all([
        fetch(`${BACKEND_HTTP}/api/v1/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data_provider: dataProvider,
            slippage_bps: Number(slippageBps),
            brokerage_per_order: Number(brokerage),
            telegram_enabled: telegramEnabled,
          }),
        }),
        fetch(`${BACKEND_HTTP}/api/v1/risk`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            max_daily_loss_pct: Number(maxDailyLoss),
            max_trade_risk_pct: Number(maxTradeRisk),
            max_portfolio_drawdown_pct: Number(maxDrawdown),
            max_concurrent_positions: Number(maxConcurrent),
            min_reward_risk_ratio: Number(minRR),
          }),
        }),
      ]);
      if (sRes.ok && rRes.ok) {
        setSavedNotice(true);
        onNotify('success', 'Runtime engine and risk configuration saved.');
        await loadConfig();
      } else {
        onNotify('error', 'Failed to persist configuration changes.');
      }
    } catch {
      onNotify('error', 'Error connecting to settings endpoints.');
    } finally {
      setSaving(false);
    }
  };

  if (!settingsData || !riskLoaded) {
    return <section role="status">{loadError
      ? <button type="button" onClick={loadConfig}>Settings unavailable · Retry</button>
      : 'Loading workspace settings…'}</section>;
  }

  return (
    <div className="max-w-[1200px] w-full mx-auto flex flex-col gap-gutter-md">
      {/* Save Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-light-border dark:border-dark-border">
        <div>
          <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Workspace &amp; Engine Configuration
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Operational risk limits and friction parameters are synced directly with the FastAPI engine.
          </p>
        </div>
        <div className="flex items-center gap-gutter-sm">
          <button type="button" onClick={async () => {
            const response = await fetch('/auth/session', { method: 'DELETE' });
            if (response.ok) window.location.reload();
          }}>Sign out</button>
          {savedNotice && (
            <span className="font-mono text-mono-sm text-light-profit dark:text-dark-profit">
              Saved
            </span>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-gutter-md py-gutter-sm rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-lg hover:opacity-90 transition-colors duration-state-change disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Settings Grid: 2 Cohesive Hairline-Divided Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch">
        {/* Left Column: System Identity, Appearance & Notifications */}
        <div className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg divide-y divide-light-border dark:divide-dark-border flex flex-col">
          {/* System Identity */}
          <section aria-label="System Identity" className="p-gutter-md lg:p-gutter-lg flex flex-col justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-md">
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Engine Identity &amp; Market Schedule
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Engine Name
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={settingsData?.project_name ?? 'NeuroQuant Autonomous Trading Engine'}
                    className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary px-3 py-1.5"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Market Timezone
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={settingsData?.schedule.market_tz ?? 'Asia/Kolkata'}
                    className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary px-3 py-1.5"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between pt-gutter-sm border-t border-light-border dark:border-dark-border">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Trading Window (IST)
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                {settingsData?.schedule.market_open ?? '09:15'} –{' '}
                {settingsData?.schedule.market_close ?? '15:30'} (Square-off{' '}
                {settingsData?.schedule.auto_square_off ?? '15:15'})
              </span>
            </div>
          </section>

          {/* Appearance */}
          <section aria-label="Appearance Preferences" className="p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Appearance
            </h3>
            <div className="flex items-center justify-between gap-gutter-sm">
              <div>
                <div className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  Theme Mode
                </div>
                <div className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Obsidian (dark) or Porcelain (light)
                </div>
              </div>
              <div className="inline-flex items-center p-0.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border shrink-0">
                {(['light', 'dark', 'system'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeTheme(mode)}
                    className={`px-2.5 py-1 rounded-sm font-label text-label-sm capitalize ${
                      theme === mode
                        ? 'bg-light-surface dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                        : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Notifications & Integrations */}
          <section aria-label="Notification Preferences" className="p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-sm flex-1">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface mb-1">
              Notifications &amp; Feeds
            </h3>
            <label className="flex items-center justify-between py-1.5 cursor-pointer">
              <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                Telegram Bot Trade Alerts ({settingsData?.telegram_configured ? 'Configured' : 'Not Configured'})
              </span>
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="rounded border-light-border dark:border-dark-border text-light-primary dark:text-dark-primary focus:ring-0"
              />
            </label>
            <div className="py-1.5 flex items-center justify-between font-mono text-mono-sm">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Upstox access token
              </span>
              <span className="text-light-on-surface dark:text-dark-on-surface">
                {settingsData?.upstox_configured ? 'Configured' : 'Missing'}
              </span>
            </div>
          </section>
        </div>

        {/* Right Column: Operational Friction, Risk & Market Data Controls */}
        <div className="lg:col-span-6 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg divide-y divide-light-border dark:divide-dark-border flex flex-col">
          {/* Execution Friction & Feed */}
          <section aria-label="Execution Parameters" className="p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm">
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                Execution Friction &amp; Market Data
              </h3>
              <span className="font-label text-label-sm px-2 py-0.5 rounded-sm bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle shrink-0">
                SIMULATED FILLS
              </span>
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-provider" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Data Provider
                </label>
                <select
                  id="cfg-provider"
                  value={dataProvider}
                  onChange={(e) => setDataProvider(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface px-2.5 py-1.5"
                >
                  <option value="mock">Yahoo indices / NSE options</option>
                  <option value="upstox" disabled={!settingsData?.upstox_configured}>Upstox</option>
                  <option value="angelone" disabled>Angel One (unavailable)</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-slip" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Slippage (bps)
                </label>
                <input
                  id="cfg-slip"
                  type="number"
                  step="0.5"
                  value={slippageBps}
                  onChange={(e) => setSlippageBps(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-brok" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Brokerage (₹)
                </label>
                <input
                  id="cfg-brok"
                  type="number"
                  step="1"
                  value={brokerage}
                  onChange={(e) => setBrokerage(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
            </div>
          </section>

          {/* Risk Limits */}
          <section aria-label="Operational Risk Limits" className="p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Risk Limits
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
              <div className="flex flex-col gap-1">
                <label htmlFor="lim-daily" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Daily Loss (%)
                </label>
                <input
                  id="lim-daily"
                  type="number"
                  step="0.25"
                  value={maxDailyLoss}
                  onChange={(e) => setMaxDailyLoss(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="lim-trade" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Max Trade Risk (%)
                </label>
                <input
                  id="lim-trade"
                  type="number"
                  step="0.25"
                  value={maxTradeRisk}
                  onChange={(e) => setMaxTradeRisk(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="lim-dd" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Max Drawdown (%)
                </label>
                <input
                  id="lim-dd"
                  type="number"
                  step="0.5"
                  value={maxDrawdown}
                  onChange={(e) => setMaxDrawdown(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="lim-conc" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Max Positions
                </label>
                <input
                  id="lim-conc"
                  type="number"
                  min="1"
                  max="10"
                  value={maxConcurrent}
                  onChange={(e) => setMaxConcurrent(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="lim-rr" className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Min Reward : Risk
                </label>
                <input
                  id="lim-rr"
                  type="number"
                  step="0.1"
                  value={minRR}
                  onChange={(e) => setMinRR(e.target.value)}
                  className="rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface px-3 py-1.5"
                />
              </div>
            </div>
          </section>

          {/* Market Data & Session Status */}
          <section aria-label="Market Data and Session Status" className="p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-sm">
            <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Market Data &amp; Session Status
            </h3>
            <dl className="divide-y divide-light-border dark:divide-dark-border font-mono text-mono-sm tabular-nums">
              <div className="py-2 flex justify-between">
                <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Telemetry Stream
                </dt>
                <dd
                  className={
                    wsConnected
                      ? 'text-light-profit dark:text-dark-profit'
                      : 'text-light-warning dark:text-dark-warning'
                  }
                >
                  {wsConnected ? 'WebSocket Connected' : 'HTTP Polling Fallback'}
                </dd>
              </div>
              <div className="py-2 flex justify-between">
                <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Market State
                </dt>
                <dd className="text-light-on-surface dark:text-dark-on-surface">{marketState}</dd>
              </div>
              <div className="py-2 flex justify-between">
                <dt className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  Order Execution
                </dt>
                <dd className="text-light-on-surface dark:text-dark-on-surface">
                  Internal Fill Model
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
