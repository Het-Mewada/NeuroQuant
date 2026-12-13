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
  quote_times?: Record<string, string>;
  quote_max_age?: number;
  quotes_fresh?: boolean;
  quote_source?: string;
  account_id: string;
  total_equity: number;
  available_cash: number;
  reserved_margin: number;
  unrealized_pnl: number;
  realized_pnl: number;
  net_invested_capital?: number;
  total_deposits?: number;
  total_withdrawals?: number;
  open_positions_count: number;
  market_state: string;
  currency: string;
  nifty_spot?: number;
  nifty_change_pct?: number;
  banknifty_spot?: number;
  banknifty_change_pct?: number;
  vix?: number;
  vix_change_pct?: number;
}

export interface EngineStatus {
  entries_paused: boolean;
  emergency_stopped: boolean;
  circuit_breaker_tripped: boolean;
  circuit_breaker_reason: string | null;
  ticks_processed: number;
  last_tick_at: string | null;
  market_state: string;
  operational_mode: string;
  calibration_prior?: number;
}

export interface Position {
  id: string;
  instrument: string;
  underlying: string;
  direction: string;
  quantity: number;
  entry_price: number;
  current_price: number;
  marked_at?: string | null;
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

export interface OrderRecord {
  id: string;
  position_id?: string | null;
  decision_id?: string | null;
  instrument: string;
  side: string;
  order_type: string;
  price: number;
  quantity: number;
  status: string;
  slippage_paid: number;
  fee_incurred: number;
  rejection_reason?: string | null;
  submitted_at: string;
  executed_at?: string | null;
}

export interface Decision {
  entry_outcome?: { status: string; reason: string | null; contract: {
    symbol: string; quantity: number; bid: number; ask: number; bid_qty: number; ask_qty: number;
    modeled_fill: number; risk: number; reward: number; heuristic_expected_pnl?: number;
  } | null };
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
  features_json?: string;
  rationale?: string;
  veto_reason?: string | null;
}

export interface LedgerTx {
  id: string;
  tx_type: string;
  amount: number;
  balance_after: number;
  idempotency_key: string;
  metadata_json?: string;
  created_at: string;
}

export interface OptionContract {
  quoted_at?: string | null;
  symbol: string;
  underlying?: string;
  strike: number;
  expiry?: string;
  option_type: string;
  lot_size?: number;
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

export interface CandleBar {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap: number | null;
  ema20: number;
}

export interface DetectedPatternSignal {
  name: string;
  category: 'candlestick' | 'price_action';
  bias: 'BULLISH' | 'BEARISH';
  confidence_boost: number;
  stop_loss?: number | null;
  target?: number | null;
  description: string;
}

export interface PatternScanResponse {
  instrument: string;
  interval: string;
  net_bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  bullish_score: number;
  bearish_score: number;
  signals: DetectedPatternSignal[];
}

export interface CounterfactualItem {
  id: string;
  decision_id: string;
  instrument: string;
  shadow_entry_price: number;
  shadow_exit_price?: number | null;
  hypothetical_pnl?: number | null;
  hypothetical_pnl_pct?: number | null;
  tracking_duration_sec: number;
  evaluated_at?: string | null;
}

export interface EpisodicCase {
  case_id: string;
  instrument: string;
  regime: string;
  action: string;
  outcome_pnl: number;
  outcome_won: boolean;
  return_r: number;
  created_at: string;
}

export interface PostMortemItem {
  id: string;
  position_id: string;
  instrument: string;
  realized_pnl: number;
  won: boolean;
  verdict: string;
  fee_drag_pct: number;
  mae_ratio: number;
  mfe_ratio: number;
  forecast_prob: number;
  insight: string;
  created_at?: string | null;
}

export interface CalibrationBin {
  bin: number;
  avg_predicted: number;
  empirical_win_rate: number;
  count: number;
}

export interface MemoryOverview {
  brier_score: number | null;
  ece?: number | null;
  calibration_prior?: number;
  calibration_samples: number;
  calibration_bins?: CalibrationBin[];
  episodic_cases_count: number;
  episodic_cases: EpisodicCase[];
  post_mortems?: PostMortemItem[];
  vetoed_decisions_count: number;
  total_decisions_count: number;
  counterfactuals: CounterfactualItem[];
}

export interface RiskOverview {
  circuit_breaker_tripped: boolean;
  circuit_breaker_reason: string | null;
  market_state: string;
  open_positions_count: number;
  max_concurrent_positions: number;
  max_daily_loss_pct: number;
  max_trade_risk_pct: number;
  max_portfolio_drawdown_pct: number;
  min_reward_risk_ratio: number;
  daily_loss_limit_inr: number;
  daily_pnl: number;
  current_drawdown_pct: number;
  single_trade_limit_inr: number;
  current_unrealized_pnl: number;
  risk_at_stop_inr: number;
  risk_at_stop_pct: number;
  reserved_margin: number;
  total_equity: number;
}

export interface AnalyticsOverview {
  total_closed_trades: number;
  winning_trades: number;
  losing_trades: number;
  win_rate_pct: number;
  profit_factor: number | null;
  net_realized_pnl: number;
  gross_profit: number;
  gross_loss: number;
  avg_win: number;
  avg_loss: number;
  total_fees: number;
  total_slippage: number;
  max_drawdown_pct: number;
  realized_curve: Array<{
    timestamp: string;
    equity: number;
    pnl: number;
    instrument: string;
  }>;
  by_underlying: Array<{
    underlying: string;
    trades: number;
    wins: number;
    net_pnl: number;
    fees: number;
  }>;
}

export interface RuntimeSettings {
  project_name: string;
  version: string;
  operational_mode: string;
  initial_virtual_capital: number;
  currency: string;
  data_provider: string;
  target_indices: string[];
  slippage_bps: number;
  brokerage_per_order: number;
  stt_options_sell_pct: number;
  exchange_turnover_pct: number;
  gst_pct: number;
  stamp_duty_buy_pct: number;
  telegram_enabled: boolean;
  telegram_configured: boolean;
  upstox_configured: boolean;
  angel_configured: boolean;
  schedule: {
    market_tz: string;
    pre_market: string;
    market_open: string;
    no_trade_open: string;
    wind_down: string;
    auto_square_off: string;
    market_close: string;
  };
}

export interface LiveTickEvent {
  instrument: string;
  ltp: number;
  volume: number;
  timestamp: string;
}

export interface ToastNotice {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}
