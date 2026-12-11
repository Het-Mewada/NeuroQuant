import type { ScreenId } from '../../types';

export interface NavItem {
  id: ScreenId;
  label: string;
  shortLabel?: string;
  group: 'Workspace' | 'Intelligence' | 'Account';
  shortcut: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', shortLabel: 'Overview', group: 'Workspace', shortcut: 'G O' },
  { id: 'terminal', label: 'AI Trading Terminal', shortLabel: 'Terminal', group: 'Workspace', shortcut: 'G T' },
  { id: 'execution-book', label: 'Execution Book', shortLabel: 'Book', group: 'Workspace', shortcut: 'G E' },
  { id: 'decision-intelligence', label: 'Decision Intelligence', shortLabel: 'AI Feed', group: 'Workspace', shortcut: 'G D' },
  { id: 'market-chain', label: 'Market & Options Chain', shortLabel: 'Chain', group: 'Workspace', shortcut: 'G M' },
  { id: 'memory-learning', label: 'Memory & Learning', group: 'Intelligence', shortcut: 'G L' },
  { id: 'risk-management', label: 'Risk Management', group: 'Intelligence', shortcut: 'G R' },
  { id: 'performance-analytics', label: 'Performance Analytics', group: 'Intelligence', shortcut: 'G P' },
  { id: 'capital-ledger', label: 'Capital Ledger', group: 'Account', shortcut: 'G C' },
  { id: 'settings', label: 'Settings', group: 'Account', shortcut: 'G S' },
];

export const SCREEN_TITLES: Record<ScreenId, string> = {
  overview: 'Portfolio Overview',
  terminal: 'AI Trading Terminal',
  'execution-book': 'Execution Book',
  'decision-intelligence': 'Decision Intelligence',
  'market-chain': 'Market & Options Chain',
  'memory-learning': 'Memory & Learning',
  'risk-management': 'Risk Management',
  'performance-analytics': 'Performance Analytics',
  'capital-ledger': 'Capital Ledger',
  settings: 'Settings',
};
