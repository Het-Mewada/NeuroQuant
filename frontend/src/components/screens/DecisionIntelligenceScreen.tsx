import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Decision } from '../../types';

interface DecisionIntelligenceScreenProps {
  decisions: Decision[];
  calibrationPrior: number;
}

type EventFilter = 'all' | 'entry' | 'exit' | 'hold' | 'veto' | 'regime';

function formatISTTime(ts?: string): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }) + ' IST'
  );
}

function classifyDecision(dec: Decision): EventFilter {
  const a = dec.action.toUpperCase();
  if (dec.veto_reason || a.includes('VETO') || a.includes('REJECT') || a.includes('BLOCK')) {
    return 'veto';
  }
  if (a.includes('ENTER') || a.includes('ENTRY') || a.includes('BUY')) return 'entry';
  if (a.includes('EXIT')) return 'exit';
  if (a.includes('REGIME')) return 'regime';
  return 'hold';
}

function getBadgeStyle(kind: EventFilter): string {
  switch (kind) {
    case 'entry':
      return 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle';
    case 'veto':
      return 'bg-light-warning-subtle dark:bg-dark-warning-subtle text-light-on-warning-subtle dark:text-dark-on-warning-subtle';
    case 'regime':
      return 'bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle';
    default:
      return 'bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface';
  }
}

