import { amountsHidden, MASK } from './amounts';

// A number as the API may send it.
export type Num = number | string | null | undefined;

// Currency signs.
const SYMBOL: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };

// n: to a number, empty is 0.
export const n = (v: Num) => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** ₦1,234,567.00 with a true minus sign. */
export function money(v: Num, currency = 'NGN', opts: { dp?: number; sign?: boolean } = {}) {
  // The value.
  const x = n(v);
  const dp = opts.dp ?? 2;
  const body = Math.abs(x).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  // The sign.
  const sym = SYMBOL[currency] ?? `${currency} `;
  // Hidden on this device.
  if (amountsHidden()) return `${sym}${MASK}`;
  // Negative.
  if (x < 0) return `−${sym}${body}`;
  // Show the plus when asked.
  if (opts.sign && x > 0) return `+${sym}${body}`;
  return `${sym}${body}`;
}

/** Compact naira: ₦184.6M, ₦12.4K. */
export function compact(v: Num, currency = 'NGN') {
  // The value.
  const x = n(v);
  const a = Math.abs(x);
  const sym = SYMBOL[currency] ?? `${currency} `;
  // Hidden.
  if (amountsHidden()) return `${sym}${MASK}`;
  // Billions, millions, thousands.
  const s =
    a >= 1e9
      ? `${(a / 1e9).toFixed(1)}B`
      : a >= 1e6
        ? `${(a / 1e6).toFixed(1)}M`
        : a >= 1e3
          ? `${(a / 1e3).toFixed(1)}K`
          : a.toFixed(0);
  return `${x < 0 ? '−' : ''}${sym}${s}`;
}

// date: like 05 Jan 2026.
export function date(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
// Month names.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// dateTime: date and time, local.
export function dateTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// isoDate: as 2026-01-05.
export function isoDate(d: Date = new Date()) {
  return d.toISOString().slice(0, 10);
}

// addDays: that many days later.
export function addDays(d: Date, days: number) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

// pct: as a percentage.
export function pct(v: number | null | undefined, dp = 1) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${v.toFixed(dp)}%`;
}

// change: with a plus or minus sign.
export function change(v: number | null | undefined) {
  if (v === null || v === undefined) return '—';
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%`;
}

// initials: first letters of a name.
export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
}

// titleCase: tidy a STATUS_CODE.
export function titleCase(s: string) {
  return s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}
