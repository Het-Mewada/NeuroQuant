import { useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { MobileNav } from './components/layout/MobileNav';
import { CommandPalette } from './components/layout/CommandPalette';
import { SCREEN_TITLES } from './components/layout/navigation';
import { OverviewScreen } from './components/screens/OverviewScreen';
import type {
  AccountSummary,
  Decision,
  EquityPoint,
  Position,
  ScreenId,
  ThemeMode,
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
  const [positions, setPositions] = useState<Position[]>([]);
  const [closedPositions, setClosedPositions] = useState<Position[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [chainVix, setChainVix] = useState<number>(13.8);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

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
    try {
      const [sumRes, posRes, histRes, decRes, chainRes] = await Promise.all([
        fetch(`${BACKEND_HTTP}/api/v1/summary`),
        fetch(`${BACKEND_HTTP}/api/v1/positions/active`),
        fetch(`${BACKEND_HTTP}/api/v1/positions/history?limit=30`),
        fetch(`${BACKEND_HTTP}/api/v1/decisions?limit=30`),
        fetch(`${BACKEND_HTTP}/api/v1/options/chain?underlying=NIFTY`),
      ]);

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
          setLiveTick((prev) => ({ ...prev, nse: sData.nifty_spot! }));
        }
        if (typeof sData.banknifty_spot === 'number' && sData.banknifty_spot > 0) {
          setLiveTick((prev) => ({ ...prev, bnf: sData.banknifty_spot! }));
        }
      }

      if (posRes.ok) setPositions(await posRes.json());
      if (histRes.ok) setClosedPositions(await histRes.json());
      if (decRes.ok) setDecisions(await decRes.json());
      if (chainRes.ok) {
        const cData = await chainRes.json();
        if (typeof cData.vix === 'number') setChainVix(cData.vix);
      }
    } catch {
      // Silent retry on next poll
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = window.setInterval(fetchData, 3500);
    return () => window.clearInterval(interval);
  }, [fetchData]);

  useEffect(() => {
    let reconnectTimer: number | null = null;

    const connectWs = () => {
      try {
        const ws = new WebSocket(BACKEND_WS);
        wsRef.current = ws;

        ws.onopen = () => setWsConnected(true);

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (payload.type === 'tick' && payload.data) {
              const d = payload.data;
              setLiveTick((prev) => ({
                nse: typeof d.nifty === 'number' ? d.nifty : prev.nse,
                nseDeltaPct:
                  typeof d.nifty_change_pct === 'number' ? d.nifty_change_pct : prev.nseDeltaPct,
                bnf: typeof d.banknifty === 'number' ? d.banknifty : prev.bnf,
                bnfDeltaPct:
                  typeof d.banknifty_change_pct === 'number'
                    ? d.banknifty_change_pct
                    : prev.bnfDeltaPct,
              }));
              if (typeof d.vix === 'number') {
                setChainVix(d.vix);
              }
            }
          } catch {
            // Ignore malformed frame
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connectWs, 3000);
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();
    return () => {
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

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

      <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-0">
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

        {/* Mobile Live Ticker Strip */}
        <div className="lg:hidden px-gutter-md py-gutter-sm bg-light-surface-secondary dark:bg-dark-surface-secondary border-b border-light-border dark:border-dark-border flex items-center justify-between gap-gutter-md overflow-x-auto">
          <div className="flex items-center gap-gutter-sm shrink-0">
            <span className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              NIFTY
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {liveTick.nse.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
          </div>
          <div className="flex items-center gap-gutter-sm shrink-0">
            <span className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              BANKNIFTY
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {liveTick.bnf.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
          </div>
          <span className="font-label text-label-sm text-light-on-profit-subtle dark:text-dark-on-profit-subtle shrink-0">
            {summary?.market_state ?? 'Connecting'}
          </span>
        </div>

        <main className="flex-1 p-gutter-md lg:p-gutter-lg max-w-[1600px] w-full mx-auto flex flex-col gap-gutter-lg">
          {activeScreen === 'overview' ? (
            <OverviewScreen
              summary={summary}
              positions={positions}
              closedPositions={closedPositions}
              decisions={decisions}
              equityHistory={equityHistory}
              vix={chainVix}
              wsConnected={wsConnected}
              onNavigate={setActiveScreen}
            />
          ) : (
            <section className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-lg flex flex-col items-start gap-gutter-md">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {SCREEN_TITLES[activeScreen]}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                This screen is scaffolded in the navigation shell and ready to be implemented next.
              </p>
              <button
                type="button"
                onClick={() => setActiveScreen('overview')}
                className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-lg"
              >
                Back to Portfolio Overview
              </button>
            </section>
          )}
        </main>
      </div>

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
