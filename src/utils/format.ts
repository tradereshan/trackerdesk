import { SessionDef } from '../types';
import { playAlertBeep as playSoundAlertBeep } from './sound';

export const INDIA_TZ = 'Asia/Kolkata';
export type ChartTimezone = 'Asia/Kolkata' | 'UTC' | 'America/New_York' | 'local';
export const CHART_TIMEZONES: {
  id: ChartTimezone;
  label: string;
  shortLabel: string;
  offsetHint: string;
}[] = [
  { id: 'Asia/Kolkata', label: 'India (IST)', shortLabel: 'IST', offsetHint: '+5:30' },
  { id: 'UTC', label: 'UTC (:00)', shortLabel: 'UTC', offsetHint: ':00' },
  { id: 'America/New_York', label: 'New York', shortLabel: 'NY', offsetHint: 'ET' },
  { id: 'local', label: 'Browser Local', shortLabel: 'Local', offsetHint: 'Auto' },
];

export function chartTzShortLabel(zone?: ChartTimezone | string): string {
  if (zone === 'UTC') return 'UTC';
  if (zone === 'America/New_York') return 'NY';
  if (zone === 'local') return 'Local';
  return 'IST';
}

export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const pad2 = (x: number | string) => String(x).padStart(2, '0');
export const sgn = (v: number) => (v > 0 ? '+' : '') + v;
export const grade = (s: number) => (s >= 75 ? 'Strong' : s >= 55 ? 'Moderate' : s >= 35 ? 'Weak' : 'Minor');

export const fp = (p: number | null | undefined): string => {
  if (p == null || !Number.isFinite(p)) return '—';
  return fmtStockVal(p);
};

export function fmtStockVal(v: unknown): string {
  if (v == null) return '—';
  const n = Number(String(v).replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return String(v);
  if (n === 0) return '0.01';
  const abs = Math.abs(n);
  if (abs < 0.01) return '0.01';

  // 5 significant digits
  const prec = Number(n.toPrecision(5));
  const absPrec = Math.abs(prec);

  let decimals = 2;
  if (absPrec >= 10000) decimals = 0;
  else if (absPrec >= 1000) decimals = 1;
  else decimals = 2;

  return prec.toLocaleString('en-IN', {
    minimumFractionDigits: Math.min(2, decimals),
    maximumFractionDigits: decimals,
  });
}

export const fv = (v: number | null | undefined): string => {
  if (v == null || !Number.isFinite(v)) return '—';
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(v);
};

const TIME_FORMATTERS: Record<string, Intl.DateTimeFormat> = {};

export function istStamp(t: number | null | undefined, zone: string = INDIA_TZ): string {
  if (t == null || !Number.isFinite(+t)) return '—';
  const d = timeParts(+t, zone);
  return `${pad2(d.day)}/${pad2(d.month)} ${pad2(d.hour)}:${pad2(d.minute)}`;
}

export function timeParts(t: number, zone = INDIA_TZ) {
  if (!TIME_FORMATTERS[zone]) {
    const opt: Intl.DateTimeFormatOptions = {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    };
    if (zone !== 'local') opt.timeZone = zone;
    TIME_FORMATTERS[zone] = new Intl.DateTimeFormat('en-GB', opt);
  }
  const o: Record<string, number> = {};
  TIME_FORMATTERS[zone].formatToParts(new Date(t)).forEach((x) => {
    if (x.type !== 'literal') o[x.type] = +x.value;
  });
  return o as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

export function indiaDayKey(t: number): string {
  const d = timeParts(t);
  return `${d.year}-${pad2(d.month)}-${pad2(d.day)}`;
}

export function fmtT(t: number, zone: string = INDIA_TZ): string {
  const d = timeParts(t, zone);
  return `${pad2(d.day)}/${pad2(d.month)} ${pad2(d.hour)}:${pad2(d.minute)}`;
}

export function localISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function bhavcopyDatePath(value: string): string {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

export function nextTuesdayDate(): string {
  const d = new Date();
  const delta = (2 - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + delta);
  return localISODate(d);
}

export function niceStep(r: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(Math.max(1e-12, r))));
  const f = r / e;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e;
}

export function niftyNumber(value: unknown, digits = 2): string {
  const n = Number(value);
  return value == null || value === '' || !Number.isFinite(n)
    ? '—'
    : n.toLocaleString('en-IN', { maximumFractionDigits: digits });
}

export function niftyPercent(value: unknown): string {
  const n = Number(value);
  return value == null || value === '' || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function fmtCoinPrice(v: unknown): string {
  if (v == null || !Number.isFinite(+v)) return '—';
  const n = +v;
  return (
    '$' +
    n.toLocaleString('en-US', {
      minimumFractionDigits: n >= 100 ? 2 : n >= 1 ? 2 : 4,
      maximumFractionDigits: n >= 100 ? 2 : n >= 1 ? 4 : 8,
    })
  );
}

export function tickFmt(v: unknown): string {
  if (v == null || !Number.isFinite(+v)) return '—';
  const n = +v;
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: n >= 100 ? 2 : n >= 1 ? 5 : 8,
  });
}

export function usdCompact(v: number): string {
  return v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'k' : '$' + v.toFixed(0);
}

export function qtyFmt(q: number): string {
  return q >= 100 ? q.toFixed(2) : q >= 1 ? q.toFixed(4) : q.toFixed(6);
}

export type DisplayCurrency = 'USD' | 'INR';

