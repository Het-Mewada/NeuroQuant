import type { Decision } from '../types';

export function formatINR(value: number, fractionDigits = 2): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  return `${value < 0 ? '-' : ''}₹${formatted}`;
}

export function formatSignedINR(value: number, fractionDigits = 2): string {
  const prefix = value > 0 ? '+' : value < 0 ? '-' : '';
  const formatted = Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  return `${prefix}₹${formatted}`;
}

export function formatIndex(value: number): string {
  return value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatMarketState(state?: string): string {
  if (!state) return 'Connecting';
  return state
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatTimeShort(iso?: string | null): string {
  if (!iso) return 'Live';
  const parsed = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function getDecisionProbability(dec: Decision): number {
  const raw = dec.calibrated_probability ?? dec.calibrated_prob ?? 0;
  return Number.isFinite(raw) ? raw : 0;
}

export function getDecisionExpectedR(dec: Decision): number {
  const raw = dec.expected_value_r ?? dec.expected_r ?? 0;
  return Number.isFinite(raw) ? raw : 0;
}
