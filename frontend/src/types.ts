export type TabKey = 'positions' | 'decisions' | 'chain' | 'learning' | 'ledger';

export type ScreenId =
  | 'overview'
  | 'terminal'
  | 'execution-book'
  | 'decision-intelligence'
  | 'market-chain'
  | 'memory-learning'
  | 'risk-management'
  | 'performance-analytics'
  | 'capital-ledger'
  | 'settings';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface EquityPoint {
  timestamp: number;
  equity: number;
  benchmark?: number;
}

export interface AccountSummary {
  account_id: string;
  total_equity: number;
  available_cash: number;
  reserved_margin: number;
  unrealized_pnl: number;
  realized_pnl: number;
  open_positions_count: number;
  market_state: string;
  currency: string;
  nifty_spot?: number;
  banknifty_spot?: number;
}

export interface Position {
  id: string;
  instrument: string;
  underlying: string;
  direction: string;
  quantity: number;
  entry_price: number;
  current_price: number;
  stop_loss: number;
  take_profit: number;
  capital_allocated?: number;
  unrealized_pnl: number;
  realized_pnl: number;
  total_fees: number;
  status: string;
  exit_reason?: string | null;
  opened_at: string;
  closed_at?: string | null;
}

export interface Decision {
  id: string;
  timestamp?: string;
  instrument: string;
  action: string;
  raw_confidence?: number;
  calibrated_probability?: number;
  calibrated_prob?: number;
  expected_value_r?: number;
  expected_r?: number;
  regime: string;
  rationale?: string;
  veto_reason?: string | null;
}

export interface LedgerTx {
  id: string;
  tx_type: string;
  amount: number;
  balance_after: number;
  idempotency_key: string;
  created_at: string;
}

export interface OptionContract {
  symbol: string;
  strike: number;
  option_type: string;
  ltp: number;
  bid: number;
  ask: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  open_interest: number;
}

export interface ToastNotice {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}