export function currencySymbol(cur: DisplayCurrency = 'USD'): string {
  return cur === 'INR' ? '₹' : '$';
}

export interface FmtMoneyOptions {
  digits?: number;
  adaptive?: boolean;
  signed?: boolean;
  fallback?: string;
}

/**
 * Formats a monetary value with USD ($) or INR (₹) prefix, sign placement (`-$12.34`),
 * and optional adaptive sub-dollar decimal precision.
 */
export function fmtMoney(
  val: number | null | undefined,
  cur: DisplayCurrency = 'USD',
  options?: FmtMoneyOptions
): string {
  const prefix = currencySymbol(cur);
  const digits = options?.digits ?? 2;
  if (val == null || !Number.isFinite(val)) {
    return options?.fallback ?? `${prefix}${(0).toFixed(digits)}`;
  }
  const abs = Math.abs(val);
  const dec = options?.adaptive ? (abs >= 1 ? 2 : 4) : digits;
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  const sign = val < 0 ? '-' : options?.signed && val > 0 ? '+' : '';
  return `${sign}${prefix}${formatted}`;
}

export function fmtSignedPct(
  val: number | null | undefined,
  digits = 2,
  options?: { plusZero?: boolean; fallback?: string }
): string {
  if (val == null || !Number.isFinite(val)) {
    return options?.fallback ?? `${(0).toFixed(digits)}%`;
  }
  const plusZero = options?.plusZero ?? true;
  const prefix = val > 0 || (plusZero && val >= 0) ? '+' : '';
  return `${prefix}${val.toFixed(digits)}%`;
}

/**
 * Formats an adaptive market price across crypto, stocks, and FX.
 * Without currency: mirrors ticker formatting (returns '—' for <= 0 or non-finite).
 * With currency: prefixes '$' or '₹'.
 */
export function fmtAdaptivePrice(
  val: number | null | undefined,
  cur?: DisplayCurrency
): string {
  if (cur) {
    const prefix = currencySymbol(cur);
    if (val == null || !Number.isFinite(val)) return '—';
    const abs = Math.abs(val);
    const dec = abs >= 1000 ? 2 : abs >= 10 ? 2 : 4;
    const sign = val < 0 ? '-' : '';
    return `${sign}${prefix}${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: dec,
    })}`;
  }
  if (val == null || !Number.isFinite(val) || val <= 0) return '—';
  const abs = Math.abs(val);
  if (abs >= 1000) {
    return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 1) {
    return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  }
  return val.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
}

export function parseCSV(t: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.replace(/\r$/, ''));
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell.replace(/\r$/, ''));
    if (row.some((x) => x !== '')) rows.push(row);
  }
  const hd = rows.shift() || [];
  return rows.map((v) => {
    const o: Record<string, string> = {};
    hd.forEach((k, i) => {
      o[k] = v[i] ?? '';
    });
    return o;
  });
}

export function parseLiteralList(src: string): unknown {
  let i = 0;
  const ws = () => {
    while (/\s/.test(src[i] || '') && i < src.length) i++;
  };
  function str(): string {
    const q = src[i++];
    let out = '';
    while (i < src.length) {
      const c = src[i++];
      if (c === q) return out;
      if (c === '\\' && i < src.length) {
        const n = src[i++];
        out += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t' : n;
      } else out += c;
    }
    throw new Error('Unclosed text in circular response.');
  }
  function val(): unknown {
    ws();
    const c = src[i];
    if (c === '[') {
      i++;
      const a: unknown[] = [];
      ws();
      while (src[i] !== ']') {
        a.push(val());
        ws();
        if (src[i] === ',') {
          i++;
          ws();
        } else if (src[i] !== ']') throw new Error('Invalid circular list.');
      }
      i++;
      return a;
    }
    if (c === '{') {
      i++;
      const o: Record<string, unknown> = {};
      ws();
      while (src[i] !== '}') {
        ws();
        if (src[i] !== "'" && src[i] !== '"') throw new Error('Invalid circular record.');
        const k = str();
        ws();
        if (src[i++] !== ':') throw new Error('Invalid circular record.');
        o[k] = val();
        ws();
        if (src[i] === ',') {
          i++;
          ws();
        } else if (src[i] !== '}') throw new Error('Invalid circular record.');
      }
      i++;
      return o;
    }
    if (c === "'" || c === '"') return str();
    const start = i;
    while (i < src.length && !/[\s,\]}]/.test(src[i])) i++;
    const token = src.slice(start, i);
    if (token === 'None' || token === 'null') return null;
    if (token === 'True') return true;
    if (token === 'False') return false;
    if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
    throw new Error('Unsupported value in circular response.');
  }
  const result = val();
  ws();
  if (i !== src.length) throw new Error('Unexpected text in circular response.');
  return result;
}

export function downloadLocal(name: string, data: string, type: string) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function playAlertBeep(ctxRef: { current: AudioContext | null }) {
  playSoundAlertBeep({ force: true, peakGain: 0.2, durationSec: 0.4, ctxRef });
}

export function readStorageJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

export function readStorageString(key: string, fallback: string): string {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorageString(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

export function getSavedSessions(defaultSessions: SessionDef[]): SessionDef[] {
  const x = readStorageJson<unknown>('cd-session-defs-v2', null);
  if (Array.isArray(x) && x.length === 3) return x as SessionDef[];
  return defaultSessions.map((s) => ({ ...s }));
}