export function DecisionIntelligenceScreen({
  decisions,
  calibrationPrior,
}: DecisionIntelligenceScreenProps) {
  const [filter, setFilter] = useState<EventFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') return decisions;
    return decisions.filter((d) => classifyDecision(d) === filter);
  }, [decisions, filter]);

  const selectedDecision = useMemo(() => {
    if (selectedId) {
      const found = filtered.find((d) => d.id === selectedId);
      if (found) return found;
    }
    return filtered[0] ?? null;
  }, [filtered, selectedId]);

  const parsedFeatures = useMemo(() => {
    if (!selectedDecision?.features_json) return [];
    try {
      const obj = JSON.parse(selectedDecision.features_json);
      if (obj && typeof obj === 'object') {
        return Object.entries(obj).map(([k, v]) => ({
          key: k,
          value: v,
        }));
      }
    } catch {
      // ignore invalid json
    }
    return [];
  }, [selectedDecision]);

  return (
    <div className="flex flex-col gap-gutter-md">
      {/* Event Type Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
        <div
          role="tablist"
          aria-label="Decision event filter"
          className="flex flex-wrap items-center gap-1 p-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border self-start"
        >
          {(
            [
              { id: 'all', label: `All Events (${decisions.length})` },
              { id: 'entry', label: 'Entries' },
              { id: 'exit', label: 'Exits' },
              { id: 'hold', label: 'Holds' },
              { id: 'veto', label: 'Vetoes' },
              { id: 'regime', label: 'Regime Changes' },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-label-lg transition-colors duration-state-change ${
                  active
                    ? 'bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                    : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
          Audit Stream · Live Telemetry
        </span>
      </div>

      {/* Split View: 7-Col Chronological Feed | 5-Col Detailed Explanation Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-start">
        <section
          aria-label="Decision Audit Feed"
          className="lg:col-span-7 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg divide-y divide-light-border dark:divide-dark-border"
        >
          {filtered.length === 0 ? (
            <div className="p-gutter-lg text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No AI decision events match this filter yet.
            </div>
          ) : (
            filtered.map((dec) => {
              const kind = classifyDecision(dec);
              const isSelected = selectedDecision?.id === dec.id;
              const calProb = dec.calibrated_probability ?? dec.calibrated_prob ?? 0;
              const blocked = Boolean(dec.veto_reason);

              return (
                <article
                  key={dec.id}
                  tabIndex={0}
                  onClick={() => setSelectedId(dec.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(dec.id);
                    }
                  }}
                  className={`cursor-pointer p-gutter-md flex flex-col gap-gutter-xs transition-colors duration-state-change ${
                    isSelected
                      ? 'bg-light-primary-subtle/40 dark:bg-dark-primary-subtle/40'
                      : 'hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <div className="flex items-center gap-gutter-sm">
                      <span
                        className={`font-label text-label-sm px-2 py-0.5 rounded-sm ${getBadgeStyle(
                          kind
                        )}`}
                      >
                        {dec.action}
                      </span>
                      <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface">
                        {dec.instrument}
                      </span>
                    </div>
                    <div className="flex items-center gap-gutter-sm font-mono text-mono-sm tabular-nums">
                      <span className="text-light-primary dark:text-dark-primary">
                        Conf {calProb.toFixed(2)}
                      </span>
                      <span
                        className={
                          blocked
                            ? 'text-light-loss dark:text-dark-loss'
                            : 'text-light-profit dark:text-dark-profit'
                        }
                      >
                        {blocked ? 'Gate: VETOED' : 'Gate: PASS'}
                      </span>
                      <span className="text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                        {formatISTTime(dec.timestamp)}
                      </span>
                    </div>
                  </div>
                  <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                    {dec.veto_reason || dec.rationale || 'No rationale recorded.'}
                  </p>
                  <div className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                    Regime: {dec.regime} · Expected R:{' '}
                    {(dec.expected_value_r ?? dec.expected_r ?? 0).toFixed(2)}
                  </div>
                </article>
              );
            })
          )}
        </section>

        {/* Detailed Explanation Panel (Right 5 Columns) */}
        <aside
          aria-label="Decision Explanation Inspector"
          className="lg:col-span-5 bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md"
        >
          {!selectedDecision ? (
            <div className="py-8 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Select a decision event to inspect its heuristic score and feature vector.
            </div>
          ) : (
            <>
              <header className="flex items-start justify-between gap-gutter-sm pb-gutter-sm border-b border-light-border dark:border-dark-border">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary truncate">
                    {selectedDecision.id.slice(0, 12)} · {formatISTTime(selectedDecision.timestamp)}
                  </span>
                  <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    {selectedDecision.instrument} — {selectedDecision.action}
                  </h2>
                </div>
                <span
                  className={`font-label text-label-sm px-2 py-0.5 rounded-sm shrink-0 ${
                    selectedDecision.veto_reason
                      ? 'bg-light-loss-subtle dark:bg-dark-loss-subtle text-light-on-loss-subtle dark:text-dark-on-loss-subtle'
                      : 'bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle'
                  }`}
                >
                  {selectedDecision.veto_reason ? 'VETOED' : 'STRATEGY SIGNAL'}
                </span>
              </header>

              {/* Heuristic score adjustment */}
              <details open className="group pb-gutter-sm border-b border-light-border dark:border-dark-border">
                <summary className="cursor-pointer list-none flex items-center justify-between font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  <span>Heuristic score adjustment</span>
                  <ChevronDown className="w-4 h-4 text-light-on-surface-secondary dark:text-dark-on-surface-secondary" />
                </summary>
                <div className="pt-gutter-sm flex flex-col gap-2 font-mono text-mono-sm tabular-nums">
                  <div className="flex justify-between">
                    <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Prior Mean (Shrinkage Baseline)
                    </span>
                    <span className="text-light-on-surface dark:text-dark-on-surface">
                      {calibrationPrior.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Raw Heuristic Score
                    </span>
                    <span className="text-light-on-surface dark:text-dark-on-surface">
                      {(selectedDecision.raw_confidence ?? 0).toFixed(4)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      Expected Value (R-Multiple)
                    </span>
                    <span className="text-light-profit dark:text-dark-profit">
                      {(
                        selectedDecision.expected_value_r ??
                        selectedDecision.expected_r ??
                        0
                      ).toFixed(3)}{' '}
                      R
                    </span>
                  </div>
                  <div className="pt-1.5 border-t border-light-border dark:border-dark-border flex justify-between font-medium">
                    <span className="font-body text-light-on-surface dark:text-dark-on-surface">
                      Adjusted Heuristic Score
                    </span>
                    <span className="text-light-primary dark:text-dark-primary">
                      {(
                        selectedDecision.calibrated_probability ??
                        selectedDecision.calibrated_prob ??
                        0
                      ).toFixed(4)}
                    </span>
                  </div>
                </div>
              </details>

              {selectedDecision.entry_outcome && (
                <section className="grid gap-1 pb-gutter-sm border-b border-light-border dark:border-dark-border">
                  <h3 className="font-title text-title-md">Option entry · {selectedDecision.entry_outcome.status}</h3>
                  {selectedDecision.entry_outcome.reason && <p>{selectedDecision.entry_outcome.reason}</p>}
                  {selectedDecision.entry_outcome.contract && (() => {
                    const c = selectedDecision.entry_outcome.contract;
                    return <div className="font-mono text-mono-sm grid gap-1">
                      <span>{c.symbol} · {c.quantity} units</span>
                      <span>Bid ₹{c.bid.toFixed(2)} × {c.bid_qty} · Ask ₹{c.ask.toFixed(2)} × {c.ask_qty}</span>
                      <span>Modeled entry ₹{c.modeled_fill.toFixed(2)}</span>
                      <span>Estimated loss at stop ₹{c.risk.toFixed(2)} · Net gain at target ₹{c.reward.toFixed(2)}</span>
                      {c.heuristic_expected_pnl != null && <span>Score-based expected P&amp;L ₹{c.heuristic_expected_pnl.toFixed(2)}</span>}
                    </div>;
                  })()}
                </section>
              )}
              {/* Feature Snapshot */}
              <details open className="group pb-gutter-sm border-b border-light-border dark:border-dark-border">
                <summary className="cursor-pointer list-none flex items-center justify-between font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  <span>Signal Feature Snapshot</span>
                  <ChevronDown className="w-4 h-4 text-light-on-surface-secondary dark:text-dark-on-surface-secondary" />
                </summary>
                <div className="pt-gutter-sm flex flex-col gap-2">
                  {parsedFeatures.length === 0 ? (
                    <span className="font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                      No structured feature vector attached to this decision.
                    </span>
                  ) : (
                    parsedFeatures.map(({ key, value }) => (
                      <div key={key} className="flex justify-between gap-gutter-sm font-mono text-mono-sm tabular-nums">
                        <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary truncate">
                          {key}
                        </span>
                        <span className="text-light-on-surface dark:text-dark-on-surface">
                          {typeof value === 'number' ? value.toFixed(4) : String(value)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </details>

              {/* Rationale / Veto Reason */}
              <div className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                  {selectedDecision.veto_reason ? 'Veto Reason' : 'Arbiter Rationale'}
                </span>
                <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface text-pretty">
                  {selectedDecision.veto_reason ||
                    selectedDecision.rationale ||
                    'No textual rationale recorded.'}
                </p>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
