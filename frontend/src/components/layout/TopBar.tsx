import { useEffect, useState } from 'react';
import { Bell, Monitor, Moon, Search, Sun } from 'lucide-react';
import type { ScreenId, ThemeMode } from '../../types';
import { SCREEN_TITLES } from './navigation';

interface TopBarProps {
  activeScreen: ScreenId;
  niftySpot: number;
  niftyDeltaPct: number;
  bankNiftySpot: number;
  bankNiftyDeltaPct: number;
  marketState: string;
  wsConnected: boolean;
  hasUnreadDecisions: boolean;
  onOpenCommandPalette: () => void;
  onOpenDecisions: () => void;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
}

function formatISTTime(date: Date): string {
  return (
    date.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }) + ' IST'
  );
}

export function TopBar({
  activeScreen,
  niftySpot,
  niftyDeltaPct,
  bankNiftySpot,
  bankNiftyDeltaPct,
  marketState,
  wsConnected,
  hasUnreadDecisions,
  onOpenCommandPalette,
  onOpenDecisions,
  theme,
  onChangeTheme,
}: TopBarProps) {
  const [istTime, setIstTime] = useState<string>(() => formatISTTime(new Date()));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIstTime(formatISTTime(new Date()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const isMarketOpen = marketState.toUpperCase().includes('OPEN');

  return (
    <header className="sticky top-0 z-20 h-12 px-gutter-md lg:px-gutter-lg bg-light-surface dark:bg-dark-surface border-b border-light-border dark:border-dark-border flex items-center justify-between gap-gutter-md">
      {/* Left: Breadcrumb & Mobile Brand */}
      <div className="flex items-center gap-gutter-sm min-w-0">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="md:hidden shrink-0 text-light-primary dark:text-dark-primary"
        >
          <rect x="2.5" y="2.5" width="19" height="19" rx="4" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7 15.5L10.5 11L13.5 13.5L17 8.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0">
          <span className="hidden xl:inline font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Workspace
          </span>
          <span className="hidden xl:inline text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            /
          </span>
          <h1 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
            {SCREEN_TITLES[activeScreen]}
          </h1>
        </nav>
      </div>

      {/* Center: Live Index Tickers & Market Status */}
      <div className="hidden lg:flex items-center gap-gutter-sm xl:gap-gutter-md min-w-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            NIFTY 50
          </span>
          <span className="font-mono text-mono-sm xl:text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
            {niftySpot > 0 ? niftySpot.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
          </span>
          <span
            className={`font-mono text-mono-sm tabular-nums ${
              niftyDeltaPct >= 0
                ? 'text-light-profit dark:text-dark-profit'
                : 'text-light-loss dark:text-dark-loss'
            }`}
          >
            {niftyDeltaPct >= 0 ? '+' : ''}
            {niftyDeltaPct.toFixed(2)}%
          </span>
        </div>

        <span className="h-3.5 w-px bg-light-border dark:bg-dark-border shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            BANK NIFTY
          </span>
          <span className="font-mono text-mono-sm xl:text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
            {bankNiftySpot > 0 ? bankNiftySpot.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
          </span>
          <span
            className={`font-mono text-mono-sm tabular-nums ${
              bankNiftyDeltaPct >= 0
                ? 'text-light-profit dark:text-dark-profit'
                : 'text-light-loss dark:text-dark-loss'
            }`}
          >
            {bankNiftyDeltaPct >= 0 ? '+' : ''}
            {bankNiftyDeltaPct.toFixed(2)}%
          </span>
        </div>

        <span className="hidden xl:inline-block h-3.5 w-px bg-light-border dark:bg-dark-border shrink-0" aria-hidden="true" />

        <div className="hidden xl:flex items-center gap-1.5 shrink-0">
          <span role="status" className="inline-flex items-center gap-1.5 shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                wsConnected && isMarketOpen
                  ? 'bg-light-profit dark:bg-dark-profit'
                  : 'bg-light-warning dark:bg-dark-warning'
              }`}
            />
            <span
              className={`font-label text-label-sm ${
                isMarketOpen
                  ? 'text-light-profit dark:text-dark-profit'
                  : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
              }`}
            >
              {marketState || 'Connecting'}
            </span>
          </span>
          <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-secondary dark:text-dark-on-surface-secondary shrink-0">
            {istTime}
          </span>
        </div>
      </div>

      {/* Right: Command Palette, Notifications, Theme Switcher */}
      <div className="flex items-center gap-gutter-sm shrink-0">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Open command palette"
          className="hidden sm:inline-flex items-center gap-1.5 px-2 h-8 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-state-change"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="hidden xl:inline font-body text-body-sm">Search</span>
          <kbd className="font-mono text-mono-sm px-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
            ⌘K
          </kbd>
        </button>

        <button
          type="button"
          onClick={onOpenDecisions}
          aria-label="View AI decisions"
          className="relative inline-flex items-center justify-center w-8 h-8 rounded bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary transition-colors duration-state-change"
        >
          <Bell className="w-4 h-4" />
          {hasUnreadDecisions && (
            <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary" />
          )}
        </button>

        <div
          role="group"
          aria-label="Theme preference"
          className="inline-flex items-center p-0.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border"
        >
          {(
            [
              { mode: 'light', label: 'Light theme (Porcelain)', Icon: Sun },
              { mode: 'dark', label: 'Dark theme (Obsidian)', Icon: Moon },
              { mode: 'system', label: 'System theme preference', Icon: Monitor },
            ] as const
          ).map(({ mode, label, Icon }) => {
            const active = theme === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeTheme(mode)}
                aria-label={label}
                aria-pressed={active}
                className={`inline-flex items-center justify-center w-7 h-7 rounded-sm transition-colors duration-state-change ${
                  active
                    ? 'bg-light-surface dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                    : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
}
