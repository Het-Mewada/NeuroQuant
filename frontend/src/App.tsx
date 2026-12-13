import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { MobileNav } from './components/layout/MobileNav';
import { CommandPalette } from './components/layout/CommandPalette';
import { OverviewScreen } from './components/screens/OverviewScreen';
import { TerminalScreen } from './components/screens/TerminalScreen';
import { ExecutionBookScreen } from './components/screens/ExecutionBookScreen';
import { DecisionIntelligenceScreen } from './components/screens/DecisionIntelligenceScreen';
import { MarketChainScreen } from './components/screens/MarketChainScreen';
import { MemoryLearningScreen } from './components/screens/MemoryLearningScreen';
import { RiskManagementScreen } from './components/screens/RiskManagementScreen';
import { PerformanceAnalyticsScreen } from './components/screens/PerformanceAnalyticsScreen';
import { CapitalLedgerScreen } from './components/screens/CapitalLedgerScreen';
import { SettingsScreen } from './components/screens/SettingsScreen';
import type {
  AccountSummary,
  Decision,
  EngineStatus,
  EquityPoint,
  LedgerTx,
  LiveTickEvent,
  OrderRecord,
  Position,
  ScreenId,
  ThemeMode,
  ToastNotice,
} from './types';

const BACKEND_HTTP = window.location.origin;
const BACKEND_WS = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws/telemetry`;

function applyThemeToDom(mode: ThemeMode) {
  const isDark =
    mode === 'dark' ||
    (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', isDark);
}

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ScreenId>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return (localStorage.getItem('nq-theme') as ThemeMode) || 'dark';
    } catch {
      return 'dark';
    }
  });

  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [closedPositions, setClosedPositions] = useState<Position[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [ledger, setLedger] = useState<LedgerTx[]>([]);
  const [chainVix, setChainVix] = useState<number>(0);
  const [vixChangePct, setVixChangePct] = useState<number>(0);
  const [clock, setClock] = useState(Date.now);
  const fetching = useRef(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [lastTickEvent, setLastTickEvent] = useState<LiveTickEvent | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const [liveTick, setLiveTick] = useState<{
    nse: number;
    nseDeltaPct: number;
    bnf: number;
    bnfDeltaPct: number;
  }>({
    nse: 0,
    nseDeltaPct: 0,
    bnf: 0,
    bnfDeltaPct: 0,
  });

  const [equityHistory, setEquityHistory] = useState<EquityPoint[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((tone: ToastNotice['tone'], message: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), tone, message });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const handleChangeTheme = useCallback((mode: ThemeMode) => {
    setTheme(mode);
    applyThemeToDom(mode);
    try {
      localStorage.setItem('nq-theme', mode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(true);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const fetchData = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const [sumRes, engRes, posRes, histRes, ordRes, decRes, ledRes] = await Promise.all([
        fetch(`${BACKEND_HTTP}/api/v1/summary`),
        fetch(`${BACKEND_HTTP}/api/v1/engine/status`),
        fetch(`${BACKEND_HTTP}/api/v1/positions/active`),
        fetch(`${BACKEND_HTTP}/api/v1/positions/history?limit=30`),
        fetch(`${BACKEND_HTTP}/api/v1/orders?limit=50`),
        fetch(`${BACKEND_HTTP}/api/v1/decisions?limit=50`),
        fetch(`${BACKEND_HTTP}/api/v1/ledger?limit=100`),
      ]);

      if (sumRes.status === 401) window.dispatchEvent(new Event("session-expired"));
      if (sumRes.ok) {
        const sData: AccountSummary = await sumRes.json();
        setSummary(sData);
        if (typeof sData.total_equity === 'number') {
          setEquityHistory((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.equity === sData.total_equity && prev.length > 0) {
              return prev;
            }
            return [...prev.slice(-119), { timestamp: Date.now(), equity: sData.total_equity }];
          });
        }
        if (typeof sData.nifty_spot === 'number' && sData.nifty_spot > 0) {
          setLiveTick((prev) => ({
            ...prev,
            nse: sData.nifty_spot!,
            nseDeltaPct:
              typeof sData.nifty_change_pct === 'number' ? sData.nifty_change_pct : prev.nseDeltaPct,
          }));
        }
        if (typeof sData.banknifty_spot === 'number' && sData.banknifty_spot > 0) {
          setLiveTick((prev) => ({
            ...prev,
            bnf: sData.banknifty_spot!,
            bnfDeltaPct:
              typeof sData.banknifty_change_pct === 'number'
                ? sData.banknifty_change_pct
                : prev.bnfDeltaPct,
          }));
        }
        if (typeof sData.vix === 'number' && sData.vix > 0) {
          setChainVix(sData.vix);
        }
        if (typeof sData.vix_change_pct === 'number') {
          setVixChangePct(sData.vix_change_pct);
        }
      }

      if (engRes.ok) setEngineStatus(await engRes.json());
      if (posRes.ok) setPositions(await posRes.json());
      if (histRes.ok) setClosedPositions(await histRes.json());
      if (ordRes.ok) setOrders(await ordRes.json());
      if (decRes.ok) setDecisions(await decRes.json());
      if (ledRes.ok) setLedger(await ledRes.json());
    } catch {
      // Timestamps in the last response continue aging during outages.
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = window.setInterval(() => { setClock(Date.now()); void fetchData(); }, 3500);
    return () => window.clearInterval(interval);
  }, [fetchData]);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;

    const connectWs = () => {
      try {
        const ws = new WebSocket(BACKEND_WS);
        wsRef.current = ws;

        ws.onopen = () => setWsConnected(true);

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            const eventType = payload.event_type || payload.type;
            if (eventType === 'TickReceived' && payload.data) {
              const d = payload.data;
              if (typeof d.instrument === 'string' && typeof d.ltp === 'number') {
                setLastTickEvent({
                  instrument: d.instrument,
                  ltp: d.ltp,
                  volume: typeof d.volume === 'number' ? d.volume : 0,
                  timestamp: typeof d.timestamp === 'string' ? d.timestamp : new Date().toISOString(),
                });
              }
              setLiveTick((prev) => ({
                nse: typeof d.nifty === 'number' && d.nifty > 0 ? d.nifty : prev.nse,
                nseDeltaPct:
                  typeof d.nifty_change_pct === 'number' ? d.nifty_change_pct : prev.nseDeltaPct,
                bnf: typeof d.banknifty === 'number' && d.banknifty > 0 ? d.banknifty : prev.bnf,
                bnfDeltaPct:
                  typeof d.banknifty_change_pct === 'number'
                    ? d.banknifty_change_pct
                    : prev.bnfDeltaPct,
              }));
              if (typeof d.vix === 'number') {
                setChainVix(d.vix);
              }
              if (typeof d.vix_change_pct === 'number') {
                setVixChangePct(d.vix_change_pct);
              }
            } else if (
              eventType === 'DecisionEvaluated' ||
              eventType === 'PositionOpened' ||
              eventType === 'PositionsMarkedToMarket'
            ) {
              fetchData();
            }
          } catch {
            // Ignore malformed frame
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!disposed) reconnectTimer = window.setTimeout(connectWs, 3000);
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, [fetchData]);

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <Sidebar
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        wsConnected={wsConnected}
        marketState={summary?.market_state ?? 'Connecting'}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden pb-24 md:pb-0">
        <TopBar
          activeScreen={activeScreen}
          niftySpot={liveTick.nse}
          niftyDeltaPct={liveTick.nseDeltaPct}
          bankNiftySpot={liveTick.bnf}
          bankNiftyDeltaPct={liveTick.bnfDeltaPct}
          marketState={summary?.market_state ?? 'Connecting'}
          wsConnected={wsConnected}
          hasUnreadDecisions={decisions.length > 0}
          onOpenCommandPalette={() => setCmdOpen(true)}
          onOpenDecisions={() => setActiveScreen('decision-intelligence')}
          theme={theme}
          onChangeTheme={handleChangeTheme}
        />

        <div className="px-gutter-md text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary" role="status">
          {summary?.quote_source ?? 'Market feed'} · {['NIFTY', 'BANKNIFTY'].map(index => {
            const stamp = summary?.quote_times?.[index];
            if (!stamp) return index + ' awaiting quote';
            const date = new Date(stamp);
            const age = (clock - date.getTime()) / 1000;
            return index + ' ' + date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric',
              month: 'short', hour: '2-digit', minute: '2-digit' }) + ' IST' +
              (age > (summary?.quote_max_age ?? 90) ? ' (stale)' : '');
          }).join(' · ')}

        </div>

        {/* Mobile Live Ticker Strip */}
        <div className="lg:hidden px-gutter-md py-gutter-sm bg-light-surface-secondary dark:bg-dark-surface-secondary border-b border-light-border dark:border-dark-border flex items-center justify-between gap-gutter-md overflow-x-auto">
          <div className="flex items-center gap-gutter-sm shrink-0">
            <span className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              NIFTY
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {liveTick.nse > 0 ? liveTick.nse.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '—'}
            </span>
          </div>
          <div className="flex items-center gap-gutter-sm shrink-0">
            <span className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              BANKNIFTY
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {liveTick.bnf > 0 ? liveTick.bnf.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '—'}
            </span>
          </div>
          <span className="font-label text-label-sm text-light-on-profit-subtle dark:text-dark-on-profit-subtle shrink-0">
            {summary?.market_state ?? 'Connecting'}
          </span>
        </div>

        <main className="flex-1 p-gutter-md lg:p-gutter-lg max-w-[1600px] w-full min-w-0 mx-auto flex flex-col gap-gutter-lg">
          {activeScreen === 'overview' && (
            <OverviewScreen
              summary={summary}
              positions={positions}
              closedPositions={closedPositions}
              decisions={decisions}
              equityHistory={equityHistory}
              vix={chainVix}
              vixChangePct={vixChangePct}
              wsConnected={wsConnected}
              onNavigate={setActiveScreen}
            />
          )}

          {activeScreen === 'terminal' && (
            <TerminalScreen
              engineStatus={engineStatus}
              positions={positions}
              orders={orders}
              decisions={decisions}
              vix={chainVix}
              niftySpot={liveTick.nse}
              bankNiftySpot={liveTick.bnf}
              marketState={summary?.market_state ?? 'Connecting'}
              lastTickEvent={lastTickEvent}
              onRefreshEngine={fetchData}
              onNavigate={setActiveScreen}
              onNotify={showToast}
            />
          )}

          {activeScreen === 'execution-book' && (
            <ExecutionBookScreen
              positions={positions}
              closedPositions={closedPositions}
              orders={orders}
              marketState={summary?.market_state ?? 'Connecting'}
              vix={chainVix}
              onRefresh={fetchData}
              onNotify={showToast}
            />
          )}

          {activeScreen === 'decision-intelligence' && (
            <DecisionIntelligenceScreen
              decisions={decisions}
              calibrationPrior={engineStatus?.calibration_prior ?? 0.5}
            />
          )}

          {activeScreen === 'market-chain' && (
            <MarketChainScreen
              initialSpotNifty={liveTick.nse}
              initialSpotBnf={liveTick.bnf}
              initialVix={chainVix}
            />
          )}

          {activeScreen === 'memory-learning' && (
            <MemoryLearningScreen closedPositions={closedPositions} />
          )}

          {activeScreen === 'risk-management' && (
            <RiskManagementScreen positions={positions} onNotify={showToast} />
          )}

          {activeScreen === 'performance-analytics' && (
            <PerformanceAnalyticsScreen />
          )}

          {activeScreen === 'capital-ledger' && (
            <CapitalLedgerScreen
              summary={summary}
              ledger={ledger}
              onRefresh={fetchData}
              onNotify={showToast}
            />
          )}

          {activeScreen === 'settings' && (
            <SettingsScreen
              theme={theme}
              onChangeTheme={handleChangeTheme}
              wsConnected={wsConnected}
              marketState={summary?.market_state ?? 'Connecting'}
              onNotify={showToast}
            />
          )}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-16 md:bottom-4 right-4 z-50 flex items-center gap-gutter-sm px-3 py-2 rounded bg-light-surface-elevated dark:bg-dark-surface-elevated border border-light-border dark:border-dark-border shadow-lg"
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-light-loss dark:text-dark-loss shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-light-profit dark:text-dark-profit shrink-0" />
          )}
          <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
            {toast.message}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <MobileNav
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        onOpenCommandPalette={() => setCmdOpen(true)}
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onSelectScreen={setActiveScreen}
      />
    </div>
  );
}
