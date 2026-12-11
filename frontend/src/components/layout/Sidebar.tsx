import {
  BookOpenCheck,
  CandlestickChart,
  ChevronsUpDown,
  FlaskConical,
  GitBranch,
  LayoutDashboard,
  LineChart,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  SlidersHorizontal,
  Table2,
  Wallet,
} from 'lucide-react';
import type { ScreenId } from '../../types';
import { NAV_ITEMS } from './navigation';

interface SidebarProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  wsConnected: boolean;
  marketState: string;
}

const ICONS: Record<ScreenId, typeof LayoutDashboard> = {
  overview: LayoutDashboard,
  terminal: CandlestickChart,
  'execution-book': BookOpenCheck,
  'decision-intelligence': GitBranch,
  'market-chain': Table2,
  'memory-learning': FlaskConical,
  'risk-management': ShieldCheck,
  'performance-analytics': LineChart,
  'capital-ledger': Wallet,
  settings: SlidersHorizontal,
};

const GROUPS: Array<'Workspace' | 'Intelligence' | 'Account'> = [
  'Workspace',
  'Intelligence',
  'Account',
];

export function Sidebar({
  activeScreen,
  onSelectScreen,
  collapsed,
  onToggleCollapse,
  wsConnected,
  marketState,
}: SidebarProps) {
  return (
    <aside
      className={`hidden md:flex flex-col justify-between shrink-0 min-h-screen bg-light-surface dark:bg-dark-surface border-r border-light-border dark:border-dark-border transition-all duration-state-change ease-state-change ${
        collapsed ? 'w-[64px]' : 'w-[240px]'
      }`}
    >
      <div className="flex flex-col">
        {/* Brand & Collapse Toggle */}
        <div className="h-12 px-gutter-md flex items-center justify-between border-b border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => onSelectScreen('overview')}
            className="flex items-center gap-gutter-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary rounded-sm text-left"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0 text-light-primary dark:text-dark-primary"
            >
              <rect x="2.5" y="2.5" width="19" height="19" rx="4" stroke="currentColor" strokeWidth="1.75" />
              <path
                d="M7 15.5L10.5 11L13.5 13.5L17 8.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="17" cy="8.5" r="1.5" fill="currentColor" />
            </svg>
            {!collapsed && (
              <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface tracking-tight">
                NeuroQuant
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary transition-colors duration-state-change"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Primary Navigation" className="p-gutter-sm flex flex-col gap-gutter-md">
          {GROUPS.map((group) => {
            const items = NAV_ITEMS.filter((item) => item.group === group);
            return (
              <div key={group} className="flex flex-col gap-0.5">
                {!collapsed && (
                  <span className="px-gutter-sm py-gutter-xs font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    {group}
                  </span>
                )}
                {items.map((item) => {
                  const Icon = ICONS[item.id];
                  const active = activeScreen === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectScreen(item.id)}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={`flex items-center gap-gutter-sm px-gutter-sm py-2 rounded-sm font-label text-label-lg transition-colors duration-state-change text-left ${
                        active
                          ? 'bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle'
                          : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active ? 'text-light-primary dark:text-dark-primary' : ''
                        }`}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Sidebar Bottom System Health & Profile */}
      <div className="p-gutter-sm border-t border-light-border dark:border-dark-border flex flex-col gap-gutter-sm">
        {!collapsed && (
          <div className="px-gutter-sm py-gutter-sm rounded bg-light-surface-secondary dark:bg-dark-surface-secondary flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Telemetry
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    wsConnected
                      ? 'bg-light-profit dark:bg-dark-profit'
                      : 'bg-light-warning dark:bg-dark-warning'
                  }`}
                />
                {wsConnected ? 'WS Live' : 'Polling'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                Market Feed
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                <span className="w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary" />
                {marketState || 'Connecting'}
              </span>
            </div>
            <div className="pt-1 mt-0.5 border-t border-light-border dark:border-dark-border flex items-center justify-between">
              <span className="font-label text-label-sm text-light-on-warning-subtle dark:text-dark-on-warning-subtle">
                PAPER ENVIRONMENT
              </span>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => onSelectScreen('settings')}
          className="flex items-center justify-between gap-gutter-sm px-gutter-sm py-2 rounded-sm hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary transition-colors duration-state-change text-left"
        >
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-7 h-7 rounded-sm bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle flex items-center justify-center shrink-0 font-label text-label-sm">
              NQ
            </div>
            {!collapsed && (
              <div className="flex flex-col min-w-0">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
                  Quant Desk
                </span>
                <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary truncate">
                  Paper Account
                </span>
              </div>
            )}
          </div>
          {!collapsed && (
            <ChevronsUpDown className="w-3.5 h-3.5 text-light-on-surface-secondary dark:text-dark-on-surface-secondary shrink-0" />
          )}
        </button>
      </div>
    </aside>
  );
}
