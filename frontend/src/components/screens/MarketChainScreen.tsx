import { useEffect, useMemo, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { StrikeTicket, type PricePoint } from './StrikeTicket';
import type { OptionContract } from '../../types';
import { formatINR } from '../../utils/format';

interface MarketChainScreenProps {
  initialSpotNifty: number;
  initialSpotBnf: number;
  initialVix: number;
}

const BACKEND_HTTP = window.location.origin;

interface StrikeRow {
  strike: number;
  ce?: OptionContract;
  pe?: OptionContract;
}

export function MarketChainScreen({
  initialSpotNifty,
  initialVix,
}: MarketChainScreenProps) {
  const [underlying, setUnderlying] = useState<'NIFTY' | 'BANKNIFTY'>('NIFTY');
  const [chain, setChain] = useState<OptionContract[]>([]);
  const history = useRef(new Map<string, PricePoint[]>());
  const [selected, setSelected] = useState<OptionContract | null>(null);
  const [spot, setSpot] = useState<number>(initialSpotNifty);
  const [vix, setVix] = useState<number>(initialVix);
  const [expiryLabel, setExpiryLabel] = useState<string>('—');
  const [provenance, setProvenance] = useState<string>('Awaiting quotes');
  const [density, setDensity] = useState<'compact' | 'comfortable'>('compact');
  const [showGreekGuide, setShowGreekGuide] = useState<boolean>(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    const load = async () => {
      try {
        const res = await fetch(BACKEND_HTTP + '/api/v1/options/chain?underlying=' + underlying,
          { signal: controller.signal });
        if (!res.ok) throw new Error('Quote unavailable');
        const data = await res.json();
        if (controller.signal.aborted) return;
        const contracts: OptionContract[] = data.chain ?? [];
        for (const contract of contracts) {
          const time = Date.parse(contract.quoted_at ?? '');
          if (!Number.isFinite(time) || !Number.isFinite(contract.ltp) || contract.ltp <= 0) continue;
          const points = history.current.get(contract.symbol) ?? [];
          if (!points.length || time > points[points.length - 1].time) {
            history.current.set(contract.symbol, [...points.slice(-479), { time, price: contract.ltp }]);
          }
        }
        setChain(contracts);
        setSpot(data.spot ?? 0);
        setVix(data.vix ?? 0);
        setExpiryLabel(data.expiry ?? '—');
        setProvenance(data.provenance ?? 'Quote unavailable');
      } catch {
        if (controller.signal.aborted) return;
        setChain([]);
        setProvenance('Quote unavailable');
      }
      if (!controller.signal.aborted) timer = window.setTimeout(load, 4000);
    };
    setChain([]);
    setExpiryLabel('—');
    setProvenance('Awaiting quotes');
    setSpot(0);
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [underlying]);

  const rows: StrikeRow[] = useMemo(() => {
    const map = new Map<number, StrikeRow>();
    for (const c of chain) {
      const entry = map.get(c.strike) || { strike: c.strike };
      if (c.option_type.toUpperCase().includes('CE')) {
        entry.ce = c;
      } else {
        entry.pe = c;
      }
      map.set(c.strike, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.strike - b.strike);
  }, [chain]);

  const atmStrike = spot > 0 && rows.length ? rows.reduce((best, row) =>
    Math.abs(row.strike - spot) < Math.abs(best.strike - spot) ? row : best).strike : 0;
  const matrix = useMemo(() => {
    const atmRow = rows.find((r) => r.strike === atmStrike);
    const straddlePrice = atmRow?.ce?.ltp && atmRow.pe?.ltp ? atmRow.ce.ltp + atmRow.pe.ltp : 0;
    const straddlePct = spot > 0 ? (straddlePrice / spot) * 100 : 0;

    let totalCallOI = 0;
    let totalPutOI = 0;
    for (const r of rows) {
      totalCallOI += r.ce?.open_interest ?? 0;
      totalPutOI += r.pe?.open_interest ?? 0;
    }
    const pcr = totalCallOI > 0 ? totalPutOI / totalCallOI : null;

    // Max pain (displayed strikes) strike minimizing total option buyer intrinsic payout across chain
    let maxPainStrike = atmStrike;
    let minPainValue = Number.POSITIVE_INFINITY;
    for (const candidate of rows) {
      let pain = 0;
      for (const r of rows) {
        if (r.ce && candidate.strike > r.strike) {
          pain += (candidate.strike - r.strike) * r.ce.open_interest;
        }
        if (r.pe && candidate.strike < r.strike) {
          pain += (r.strike - candidate.strike) * r.pe.open_interest;
        }
      }
      if (pain < minPainValue) {
        minPainValue = pain;
        maxPainStrike = candidate.strike;
      }
    }

    return { straddlePrice, straddlePct, pcr, maxPainStrike: totalCallOI + totalPutOI ? maxPainStrike : null };
  }, [rows, atmStrike, spot]);

  const cellPad = density === 'compact' ? 'px-2.5 py-2' : 'px-3 py-3';

  return (
    <div className="flex flex-col gap-gutter-md">
      {selected && (
        <StrikeTicket
          key={selected.symbol}
          contract={chain.find((contract) => contract.symbol === selected.symbol) ?? selected}
          underlying={selected.underlying ?? underlying}
          points={history.current.get(selected.symbol) ?? []}
          onClose={() => setSelected(null)}
        />
      )}
      {/* Index, Expiry & Data Provenance Header */}
      <section
        aria-label="Options Chain Controls"
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg p-gutter-md flex flex-col xl:flex-row xl:items-center justify-between gap-gutter-md"
      >
        <div className="flex flex-wrap items-center gap-gutter-md">
          <div
            role="tablist"
            aria-label="Index underlying"
            className="inline-flex items-center p-0.5 rounded bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border"
          >
            {(['NIFTY', 'BANKNIFTY'] as const).map((u) => {
              const active = underlying === u;
              return (
                <button
                  key={u}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setUnderlying(u)}
                  className={`px-3 py-1 rounded-sm font-label text-label-lg ${
                    active
                      ? 'bg-light-surface dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                      : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                  }`}
                >
                  {u === 'NIFTY' ? 'NIFTY 50' : 'BANK NIFTY'}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-gutter-md font-mono text-mono-sm tabular-nums">
            <span>
              Spot{' '}
              <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">
                {spot > 0 ? spot.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
              </strong>
            </span>
            <span>
              ATM{' '}
              <strong className="text-light-primary dark:text-dark-primary font-medium">
                {atmStrike ? atmStrike.toLocaleString('en-IN') : '—'}
              </strong>
            </span>
            <span>
              India VIX{' '}
              <strong className="text-light-on-surface dark:text-dark-on-surface font-medium">
                {vix > 0 ? vix.toFixed(2) : '—'}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <span className="font-mono text-mono-sm px-2 py-0.5 rounded-sm bg-light-profit-subtle dark:bg-dark-profit-subtle text-light-on-profit-subtle dark:text-dark-on-profit-subtle">
            Expiry: {expiryLabel}
          </span>
          <span className="font-mono text-mono-sm px-2 py-0.5 rounded-sm bg-light-primary-subtle dark:bg-dark-primary-subtle text-light-on-primary-subtle dark:text-dark-on-primary-subtle">
            {provenance}
          </span>
        </div>
      </section>

      {/* Straddle Matrix & Table View Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-sm">
        <div className="flex flex-wrap items-center gap-gutter-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg px-gutter-md py-2 font-mono text-mono-sm tabular-nums">
          <div className="flex items-center gap-gutter-xs">
            <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              {atmStrike ? atmStrike.toLocaleString('en-IN') : '—'} ATM Straddle:
            </span>
            <span className="text-light-on-surface dark:text-dark-on-surface font-medium">
              {matrix.straddlePrice ? formatINR(matrix.straddlePrice) : '—'}
            </span>
            <span className="text-light-primary dark:text-dark-primary">
              {matrix.straddlePrice > 0 && '(±' + matrix.straddlePct.toFixed(2) + '%)'}
            </span>
          </div>
          <span className="h-3.5 w-px bg-light-border dark:bg-dark-border hidden sm:inline-block" />
          <div className="flex items-center gap-gutter-xs">
            <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              PCR (displayed OI)
            </span>
            <span className="text-light-profit dark:text-dark-profit">
              {matrix.pcr?.toFixed(2) ?? '—'}
            </span>
          </div>
          <span className="h-3.5 w-px bg-light-border dark:bg-dark-border hidden sm:inline-block" />
          <div className="flex items-center gap-gutter-xs">
            <span className="font-body text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              Max pain (displayed strikes)
            </span>
            <span className="text-light-on-surface dark:text-dark-on-surface">
              {matrix.maxPainStrike?.toLocaleString('en-IN') ?? '—'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="inline-flex items-center p-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
            {(['compact', 'comfortable'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDensity(d)}
                className={`px-2.5 py-1 rounded-sm font-label text-label-sm capitalize ${
                  density === d
                    ? 'bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface'
                    : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowGreekGuide((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border font-label text-label-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary hover:text-light-on-surface dark:hover:text-dark-on-surface"
          >
            <Info className="w-3.5 h-3.5" />
            <span>Greek Guide</span>
          </button>
        </div>
      </div>

      {/* Contextual Greek Explanation Bar */}
      {showGreekGuide && (
        <div role="region" aria-label="Greek Guide" tabIndex={0} className="flex min-w-0 flex-nowrap items-center gap-gutter-lg overflow-x-auto whitespace-nowrap bg-light-surface-secondary dark:bg-dark-surface-secondary border border-light-border dark:border-dark-border rounded-lg p-gutter-md font-body text-body-sm">
          <div>
            <strong className="font-mono text-light-on-surface dark:text-dark-on-surface">
              Delta (Δ):
            </strong>{' '}
            Price change per 1 pt spot move.
          </div>
          <div>
            <strong className="font-mono text-light-on-surface dark:text-dark-on-surface">
              Theta (Θ):
            </strong>{' '}
            Daily time decay.
          </div>
          <div>
            <strong className="font-mono text-light-on-surface dark:text-dark-on-surface">
              Gamma (Γ):
            </strong>{' '}
            Delta change per 1 pt spot move.
          </div>
          <div>
            <strong className="font-mono text-light-on-surface dark:text-dark-on-surface">
              Vega (ν):
            </strong>{' '}
            Sensitivity to a 1% change in Implied Volatility.
          </div>
        </div>
      )}

      {/* Full-Width Options Chain Table */}
      <section
        aria-label={`${underlying} Options Chain`}
        className="bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border rounded-lg overflow-clip"
      >
        <div className="options-chain-scroll">
          <table className="w-full text-right border-collapse font-mono text-mono-sm tabular-nums">
            <thead className="options-chain-header">
              <tr className="border-b border-light-border dark:border-dark-border bg-light-surface-secondary dark:bg-dark-surface-secondary">
                <th
                  colSpan={6}
                  className="px-3 py-2 text-center font-label text-label-sm uppercase text-light-profit dark:text-dark-profit border-r border-light-border dark:border-dark-border"
                >
                  CALLS (CE)
                </th>
                <th className="sticky left-0 z-10 px-4 py-2 text-center font-label text-label-sm uppercase bg-light-surface-secondary dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface border-r border-light-border dark:border-dark-border">
                  STRIKE
                </th>
                <th
                  colSpan={6}
                  className="px-3 py-2 text-center font-label text-label-sm uppercase text-light-loss dark:text-dark-loss"
                >
                  PUTS (PE)
                </th>
              </tr>
              <tr className="border-b border-light-border dark:border-dark-border bg-light-surface-secondary dark:bg-dark-surface-secondary font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                <th scope="col" className={cellPad}>OI</th>
                <th scope="col" className={cellPad}>Bid / Ask</th>
                <th scope="col" className={cellPad}>IV %</th>
                <th scope="col" className={cellPad}>Δ Delta</th>
                <th scope="col" className={cellPad}>Θ Theta</th>
                <th scope="col" className={`${cellPad} border-r border-light-border dark:border-dark-border`}>
                  LTP
                </th>
                <th
                  scope="col"
                  className={`sticky left-0 z-10 px-4 py-2 text-center bg-light-surface-secondary dark:bg-dark-surface-elevated border-r border-light-border dark:border-dark-border`}
                >
                  Strike
                </th>
                <th scope="col" className={cellPad}>LTP</th>
                <th scope="col" className={cellPad}>Θ Theta</th>
                <th scope="col" className={cellPad}>Δ Delta</th>
                <th scope="col" className={cellPad}>IV %</th>
                <th scope="col" className={cellPad}>Bid / Ask</th>
                <th scope="col" className={cellPad}>OI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-border dark:divide-dark-border">
              {rows.map((row) => {
                const isAtm = row.strike === atmStrike;
                const ceItm = row.strike < spot;
                const peItm = row.strike > spot;
                const ceBg = !isAtm && ceItm ? 'bg-light-primary-subtle/20 dark:bg-dark-primary-subtle/20' : '';
                const peBg = !isAtm && peItm ? 'bg-light-primary-subtle/20 dark:bg-dark-primary-subtle/20' : '';

                return (
                  <tr
                    key={row.strike}
                    className={
                      isAtm
                        ? 'bg-light-primary-subtle/40 dark:bg-dark-primary-subtle/40'
                        : 'hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary'
                    }
                  >
                    <td className={`${cellPad} ${ceBg} text-light-on-surface-secondary dark:text-dark-on-surface-secondary`}>
                      {row.ce ? row.ce.open_interest.toLocaleString('en-IN') : '—'}
                    </td>
                    <td className={`${cellPad} ${ceBg} text-light-on-surface-secondary dark:text-dark-on-surface-secondary`}>
                      {row.ce ? `${row.ce.bid.toFixed(1)} / ${row.ce.ask.toFixed(1)}` : '—'}
                    </td>
                    <td className={`${cellPad} ${ceBg}`}>{row.ce?.iv ? row.ce.iv.toFixed(1) : '—'}</td>
                    <td className={`${cellPad} ${ceBg}`}>{row.ce?.iv ? row.ce.delta.toFixed(2) : '—'}</td>
                    <td className={`${cellPad} ${ceBg} text-light-loss dark:text-dark-loss`}>
                      {row.ce?.iv ? row.ce.theta.toFixed(2) : '—'}
                    </td>
                    <td
                      className={`${cellPad} ${ceBg} text-light-on-surface dark:text-dark-on-surface font-medium border-r border-light-border dark:border-dark-border`}
                    >
                      {row.ce ? <button type="button" className="underline underline-offset-4" aria-label={`Open call chart and ticket for ${row.strike}`} onClick={() => setSelected(row.ce ?? null)}>{formatINR(row.ce.ltp)}</button> : '—'}
                    </td>

                    <td
                      className={`sticky left-0 z-10 px-4 py-2 text-center font-semibold border-r border-light-border dark:border-dark-border ${
                        isAtm
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                          : 'bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface'
                      }`}
                    >
                      {row.strike.toLocaleString('en-IN')}
                      {isAtm ? ' ATM' : ''}
                    </td>

                    <td className={`${cellPad} ${peBg} text-light-on-surface dark:text-dark-on-surface font-medium`}>
                      {row.pe ? <button type="button" className="underline underline-offset-4" aria-label={`Open put chart and ticket for ${row.strike}`} onClick={() => setSelected(row.pe ?? null)}>{formatINR(row.pe.ltp)}</button> : '—'}
                    </td>
                    <td className={`${cellPad} ${peBg} text-light-loss dark:text-dark-loss`}>
                      {row.pe?.iv ? row.pe.theta.toFixed(2) : '—'}
                    </td>
                    <td className={`${cellPad} ${peBg}`}>{row.pe?.iv ? row.pe.delta.toFixed(2) : '—'}</td>
                    <td className={`${cellPad} ${peBg}`}>{row.pe?.iv ? row.pe.iv.toFixed(1) : '—'}</td>
                    <td className={`${cellPad} ${peBg} text-light-on-surface-secondary dark:text-dark-on-surface-secondary`}>
                      {row.pe ? `${row.pe.bid.toFixed(1)} / ${row.pe.ask.toFixed(1)}` : '—'}
                    </td>
                    <td className={`${cellPad} ${peBg} text-light-on-surface-secondary dark:text-dark-on-surface-secondary`}>
                      {row.pe ? row.pe.open_interest.toLocaleString('en-IN') : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
