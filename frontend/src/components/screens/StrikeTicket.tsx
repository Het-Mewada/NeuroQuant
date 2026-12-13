import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import type { OptionContract } from '../../types';
import { formatINR } from '../../utils/format';

export interface PricePoint {
  time: number;
  price: number;
}

interface Props {
  contract: OptionContract;
  underlying: string;
  points: PricePoint[];
  onClose: () => void;
}

const fieldClass = 'mt-1 block w-full rounded-md px-3 py-2 font-mono text-sm border border-light-border dark:border-dark-border bg-light-background dark:bg-dark-background';
const buttonClass = 'rounded border border-light-border dark:border-dark-border px-3 py-2';

export function StrikeTicket({ contract, underlying, points, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const submitting = useRef(false);
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [busy, setBusy] = useState(false);
  const [filled, setFilled] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const price = side === 'BUY' ? contract.ask : contract.bid;
  const lotSize = contract.lot_size ?? 0;
  const min = Math.min(...points.map((point) => point.price));
  const max = Math.max(...points.map((point) => point.price));
  const firstTime = points[0]?.time;
  const lastTime = points.at(-1)?.time;
  const line = points.length > 1 ? points.map(({ price, time }) => {
    const x = (time - firstTime!) / (lastTime! - firstTime!) * 600;
    const y = max === min ? 80 : 150 - (price - min) / (max - min) * 140;
    return x + ',' + y;
  }).join(' ') : '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || filled) return;
    const fields = new FormData(event.currentTarget);
    const quantity = Number(fields.get('lots')) * lotSize;
    const stop_loss = Number(fields.get('stop'));
    const take_profit = Number(fields.get('target'));
    const levelsValid = side === 'BUY'
      ? stop_loss < price && price < take_profit
      : take_profit < price && price < stop_loss;
    if (!levelsValid || !Number.isSafeInteger(quantity) || quantity <= 0) {
      setStatus('Enter valid lots and place the stop and target on opposite sides of the entry quote.');
      return;
    }

    const order = { underlying, instrument: contract.symbol, side, quantity, stop_loss, take_profit };
    const payload = JSON.stringify(order);
    attempt.current = attempt.current?.payload === payload ? attempt.current : { payload, id: crypto.randomUUID() };
    submitting.current = true;
    setBusy(true);
    setStatus('');
    try {
      const response = await fetch('/api/v1/orders/paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...order, request_id: attempt.current.id }),
      });
      const result = await response.json();
      if (!response.ok) {
        setStatus(typeof result.detail === 'string' ? result.detail : 'Order rejected.');
        return;
      }
      setFilled(true);
      setStatus('Paper order filled at ' + formatINR(result.fill_price));
    } catch {
      setStatus('Fill could not be confirmed. Retry the same order to check its status.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="strike-ticket-title"
      onCancel={(event) => { event.preventDefault(); if (!submitting.current) onClose(); }}
      className="strike-dialog m-auto border border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface px-4 py-3 sm:px-6">
        <h2 id="strike-ticket-title" className="font-title text-title-md">
          {underlying} {contract.strike.toLocaleString('en-IN')} {contract.option_type.endsWith('CE') ? 'Call' : 'Put'}
          <span className="mt-1 block font-body text-xs text-light-on-surface-secondary dark:text-dark-on-surface-secondary">Expiry {contract.expiry}</span>
        </h2>
        <button type="button" aria-label="Close trade ticket" onClick={onClose} disabled={busy} className="rounded-md p-2 hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary disabled:opacity-50"><X className="h-5 w-5" /></button>
      </header>
      <div className="strike-dialog-body">
        <section aria-label="Contract price chart" className="strike-dialog-panel flex min-w-0 flex-col rounded-lg border border-light-border dark:border-dark-border bg-light-background dark:bg-dark-background p-4">
          <dl className="strike-dialog-quotes border-b border-light-border pb-3 dark:border-dark-border">
            {([['Last traded', contract.ltp], ['Bid', contract.bid], ['Ask', contract.ask]] as const).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-light-on-surface-secondary dark:text-dark-on-surface-secondary">{label}</dt>
                <dd className="mt-1 font-mono text-xs font-semibold sm:text-sm tabular-nums">{value > 0 ? formatINR(value) : '—'}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-light-on-surface-secondary dark:text-dark-on-surface-secondary">Quotes observed while the options chain is open</p>
          {line ? (
            <>
              <svg viewBox="0 0 600 160" role="img" aria-label="Observed contract price over time" preserveAspectRatio="none" className="my-3 min-h-[128px] w-full flex-1 text-light-primary dark:text-dark-primary">
                <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </svg>
              <div className="flex flex-wrap justify-between gap-2 text-xs">
                <span>{new Date(firstTime!).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}–{new Date(lastTime!).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span>
                <span>{formatINR(min)}–{formatINR(max)}</span>
              </div>
            </>
          ) : <p className="grid min-h-[128px] flex-1 place-items-center text-center text-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">Waiting for more quotes to draw the chart.</p>}
        </section>
        <form onSubmit={submit} className="strike-dialog-panel space-y-4 rounded-lg border border-light-border p-4 dark:border-dark-border">
          <h3 className="font-semibold">Paper market order</h3>
          <fieldset disabled={busy || filled} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" aria-pressed={side === 'BUY'} onClick={() => setSide('BUY')} className={buttonClass + (side === 'BUY' ? ' ring-2 ring-emerald-500' : '')}>Buy at ask</button>
              <button type="button" aria-pressed={side === 'SELL'} onClick={() => setSide('SELL')} className={buttonClass + (side === 'SELL' ? ' ring-2 ring-red-500' : '')}>Sell at bid</button>
            </div>
            <p className="text-sm">{side === 'BUY' ? 'Open long' : 'Open short'} · {lotSize || 'Unknown'} units per lot</p>
            <div className="strike-dialog-fields text-sm">
              <label className="strike-dialog-lots">Lots<input className={fieldClass} type="number" name="lots" min="1" step="1" defaultValue="1" required /></label>
              <label>Stop loss<input className={fieldClass} type="number" name="stop" min="0.01" step="any" required /></label>
              <label>Take profit<input className={fieldClass} type="number" name="target" min="0.01" step="any" required /></label>
            </div>
            <button type="submit" disabled={!lotSize || !(price > 0)} className={buttonClass + ' w-full font-semibold bg-light-primary-subtle dark:bg-dark-primary-subtle disabled:opacity-50'}>Submit paper {side.toLowerCase()}</button>
          </fieldset>
          <p role="status" className="text-sm">{busy ? 'Submitting order…' : status}</p>
        </form>
      </div>
    </dialog>
  );
}
