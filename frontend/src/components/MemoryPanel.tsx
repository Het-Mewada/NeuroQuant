import { Activity, Brain, ShieldCheck } from 'lucide-react';

export function MemoryPanel() {
  return (
    <div className="nq-two-col">
      {/* Post-Mortem Epistemic Validation */}
      <div className="nq-card" style={{ padding: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                backgroundColor: 'var(--accent-indigo-soft)',
                border: '1px solid rgba(129, 140, 248, 0.24)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Brain size={16} color="var(--accent-indigo)" />
            </div>
            <h2
              className="font-display"
              style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
            >
              Post-Mortem Epistemic Validation
            </h2>
          </div>
          <span
            style={{
              fontSize: '10.5px',
              fontWeight: 600,
              color: 'var(--text-tertiary)',
              textTransform: 'uppercase',
              letterSpacing: '0.07em',
            }}
          >
            Attribution
          </span>
        </div>

        <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Separates <strong style={{ color: 'var(--text-primary)' }}>genuine structural skill</strong> from{' '}
          <strong style={{ color: 'var(--text-primary)' }}>lucky wins</strong> near stop-loss boundaries. Setups with
          excessive maximum adverse excursion are automatically down-weighted in memory.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '18px' }}>
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'rgba(52, 211, 153, 0.05)',
              border: '1px solid var(--profit-border)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--profit)' }}>
                Clean Skill Win · Reinforced
              </span>
              <span className="font-mono" style={{ fontSize: '11px', color: 'var(--profit)' }}>
                MFE : MAE &gt; 2.5
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Tight invalidation adherence with clean directional follow-through. Prior Bayesian confidence is reinforced.
            </p>
          </div>

          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'rgba(251, 191, 36, 0.05)',
              border: '1px solid var(--warning-border)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--warning)' }}>
                Lucky Win Anomaly · Penalized
              </span>
              <span className="font-mono" style={{ fontSize: '11px', color: 'var(--warning)' }}>
                Drawdown &gt; 75% SL
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Trade endured severe adverse excursion before reversing to target. Sizing engine flags sub-optimal timing.
            </p>
          </div>
        </div>
      </div>

      {/* Counterfactual Shadow Engine */}
      <div className="nq-card" style={{ padding: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                backgroundColor: 'var(--profit-soft)',
                border: '1px solid var(--profit-border)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Activity size={16} color="var(--profit)" />
            </div>
            <h2
              className="font-display"
              style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}
            >
              Counterfactual Shadow Engine
            </h2>
          </div>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--profit)',
            }}
          >
            <ShieldCheck size={13} /> Gate Active
          </span>
        </div>

        <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Every opportunity vetoed by the Risk Gate or confidence threshold is shadow-tracked for 60 minutes to audit
          whether filtering rules create net positive alpha.
        </p>

        <div
          style={{
            marginTop: '18px',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '12px',
          }}
        >
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'rgba(255, 255, 255, 0.02)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Capital Saved
            </span>
            <div className="font-display tabular-nums" style={{ fontSize: '22px', fontWeight: 700, color: 'var(--profit)', marginTop: '4px' }}>
              ₹14,200
            </div>
            <span style={{ fontSize: '11.5px', color: 'var(--text-tertiary)' }}>Vetoed drawdowns avoided</span>
          </div>

          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'rgba(255, 255, 255, 0.02)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Missed Alpha
            </span>
            <div className="font-display tabular-nums" style={{ fontSize: '22px', fontWeight: 700, color: 'var(--warning)', marginTop: '4px' }}>
              ₹6,800
            </div>
            <span style={{ fontSize: '11.5px', color: 'var(--text-tertiary)' }}>Filtered winners skipped</span>
          </div>
        </div>

        <div
          style={{
            marginTop: '16px',
            padding: '12px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Net Risk Gate Filter Edge (Benchmark)</span>
          <span className="font-mono tabular-nums" style={{ fontSize: '13px', fontWeight: 600, color: 'var(--profit)' }}>
            +₹7,400
          </span>
        </div>
      </div>
    </div>
  );
}
