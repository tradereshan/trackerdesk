import { Candle } from '../types';
import { fp, fv, indiaDayKey } from './format';

export type PaneCategory = 'all' | 'momentum' | 'trend' | 'volume' | 'volatility' | 'stats';

export const PANES = [
  { id: 'none', l: 'None', cat: 'all' as const },
  { id: 'rsi', l: 'RSI (14)', cat: 'momentum' as const },
  { id: 'stochRsi', l: 'Stoch RSI', cat: 'momentum' as const },
  { id: 'macd', l: 'MACD (12,26,9)', cat: 'momentum' as const },
  { id: 'stoch', l: 'Stochastic (14,3)', cat: 'momentum' as const },
  { id: 'cci', l: 'CCI (20)', cat: 'momentum' as const },
  { id: 'wr', l: 'Williams %R', cat: 'momentum' as const },
  { id: 'ao', l: 'Awesome Osc', cat: 'momentum' as const },
  { id: 'tsi', l: 'TSI (25,13)', cat: 'momentum' as const },
  { id: 'uo', l: 'Ultimate Osc', cat: 'momentum' as const },
  { id: 'cmo', l: 'Chande Mom', cat: 'momentum' as const },
  { id: 'rvi', l: 'Rel Vigor (10)', cat: 'momentum' as const },
  { id: 'roc', l: 'ROC (12)', cat: 'momentum' as const },
  { id: 'bop', l: 'Balance Power', cat: 'momentum' as const },
  { id: 'adx', l: 'ADX / DI', cat: 'trend' as const },
  { id: 'aroon', l: 'Aroon (14)', cat: 'trend' as const },
  { id: 'vortex', l: 'Vortex (14)', cat: 'trend' as const },
  { id: 'trix', l: 'TRIX (15)', cat: 'trend' as const },
  { id: 'linreg', l: 'LinReg R² (20)', cat: 'trend' as const },
  { id: 'er', l: 'Kaufman ER (14)', cat: 'trend' as const },
  { id: 'elder', l: 'Elder-Ray (13)', cat: 'momentum' as const },
  { id: 'kst', l: 'KST Osc (Pring)', cat: 'momentum' as const },
  { id: 'squeeze', l: 'Squeeze Mom', cat: 'volatility' as const },
  { id: 'bbw', l: 'BB Width %', cat: 'volatility' as const },
  { id: 'atr', l: 'ATR (14)', cat: 'volatility' as const },
  { id: 'hv', l: 'Hist Vol (20)', cat: 'volatility' as const },
  { id: 'vol', l: 'Volume', cat: 'volume' as const },
  { id: 'rvol', l: 'Rel Volume (RVOL)', cat: 'volume' as const },
  { id: 'cvd', l: 'Cum Vol Delta (CVD)', cat: 'volume' as const },
  { id: 'pvo', l: 'Vol Oscillator (PVO)', cat: 'volume' as const },
  { id: 'pvdiv', l: 'Price-Vol Div Tracker', cat: 'volume' as const },
  { id: 'cdelta', l: 'Vol Delta Flow', cat: 'volume' as const },
  { id: 'mfi', l: 'MFI (14)', cat: 'volume' as const },
  { id: 'obv', l: 'OBV', cat: 'volume' as const },
  { id: 'cmf', l: 'CMF (20)', cat: 'volume' as const },
  { id: 'efi', l: 'Force Index (13)', cat: 'volume' as const },
  { id: 'cko', l: 'Chaikin Osc', cat: 'volume' as const },
  { id: 'zscore', l: 'Z-Score (20)', cat: 'stats' as const },
  { id: 'chg', l: 'Change %', cat: 'stats' as const },
  { id: 'gap', l: 'Gap %', cat: 'stats' as const },
  { id: 'deliv', l: 'Delivery %', cat: 'stats' as const, nseOnly: true },
  { id: 'trades', l: 'Trades', cat: 'stats' as const, nseOnly: true },
] as const;

export type PaneId = (typeof PANES)[number]['id'];

export function emaArr(v: number[], p: number): number[] {
  const k = 2 / (p + 1);
  const o = new Array(v.length);
  if (!v.length) return o;
  let pr = v[0];
  o[0] = pr;
  for (let i = 1; i < v.length; i++) {
    pr = v[i] * k + pr * (1 - k);
    o[i] = pr;
  }
  return o;
}

export function smaArr(v: number[], p: number): (number | null)[] {
  const o = new Array(v.length).fill(null);
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i];
    if (i >= p) sum -= v[i - p];
    if (i >= p - 1) o[i] = sum / p;
  }
  return o;
}

function smaNum(v: number[], p: number, fallback = 0): number[] {
  const o = new Array<number>(v.length).fill(fallback);
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i];
    if (i >= p) sum -= v[i - p];
    o[i] = sum / Math.min(i + 1, p);
  }
  return o;
}

function wmaNum(v: number[], p: number): number[] {
  const n = v.length;
  const o = new Array<number>(n).fill(0);
  if (!n) return o;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - p + 1);
    const len = i - start + 1;
    let num = 0;
    let den = 0;
    for (let j = 0; j < len; j++) {
      const w = j + 1;
      num += v[start + j] * w;
      den += w;
    }
    o[i] = den ? num / den : v[i];
  }
  return o;
}

export function atrArr(c: Candle[], p = 14): number[] {
  const o: number[] = [];
  let sum = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i
      ? Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c))
      : c[i].h - c[i].l;
    if (i < p) {
      sum += tr;
      o.push(sum / (i + 1));
    } else {
      o.push((o[i - 1] * (p - 1) + tr) / p);
    }
  }
  return o;
}

export function rsiArr(c: Candle[], p = 14): number[] {
  const o = new Array(c.length).fill(50);
  let g = 0;
  let l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i].c - c[i - 1].c;
    const ga = Math.max(d, 0);
    const lo = Math.max(-d, 0);
    if (i <= p) {
      g += ga;
      l += lo;
      if (i === p) {
        g /= p;
        l /= p;
        o[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
      }
    } else {
      g = (g * (p - 1) + ga) / p;
      l = (l * (p - 1) + lo) / p;
      o[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
    }
  }
  return o;
}

export function heikin(c: Candle[]): Candle[] {
  const o: Candle[] = [];
  let po = 0;
  let pc = 0;
  for (let i = 0; i < c.length; i++) {
    const k = c[i];
    const hc = (k.o + k.h + k.l + k.c) / 4;
    const ho = i ? (po + pc) / 2 : (k.o + k.c) / 2;
    o.push({
      t: k.t,
      o: ho,
      h: Math.max(k.h, ho, hc),
      l: Math.min(k.l, ho, hc),
      c: hc,
      v: k.v,
      closed: k.closed,
    });
    po = ho;
    pc = hc;
  }
  return o;
}

export function boll(c: Candle[], p = 20, m = 2) {
  const up: (number | null)[] = [];
  const mid: (number | null)[] = [];
  const lo: (number | null)[] = [];
  for (let i = 0; i < c.length; i++) {
    if (i < p - 1) {
      up.push(null);
      mid.push(null);
      lo.push(null);
      continue;
    }
    let s = 0;
    let q = 0;
    for (let j = i - p + 1; j <= i; j++) s += c[j].c;
    const av = s / p;
    for (let j = i - p + 1; j <= i; j++) q += (c[j].c - av) * (c[j].c - av);
    const sd = Math.sqrt(q / p);
    mid.push(av);
    up.push(av + m * sd);
    lo.push(av - m * sd);
  }
  return { up, mid, lo };
}

export interface PaneIndicators {
  macd: number[];
  sig: number[];
  hist: number[];
  chg: number[];
  gap: number[];
  stK: number[];
  stD: number[];
  stochRsiK: number[];
  stochRsiD: number[];
  obv: number[];
  atr: number[];
  rsi: number[];
  cci: number[];
  wr: number[];
  mfi: number[];
  roc: number[];
  adx: number[];
  pdi: number[];
  mdi: number[];
  cmf: number[];
  ao: number[];
  tsi: number[];
  tsiSig: number[];
  uo: number[];
  cmo: number[];
  rvi: number[];
  rviSig: number[];
  bop: number[];
  aroonUp: number[];
  aroonDn: number[];
  viPlus: number[];
  viMinus: number[];
  trix: number[];
  trixSig: number[];
  sqzVal: number[];
  sqzOn: boolean[];
  hv: number[];
  efi: number[];
  cko: number[];
  linregR2: number[];
  linregDirR2: number[];
  linregSlopePct: number[];
  er: number[];
  elderBull: number[];
  elderBear: number[];
  elderNet: number[];
  kst: number[];
  kstSig: number[];
  volDelta: number[];
  volDeltaEma: number[];
  rvol: number[];
  cvd: number[];
  cvdEma: number[];
  pvo: number[];
  pvoSig: number[];
  pvoHist: number[];
  bbw: number[];
  bbwAvg: number[];
  zscore: number[];
  pvDivScore: number[];
  pvDivSig: number[];
}

export function indicators(c: Candle[], res: { atr: number[]; rsi: number[] }): PaneIndicators {
  const n = c.length;
  const closes = c.map((x) => x.c);
  const highs = c.map((x) => x.h);
  const lows = c.map((x) => x.l);
  const vols = c.map((x) => x.v);

  // MACD (12, 26, 9)
  const e12 = emaArr(closes, 12);
  const e26 = emaArr(closes, 26);
  const macd = closes.map((_, i) => e12[i] - e26[i]);
  const sig = emaArr(macd, 9);
  const hist = macd.map((m, i) => m - sig[i]);

  // Change % & Gap %
  const chg = c.map((x, i) => (i && c[i - 1].c ? ((x.c - c[i - 1].c) / c[i - 1].c) * 100 : 0));
  const gap = c.map((x, i) => (i && c[i - 1].c ? ((x.o - c[i - 1].c) / c[i - 1].c) * 100 : 0));

  // Stochastic (14, 3)
  const rawStoch = c.map((_, i) => {
    if (i < 13) return 50;
    let hi = -1e18;
    let lo = 1e18;
    for (let j = i - 13; j <= i; j++) {
      if (highs[j] > hi) hi = highs[j];
      if (lows[j] < lo) lo = lows[j];
    }
    return hi > lo ? ((c[i].c - lo) / (hi - lo)) * 100 : 50;
  });
  const stK = smaNum(rawStoch, 3, 50);
  const stD = smaNum(stK, 3, 50);

  // Stochastic RSI (RSI 14, Stoch 14, SmoothK 3, SmoothD 3)
  const rsi = res.rsi;
  const rawStochRsi = new Array<number>(n).fill(50);
  for (let i = 14; i < n; i++) {
    const start = Math.max(1, i - 13);
    let minR = 100;
    let maxR = 0;
    for (let j = start; j <= i; j++) {
      if (rsi[j] < minR) minR = rsi[j];
      if (rsi[j] > maxR) maxR = rsi[j];
    }
    const val = maxR > minR ? ((rsi[i] - minR) / (maxR - minR)) * 100 : 50;
    rawStochRsi[i] = Math.min(100, Math.max(0, val));
  }
  const stochRsiK = smaNum(rawStochRsi, 3, 50).map((v) => Math.min(100, Math.max(0, v)));
  const stochRsiD = smaNum(stochRsiK, 3, 50).map((v) => Math.min(100, Math.max(0, v)));

  // OBV
  const obv = [0];
  for (let i = 1; i < n; i++) {
    obv.push(obv[i - 1] + (c[i].c > c[i - 1].c ? c[i].v : c[i].c < c[i - 1].c ? -c[i].v : 0));
  }

  // CCI, Williams %R, MFI, ROC, CMF
  const cci = new Array<number>(n).fill(0);
  const wr = new Array<number>(n).fill(-50);
  const mfi = new Array<number>(n).fill(50);
  const roc = new Array<number>(n).fill(0);
  const cmf = new Array<number>(n).fill(0);
  const adx = new Array<number>(n).fill(0);
  const pdi = new Array<number>(n).fill(0);
  const mdi = new Array<number>(n).fill(0);

  const tp = c.map((x) => (x.h + x.l + x.c) / 3);
  const mf = tp.map((x, i) => x * c[i].v);

  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 19);
    let av = 0;
    for (let j = a; j <= i; j++) av += tp[j];
    av /= i - a + 1;
    let md = 0;
    let hh = -1e18;
    let ll = 1e18;
    for (let j = a; j <= i; j++) {
      md += Math.abs(tp[j] - av);
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    cci[i] = md ? (tp[i] - av) / ((0.015 * md) / (i - a + 1)) : 0;
    wr[i] = hh > ll ? (-100 * (hh - c[i].c)) / (hh - ll) : -50;
    if (i >= 13) {
      let pos = 0;
      let neg = 0;
      for (let j = i - 13; j <= i; j++) {
        if (j === 0) continue;
        if (tp[j] > tp[j - 1]) pos += mf[j];
        else if (tp[j] < tp[j - 1]) neg += mf[j];
      }
      mfi[i] = neg === 0 ? (pos === 0 ? 50 : 100) : 100 - 100 / (1 + pos / neg);
    }
    if (i >= 12 && c[i - 12].c) roc[i] = (c[i].c / c[i - 12].c - 1) * 100;

    let flow = 0;
    let volume = 0;
    for (let j = a; j <= i; j++) {
      const den = highs[j] - lows[j];
      const mult = den ? (2 * c[j].c - highs[j] - lows[j]) / den : 0;
      flow += mult * c[j].v;
      volume += c[j].v;
    }
    cmf[i] = volume ? flow / volume : 0;
  }

  // True Range & ADX / +DI / -DI (14)
  const tr = c.map((x, i) =>
    i ? Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c)) : x.h - x.l
  );
  const dx = new Array<number>(n).fill(0);
  let smTR = 0;
  let smP = 0;
  let smM = 0;
  let smDX = 0;
  let count = 0;
  for (let i = 1; i < n; i++) {
    const up = highs[i] - highs[i - 1];
    const dn = lows[i - 1] - lows[i];
    smTR += tr[i];
    smP += up > dn && up > 0 ? up : 0;
    smM += dn > up && dn > 0 ? dn : 0;
    if (i > 14) {
      smTR -= tr[i - 14];
      const pu = highs[i - 14 + 1] - highs[i - 14];
      const pd = lows[i - 14] - lows[i - 14 + 1];
      smP -= pu > pd && pu > 0 ? pu : 0;
      smM -= pd > pu && pd > 0 ? pd : 0;
    }
    pdi[i] = smTR ? (100 * smP) / smTR : 0;
    mdi[i] = smTR ? (100 * smM) / smTR : 0;
    const den = pdi[i] + mdi[i];
    dx[i] = den ? (100 * Math.abs(pdi[i] - mdi[i])) / den : 0;
    if (i <= 14) {
      smDX += dx[i];
      count++;
      if (i === 14) adx[i] = smDX / count;
    } else {
      adx[i] = (adx[i - 1] * 13 + dx[i]) / 14;
    }
  }

  // Awesome Oscillator: SMA(5, median) - SMA(34, median)
  const med = c.map((x) => (x.h + x.l) / 2);
  const aoS5 = smaArr(med, 5);
  const aoS34 = smaArr(med, 34);
  const ao = closes.map((_, i) => (aoS5[i] != null && aoS34[i] != null ? aoS5[i]! - aoS34[i]! : 0));

  // True Strength Index (25, 13, 7)
  const mom1 = closes.map((v, i) => (i ? v - closes[i - 1] : 0));
  const absMom1 = mom1.map((m) => Math.abs(m));
  const dsMom = emaArr(emaArr(mom1, 25), 13);
  const dsAbsMom = emaArr(emaArr(absMom1, 25), 13);
  const tsi = dsMom.map((m, i) => (dsAbsMom[i] > 1e-12 ? (100 * m) / dsAbsMom[i] : 0));
  const tsiSig = emaArr(tsi, 7);

  // Ultimate Oscillator (7, 14, 28)
  const bp = c.map((x, i) => (i ? x.c - Math.min(x.l, closes[i - 1]) : x.c - x.l));
  const uoTr = c.map((x, i) =>
    i ? Math.max(x.h, closes[i - 1]) - Math.min(x.l, closes[i - 1]) : x.h - x.l
  );
  const uo = new Array<number>(n).fill(50);
  const sumWin = (arr: number[], i: number, p: number) => {
    let s = 0;
    for (let j = Math.max(0, i - p + 1); j <= i; j++) s += arr[j];
    return s;
  };
  for (let i = 1; i < n; i++) {
    const tr7 = sumWin(uoTr, i, 7);
    const tr14 = sumWin(uoTr, i, 14);
    const tr28 = sumWin(uoTr, i, 28);
    const a7 = tr7 > 0 ? sumWin(bp, i, 7) / tr7 : 0.5;
    const a14 = tr14 > 0 ? sumWin(bp, i, 14) / tr14 : 0.5;
    const a28 = tr28 > 0 ? sumWin(bp, i, 28) / tr28 : 0.5;
    uo[i] = Math.min(100, Math.max(0, (100 * (4 * a7 + 2 * a14 + a28)) / 7));
  }

  // Chande Momentum Oscillator (14)
  const cmo = new Array<number>(n).fill(0);
  for (let i = 14; i < n; i++) {
    let su = 0;
    let sd = 0;
    for (let j = i - 13; j <= i; j++) {
      const d = closes[j] - closes[j - 1];
      if (d > 0) su += d;
      else sd += -d;
    }
    cmo[i] = su + sd > 0 ? (100 * (su - sd)) / (su + sd) : 0;
  }

  // Relative Vigor Index (10, signal 4)
  const rviNum = new Array<number>(n).fill(0);
  const rviDen = new Array<number>(n).fill(1);
  for (let i = 3; i < n; i++) {
    const co = (k: number) => c[k].c - c[k].o;
    const hl = (k: number) => c[k].h - c[k].l;
    rviNum[i] = (co(i) + 2 * co(i - 1) + 2 * co(i - 2) + co(i - 3)) / 6;
    rviDen[i] = (hl(i) + 2 * hl(i - 1) + 2 * hl(i - 2) + hl(i - 3)) / 6;
  }
  const rvi = new Array<number>(n).fill(0);
  for (let i = 9; i < n; i++) {
    let sn = 0;
    let sd = 0;
    for (let j = i - 9; j <= i; j++) {
      sn += rviNum[j];
      sd += rviDen[j];
    }
    rvi[i] = Math.abs(sd) > 1e-12 ? sn / sd : 0;
  }
  const rviSig = rvi.map((_, i) =>
    i >= 3 ? (rvi[i] + 2 * rvi[i - 1] + 2 * rvi[i - 2] + rvi[i - 3]) / 6 : rvi[i]
  );

  // Balance of Power (SMA 14)
  const rawBop = c.map((x) => {
    const rng = x.h - x.l;
    return rng > 0 ? (x.c - x.o) / rng : 0;
  });
  const bop = smaNum(rawBop, 14, 0);

  // Aroon (14)
  const aroonUp = new Array<number>(n).fill(50);
  const aroonDn = new Array<number>(n).fill(50);
  for (let i = 14; i < n; i++) {
    let hiIdx = i;
    let loIdx = i;
    for (let j = i - 14; j <= i; j++) {
      if (highs[j] >= highs[hiIdx]) hiIdx = j;
      if (lows[j] <= lows[loIdx]) loIdx = j;
    }
    aroonUp[i] = ((14 - (i - hiIdx)) / 14) * 100;
    aroonDn[i] = ((14 - (i - loIdx)) / 14) * 100;
  }

  // Vortex Indicator (14)
  const viPlus = new Array<number>(n).fill(1);
  const viMinus = new Array<number>(n).fill(1);
  const vmP = c.map((x, i) => (i ? Math.abs(x.h - lows[i - 1]) : 0));
  const vmM = c.map((x, i) => (i ? Math.abs(x.l - highs[i - 1]) : 0));
  for (let i = 14; i < n; i++) {
    let sp = 0;
    let sm = 0;
    let st = 0;
    for (let j = i - 13; j <= i; j++) {
      sp += vmP[j];
      sm += vmM[j];
      st += tr[j];
    }
    viPlus[i] = st > 0 ? sp / st : 1;
    viMinus[i] = st > 0 ? sm / st : 1;
  }

  // TRIX (15, signal 9)
  const trixE3 = emaArr(emaArr(emaArr(closes, 15), 15), 15);
  const trix = trixE3.map((v, i) =>
    i && Math.abs(trixE3[i - 1]) > 1e-12 ? ((v - trixE3[i - 1]) / trixE3[i - 1]) * 100 : 0
  );
  const trixSig = emaArr(trix, 9);

  // TTM Squeeze Momentum (20, BB 2.0 vs KC 1.5)
  const sqzVal = new Array<number>(n).fill(0);
  const sqzOn = new Array<boolean>(n).fill(false);
  const bb20 = boll(c, 20, 2);
  const sma20Num = smaNum(closes, 20, closes[0] || 0);
  const atr20 = atrArr(c, 20);
  const detrend = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let hh = highs[i];
    let ll = lows[i];
    const start = Math.max(0, i - 19);
    for (let j = start; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    const dcMid = (hh + ll) / 2;
    const baseline = (dcMid + sma20Num[i]) / 2;
    detrend[i] = closes[i] - baseline;
    if (i >= 19 && bb20.up[i] != null && bb20.lo[i] != null) {
      const kcU = sma20Num[i] + 1.5 * atr20[i];
      const kcL = sma20Num[i] - 1.5 * atr20[i];
      sqzOn[i] = bb20.lo[i]! > kcL && bb20.up[i]! < kcU;
    }
    // Linear regression endpoint over 20 bars
    const len = i - start + 1;
    if (len >= 2) {
      let sx = 0;
      let sy = 0;
      let sxy = 0;
      let sxx = 0;
      for (let kIdx = 0; kIdx < len; kIdx++) {
        const yVal = detrend[start + kIdx];
        sx += kIdx;
        sy += yVal;
        sxy += kIdx * yVal;
        sxx += kIdx * kIdx;
      }
      const den = len * sxx - sx * sx;
      const slope = den ? (len * sxy - sx * sy) / den : 0;
      const intercept = (sy - slope * sx) / len;
      sqzVal[i] = intercept + slope * (len - 1);
    }
  }

  // Historical Volatility (20-bar annualized log-return %)
  const logRet = closes.map((v, i) =>
    i && closes[i - 1] > 0 && v > 0 ? Math.log(v / closes[i - 1]) : 0
  );
  const hv = new Array<number>(n).fill(0);
  for (let i = 20; i < n; i++) {
    let mean = 0;
    for (let j = i - 19; j <= i; j++) mean += logRet[j];
    mean /= 20;
    let varSum = 0;
    for (let j = i - 19; j <= i; j++) varSum += (logRet[j] - mean) * (logRet[j] - mean);
    hv[i] = Math.sqrt(varSum / 19) * Math.sqrt(252) * 100;
  }

  // Elder Force Index (13)
  const rawFi = c.map((x, i) => (i ? (x.c - closes[i - 1]) * x.v : 0));
  const efi = emaArr(rawFi, 13);

  // Chaikin Oscillator: EMA(3, ADL) - EMA(10, ADL)
  const adl = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const den = highs[i] - lows[i];
    const clv = den > 0 ? (2 * closes[i] - highs[i] - lows[i]) / den : 0;
    adl[i] = (i ? adl[i - 1] : 0) + clv * vols[i];
  }
  const adl3 = emaArr(adl, 3);
  const adl10 = emaArr(adl, 10);
  const cko = adl3.map((v, i) => v - adl10[i]);

  // Rolling Linear Regression R² & % Slope (20 bars)
  const linregR2 = new Array<number>(n).fill(0);
  const linregDirR2 = new Array<number>(n).fill(0);
  const linregSlopePct = new Array<number>(n).fill(0);
  for (let i = 19; i < n; i++) {
    const win = 20;
    const start = i - win + 1;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let kIdx = 0; kIdx < win; kIdx++) {
      const y = closes[start + kIdx];
      sx += kIdx;
      sy += y;
      sxx += kIdx * kIdx;
      sxy += kIdx * y;
      syy += y * y;
    }
    const denX = win * sxx - sx * sx;
    const denY = win * syy - sy * sy;
    const num = win * sxy - sx * sy;
    const r2 = denX > 0 && denY > 0 ? Math.min(1, Math.max(0, (num * num) / (denX * denY))) : 0;
    const slope = denX > 0 ? num / denX : 0;
    const meanY = sy / win || closes[i] || 1;
    linregR2[i] = r2 * 100;
    linregDirR2[i] = (slope >= 0 ? 1 : -1) * r2 * 100;
    linregSlopePct[i] = meanY ? (slope / meanY) * 100 : 0;
  }

  // Kaufman Efficiency Ratio (14 bars, 0..100%)
  const er = new Array<number>(n).fill(0);
  for (let i = 14; i < n; i++) {
    const netChange = Math.abs(closes[i] - closes[i - 14]);
    let volatilitySum = 0;
    for (let j = i - 13; j <= i; j++) {
      volatilitySum += Math.abs(closes[j] - closes[j - 1]);
    }
    er[i] = volatilitySum > 1e-12 ? Math.min(100, (netChange / volatilitySum) * 100) : 0;
  }

  // Elder-Ray Bull & Bear Power (13 EMA)
  const ema13 = emaArr(closes, 13);
  const elderBull = highs.map((h, i) => h - ema13[i]);
  const elderBear = lows.map((l, i) => l - ema13[i]);
  const elderNet = elderBull.map((b, i) => b + elderBear[i]);

  // Know Sure Thing (Pring KST: ROC 10/15/20/30 smoothed)
  const rocN = (len: number) =>
    closes.map((v, i) => (i >= len && closes[i - len] > 0 ? ((v / closes[i - len]) - 1) * 100 : 0));
  const rcma1 = smaNum(rocN(10), 10, 0);
  const rcma2 = smaNum(rocN(15), 10, 0);
  const rcma3 = smaNum(rocN(20), 10, 0);
  const rcma4 = smaNum(rocN(30), 15, 0);
  const kst = closes.map((_, i) => rcma1[i] + 2 * rcma2[i] + 3 * rcma3[i] + 4 * rcma4[i]);
  const kstSig = smaNum(kst, 9, 0);

  // Per-bar CLV Buy/Sell Volume Delta + 20-bar EMA flow + Cumulative Volume Delta (CVD)
  const volDelta = c.map((x) => {
    const rng = x.h - x.l;
    const clv = rng > 0 ? (2 * x.c - x.h - x.l) / rng : x.c >= x.o ? 0.5 : -0.5;
    return clv * x.v;
  });
  const volDeltaEma = emaArr(volDelta, 20);
  const cvd = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    cvd[i] = (i ? cvd[i - 1] : 0) + volDelta[i];
  }
  const cvdEma = emaArr(cvd, 20);

  // Relative Volume (RVOL 20: current bar volume / trailing 20-bar average)
  const volSma20 = smaNum(vols, 20, vols[0] || 1);
  const rvol = vols.map((v, i) => (volSma20[i] > 1e-12 ? v / volSma20[i] : 1));

  // Percentage Volume Oscillator (PVO 12, 26, 9)
  const volE12 = emaArr(vols, 12);
  const volE26 = emaArr(vols, 26);
  const pvo = vols.map((_, i) =>
    volE26[i] > 1e-12 ? ((volE12[i] - volE26[i]) / volE26[i]) * 100 : 0
  );
  const pvoSig = emaArr(pvo, 9);
  const pvoHist = pvo.map((v, i) => v - pvoSig[i]);

  // Bollinger Bandwidth % (20, 2) + 20-bar Average Baseline
  const bbw = closes.map((_, i) =>
    bb20.up[i] != null && bb20.lo[i] != null && bb20.mid[i]
      ? ((bb20.up[i]! - bb20.lo[i]!) / bb20.mid[i]!) * 100
      : 0
  );
  const bbwAvg = smaNum(bbw, 20, 0);

  // Price Z-Score (20)
  const zscore = new Array<number>(n).fill(0);
  for (let i = 19; i < n; i++) {
    const mid = sma20Num[i];
    let q = 0;
    for (let j = i - 19; j <= i; j++) {
      const d = closes[j] - mid;
      q += d * d;
    }
    const sd = Math.sqrt(q / 20);
    zscore[i] = sd > 1e-12 ? (closes[i] - mid) / sd : 0;
  }

  // Price-Volume Divergence Oscillator (Volume-Flow Z-Score minus Price Z-Score, >+1.2 Bull Div / <-1.2 Bear Exhaustion)
  const cvdSma20 = smaNum(cvd, 20, cvd[0] || 0);
  const obvSma20 = smaNum(obv, 20, obv[0] || 0);
  const pvDivScore = new Array<number>(n).fill(0);
  for (let i = 19; i < n; i++) {
    const cvdM = cvdSma20[i];
    const obvM = obvSma20[i];
    let qC = 0;
    let qO = 0;
    for (let j = i - 19; j <= i; j++) {
      const dC = cvd[j] - cvdM;
      const dO = obv[j] - obvM;
      qC += dC * dC;
      qO += dO * dO;
    }
    const sdC = Math.sqrt(qC / 20);
    const sdO = Math.sqrt(qO / 20);
    const cvdZ = sdC > 1e-12 ? (cvd[i] - cvdM) / sdC : 0;
    const obvZ = sdO > 1e-12 ? (obv[i] - obvM) / sdO : 0;
    const volFlowZ = 0.6 * cvdZ + 0.4 * obvZ;
    pvDivScore[i] = Math.max(-4, Math.min(4, volFlowZ - zscore[i]));
  }
  const pvDivSig = emaArr(pvDivScore, 5);

  return {
    macd,
    sig,
    hist,
    chg,
    gap,
    stK,
    stD,
    stochRsiK,
    stochRsiD,
    obv,
    atr: res.atr,
    rsi,
    cci,
    wr,
    mfi,
    roc,
    adx,
    pdi,
    mdi,
    cmf,
    ao,
    tsi,
    tsiSig,
    uo,
    cmo,
    rvi,
    rviSig,
    bop,
    aroonUp,
    aroonDn,
    viPlus,
    viMinus,
    trix,
    trixSig,
    sqzVal,
    sqzOn,
    hv,
    efi,
    cko,
    linregR2,
    linregDirR2,
    linregSlopePct,
    er,
    elderBull,
    elderBear,
    elderNet,
    kst,
    kstSig,
    volDelta,
    volDeltaEma,
    rvol,
    cvd,
    cvdEma,
    pvo,
    pvoSig,
    pvoHist,
    bbw,
    bbwAvg,
    zscore,
    pvDivScore,
    pvDivSig,
  };
}

export interface PivotLevels {
  p: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
  fromDay: string;
}

export interface PriceIndicatorLines {
  ema9: number[];
  ema21: number[];
  ema55: number[];
  ema100: number[];
  ema200: number[];
  sma20: (number | null)[];
  sma50: (number | null)[];
  sma200: (number | null)[];
  hma20: number[];
  kama20: number[];
  vwma20: (number | null)[];
  vwap: number[];
  vwapUp: number[];
  vwapLo: number[];
  avwapSwing: (number | null)[];
  psar: (number | null)[];
  psarDir: number[];
  tenkan: number[];
  kijun: number[];
  spanA: number[];
  spanB: number[];
  kcMid: number[];
  kcUp: number[];
  kcLo: number[];
  dcHi: (number | null)[];
  dcLo: (number | null)[];
  super: (number | null)[];
  superDir: number[];
  chandelier: (number | null)[];
  chandelierDir: number[];
  linregMid: (number | null)[];
  linregUp: (number | null)[];
  linregLo: (number | null)[];
  pivots: PivotLevels | null;
}

export function priceIndicators(c: Candle[], res: { atr: number[]; e20: number[] }): PriceIndicatorLines {
  const n = c.length;
  const cl = c.map((x) => x.c);
  const hi = c.map((x) => x.h);
  const lo = c.map((x) => x.l);
  const vol = c.map((x) => x.v);

  const ema9 = emaArr(cl, 9);
  const ema21 = emaArr(cl, 21);
  const ema55 = emaArr(cl, 55);
  const ema100 = emaArr(cl, 100);
  const ema200 = emaArr(cl, 200);
  const sma20 = smaArr(cl, 20);
  const sma50 = smaArr(cl, 50);
  const sma200 = smaArr(cl, 200);
  const ema20 = res.e20;

  // Hull Moving Average (20)
  const wma10 = wmaNum(cl, 10);
  const wma20 = wmaNum(cl, 20);
  const hullDiff = wma10.map((v, i) => 2 * v - wma20[i]);
  const hma20 = wmaNum(hullDiff, Math.round(Math.sqrt(20))); // 4

  // Volume Weighted Moving Average (20)
  const vwma20: (number | null)[] = new Array(n).fill(null);
  let pvSum = 0;
  let vSum = 0;
  for (let i = 0; i < n; i++) {
    pvSum += cl[i] * vol[i];
    vSum += vol[i];
    if (i >= 20) {
      pvSum -= cl[i - 20] * vol[i - 20];
      vSum -= vol[i - 20];
    }
    if (i >= 19) vwma20[i] = vSum > 0 ? pvSum / vSum : cl[i];
  }

  // IST-day VWAP & ±1σ Bands + Previous-day Floor Pivots
  const vwap = new Array<number>(n);
  const vwapUp = new Array<number>(n);
  const vwapLo = new Array<number>(n);
  let day = '';
  let pv = 0;
  let p2v = 0;
  let vv = 0;
  let prevDayKey = '';
  let prevHi = -1e18;
  let prevLo = 1e18;
  let prevCl = cl[0] || 0;
  let curHi = -1e18;
  let curLo = 1e18;
  let curCl = cl[0] || 0;

  for (let i = 0; i < n; i++) {
    const d = indiaDayKey(c[i].t);
    if (d !== day) {
      if (day) {
        prevDayKey = day;
        prevHi = curHi;
        prevLo = curLo;
        prevCl = curCl;
      }
      day = d;
      pv = 0;
      p2v = 0;
      vv = 0;
      curHi = hi[i];
      curLo = lo[i];
    } else {
      if (hi[i] > curHi) curHi = hi[i];
      if (lo[i] < curLo) curLo = lo[i];
    }
    curCl = cl[i];

    const typ = (hi[i] + lo[i] + cl[i]) / 3;
    pv += typ * vol[i];
    p2v += typ * typ * vol[i];
    vv += vol[i];
    const mean = vv ? pv / vv : cl[i];
    const variance = vv ? Math.max(0, p2v / vv - mean * mean) : 0;
    const sd = Math.sqrt(variance);
    vwap[i] = mean;
    vwapUp[i] = mean + sd;
    vwapLo[i] = mean - sd;
  }

  let pivots: PivotLevels | null = null;
  if (prevDayKey && Number.isFinite(prevHi) && prevHi > -1e17 && Number.isFinite(prevLo) && prevLo < 1e17) {
    const p = (prevHi + prevLo + prevCl) / 3;
    const r1 = 2 * p - prevLo;
    const s1 = 2 * p - prevHi;
    const r2 = p + (prevHi - prevLo);
    const s2 = p - (prevHi - prevLo);
    pivots = { p, r1, r2, s1, s2, fromDay: prevDayKey };
  }

  // Parabolic SAR (0.02, 0.2)
  const psar: (number | null)[] = new Array(n).fill(null);
  const psarDir = new Array<number>(n).fill(1);
  if (n >= 2) {
    const step = 0.02;
    const maxAf = 0.2;
    let bull = cl[1] >= cl[0];
    let af = step;
    let ep = bull ? Math.max(hi[0], hi[1]) : Math.min(lo[0], lo[1]);
    let sar = bull ? Math.min(lo[0], lo[1]) : Math.max(hi[0], hi[1]);
    psar[0] = sar;
    psarDir[0] = bull ? 1 : -1;
    for (let i = 1; i < n; i++) {
      sar = sar + af * (ep - sar);
      if (bull) {
        sar = Math.min(sar, lo[i - 1], i >= 2 ? lo[i - 2] : lo[i - 1]);
        if (lo[i] < sar) {
          bull = false;
          sar = ep;
          ep = lo[i];
          af = step;
        } else {
          if (hi[i] > ep) {
            ep = hi[i];
            af = Math.min(maxAf, af + step);
          }
        }
      } else {
        sar = Math.max(sar, hi[i - 1], i >= 2 ? hi[i - 2] : hi[i - 1]);
        if (hi[i] > sar) {
          bull = true;
          sar = ep;
          ep = hi[i];
          af = step;
        } else {
          if (lo[i] < ep) {
            ep = lo[i];
            af = Math.min(maxAf, af + step);
          }
        }
      }
      psar[i] = sar;
      psarDir[i] = bull ? 1 : -1;
    }
  }

  // Ichimoku Cloud
  const mid = (p: number, i: number) => {
    let h = -1e18;
    let l = 1e18;
    for (let j = Math.max(0, i - p + 1); j <= i; j++) {
      if (hi[j] > h) h = hi[j];
      if (lo[j] < l) l = lo[j];
    }
    return (h + l) / 2;
  };
  const tenkan = cl.map((_, i) => mid(9, i));
  const kijun = cl.map((_, i) => mid(26, i));
  const spanB = cl.map((_, i) => mid(52, i));
  const spanA = tenkan.map((x, i) => (x + kijun[i]) / 2);

  // Keltner Channels
  const atr = res.atr;
  const kcMid = ema20;
  const kcUp = kcMid.map((x, i) => x + 2 * atr[i]);
  const kcLo = kcMid.map((x, i) => x - 2 * atr[i]);

  // Donchian Channels
  const dcHi = cl.map((_, i) => (i < 20 ? null : Math.max(...hi.slice(i - 20, i))));
  const dcLo = cl.map((_, i) => (i < 20 ? null : Math.min(...lo.slice(i - 20, i))));

  // Supertrend (10, 3)
  const st: (number | null)[] = new Array(n).fill(null);
  const dir = new Array<number>(n).fill(1);
  let fu = 0;
  let fl = 0;
  for (let i = 0; i < n; i++) {
    const m = (hi[i] + lo[i]) / 2;
    const bu = m + 3 * atr[i];
    const bl = m - 3 * atr[i];
    if (i === 0) {
      fu = bu;
      fl = bl;
      st[i] = bl;
      continue;
    }
    fu = bu < fu || cl[i - 1] > fu ? bu : fu;
    fl = bl > fl || cl[i - 1] < fl ? bl : fl;
    dir[i] = cl[i] > fu ? 1 : cl[i] < fl ? -1 : dir[i - 1];
    st[i] = dir[i] === 1 ? fl : fu;
  }

  // Kaufman Adaptive Moving Average (10, 2, 30)
  const kama20 = new Array<number>(n).fill(cl[0] || 0);
  const fastSC = 2 / (2 + 1);
  const slowSC = 2 / (30 + 1);
  for (let i = 1; i < n; i++) {
    if (i < 10) {
      kama20[i] = cl[i];
      continue;
    }
    const signal = Math.abs(cl[i] - cl[i - 10]);
    let noise = 0;
    for (let j = i - 9; j <= i; j++) noise += Math.abs(cl[j] - cl[j - 1]);
    const erVal = noise > 1e-12 ? signal / noise : 0;
    const sc = Math.pow(erVal * (fastSC - slowSC) + slowSC, 2);
    kama20[i] = kama20[i - 1] + sc * (cl[i] - kama20[i - 1]);
  }

  // Chandelier Exit (22, 3.0 * ATR22)
  const atr22 = atrArr(c, 22);
  const chandelier: (number | null)[] = new Array(n).fill(null);
  const chandelierDir = new Array<number>(n).fill(1);
  let longStop = cl[0] || 0;
  let shortStop = cl[0] || 0;
  let chDir = 1;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 21);
    let hh22 = hi[i];
    let ll22 = lo[i];
    for (let j = start; j <= i; j++) {
      if (hi[j] > hh22) hh22 = hi[j];
      if (lo[j] < ll22) ll22 = lo[j];
    }
    const lsRaw = hh22 - 3 * atr22[i];
    const ssRaw = ll22 + 3 * atr22[i];
    if (i === 0) {
      longStop = lsRaw;
      shortStop = ssRaw;
    } else {
      longStop = cl[i - 1] > longStop ? Math.max(lsRaw, longStop) : lsRaw;
      shortStop = cl[i - 1] < shortStop ? Math.min(ssRaw, shortStop) : ssRaw;
      if (cl[i] > shortStop) chDir = 1;
      else if (cl[i] < longStop) chDir = -1;
    }
    chandelierDir[i] = chDir;
    chandelier[i] = i >= 21 ? (chDir === 1 ? longStop : shortStop) : null;
  }

  // Rolling Linear Regression Channel (50-bar trailing endpoint + ±2σ residual band)
  const linregMid: (number | null)[] = new Array(n).fill(null);
  const linregUp: (number | null)[] = new Array(n).fill(null);
  const linregLo: (number | null)[] = new Array(n).fill(null);
  for (let i = 49; i < n; i++) {
    const win = 50;
    const start = i - win + 1;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let kIdx = 0; kIdx < win; kIdx++) {
      const y = cl[start + kIdx];
      sx += kIdx;
      sy += y;
      sxx += kIdx * kIdx;
      sxy += kIdx * y;
    }
    const den = win * sxx - sx * sx;
    const slope = den ? (win * sxy - sx * sy) / den : 0;
    const intercept = (sy - slope * sx) / win;
    let resVar = 0;
    for (let kIdx = 0; kIdx < win; kIdx++) {
      const fitted = intercept + slope * kIdx;
      const d = cl[start + kIdx] - fitted;
      resVar += d * d;
    }
    const sd = Math.sqrt(resVar / win);
    const endFit = intercept + slope * (win - 1);
    linregMid[i] = endFit;
    linregUp[i] = endFit + 2 * sd;
    linregLo[i] = endFit - 2 * sd;
  }

  // Swing-Anchored VWAP (anchored automatically to the major swing high/low in trailing 90 bars)
  const avwapSwing: (number | null)[] = new Array(n).fill(null);
  if (n >= 12) {
    const scanStart = Math.max(0, n - 90);
    let swHi = scanStart;
    let swLo = scanStart;
    for (let i = scanStart; i < n; i++) {
      if (hi[i] >= hi[swHi]) swHi = i;
      if (lo[i] <= lo[swLo]) swLo = i;
    }
    const anchorIdx = swHi >= swLo ? swHi : swLo;
    let apv = 0;
    let av = 0;
    for (let i = anchorIdx; i < n; i++) {
      const typ = (hi[i] + lo[i] + cl[i]) / 3;
      apv += typ * vol[i];
      av += vol[i];
      avwapSwing[i] = av > 0 ? apv / av : cl[i];
    }
  }

  return {
    ema9,
    ema21,
    ema55,
    ema100,
    ema200,
    sma20,
    sma50,
    sma200,
    hma20,
    kama20,
    vwma20,
    vwap,
    vwapUp,
    vwapLo,
    avwapSwing,
    psar,
    psarDir,
    tenkan,
    kijun,
    spanA,
    spanB,
    kcMid,
    kcUp,
    kcLo,
    dcHi,
    dcLo,
    super: st,
    superDir: dir,
    chandelier,
    chandelierDir,
    linregMid,
    linregUp,
    linregLo,
    pivots,
  };
}

export interface PaneSpec {
  fixed?: [number, number];
  levels: number[];
  lines: { a: number[]; col: string }[];
  bars?: number[];
  barCol?: (i: number) => string;
  zeroMin?: boolean;
  label: string;
}

export function paneSpec(
  id: PaneId,
  c: Candle[],
  I: PaneIndicators,
  colors: { up: string; dn: string; a2: string; a1: string }
): PaneSpec | null {
  if (!c.length || id === 'none') return null;
  const k = c.length - 1;
  const f = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2));
  const { up, dn, a2, a1 } = colors;
  const col = (v: number) => (v >= 0 ? up : dn);

  switch (id) {
    case 'rsi':
      return {
        fixed: [0, 100],
        levels: [30, 50, 70],
        lines: [{ a: I.rsi, col: a2 }],
        label: `RSI (14) · ${I.rsi[k].toFixed(1)}`,
      };
    case 'stochRsi':
      return {
        fixed: [0, 100],
        levels: [20, 50, 80],
        lines: [
          { a: I.stochRsiK, col: a2 },
          { a: I.stochRsiD, col: a1 },
        ],
        label: `Stoch RSI (14,14,3,3) · %K ${I.stochRsiK[k].toFixed(1)} · %D ${I.stochRsiD[k].toFixed(1)}`,
      };
    case 'macd':
      return {
        levels: [0],
        bars: I.hist,
        barCol: (i) => col(I.hist[i]),
        lines: [
          { a: I.macd, col: a2 },
          { a: I.sig, col: a1 },
        ],
        label: `MACD (12,26,9) · ${f(I.macd[k])} · Sig ${f(I.sig[k])} · Hist ${f(I.hist[k])}`,
      };
    case 'stoch':
      return {
        fixed: [0, 100],
        levels: [20, 50, 80],
        lines: [
          { a: I.stK, col: a2 },
          { a: I.stD, col: a1 },
        ],
        label: `Stochastic (14,3,3) · %K ${I.stK[k].toFixed(1)} · %D ${I.stD[k].toFixed(1)}`,
      };
    case 'cci':
      return {
        levels: [-100, 0, 100],
        lines: [{ a: I.cci, col: a2 }],
        label: `CCI (20) · ${I.cci[k].toFixed(1)}`,
      };
    case 'wr':
      return {
        fixed: [-100, 0],
        levels: [-80, -50, -20],
        lines: [{ a: I.wr, col: a2 }],
        label: `Williams %R (14) · ${I.wr[k].toFixed(1)}`,
      };
    case 'ao':
      return {
        levels: [0],
        bars: I.ao,
        barCol: (i) => (i > 0 && I.ao[i] >= I.ao[i - 1] ? up : dn),
        lines: [],
        label: `Awesome Osc · ${f(I.ao[k])}`,
      };
    case 'tsi':
      return {
        levels: [-25, 0, 25],
        lines: [
          { a: I.tsi, col: a2 },
          { a: I.tsiSig, col: a1 },
        ],
        label: `TSI (25,13,7) · ${I.tsi[k].toFixed(1)} · Sig ${I.tsiSig[k].toFixed(1)}`,
      };
    case 'uo':
      return {
        fixed: [0, 100],
        levels: [30, 50, 70],
        lines: [{ a: I.uo, col: a2 }],
        label: `Ultimate Osc (7,14,28) · ${I.uo[k].toFixed(1)}`,
      };
    case 'cmo':
      return {
        fixed: [-100, 100],
        levels: [-50, 0, 50],
        lines: [{ a: I.cmo, col: a2 }],
        label: `Chande Mom (14) · ${I.cmo[k].toFixed(1)}`,
      };
    case 'rvi':
      return {
        levels: [0],
        lines: [
          { a: I.rvi, col: a2 },
          { a: I.rviSig, col: a1 },
        ],
        label: `Relative Vigor (10) · ${I.rvi[k].toFixed(3)} · Sig ${I.rviSig[k].toFixed(3)}`,
      };
    case 'roc':
      return {
        levels: [0],
        bars: I.roc,
        barCol: (i) => col(I.roc[i]),
        lines: [],
        label: `ROC (12) · ${I.roc[k].toFixed(2)}%`,
      };
    case 'bop':
      return {
        fixed: [-1, 1],
        levels: [0],
        bars: I.bop,
        barCol: (i) => col(I.bop[i]),
        lines: [],
        label: `Balance of Power (14) · ${I.bop[k].toFixed(2)}`,
      };
    case 'adx':
      return {
        fixed: [0, 100],
        levels: [20, 25],
        lines: [
          { a: I.adx, col: a2 },
          { a: I.pdi, col: up },
          { a: I.mdi, col: dn },
        ],
        label: `ADX ${I.adx[k].toFixed(1)} · +DI ${I.pdi[k].toFixed(1)} / −DI ${I.mdi[k].toFixed(1)}`,
      };
    case 'aroon':
      return {
        fixed: [0, 100],
        levels: [30, 70],
        lines: [
          { a: I.aroonUp, col: up },
          { a: I.aroonDn, col: dn },
        ],
        label: `Aroon (14) · Up ${I.aroonUp[k].toFixed(0)} · Dn ${I.aroonDn[k].toFixed(0)}`,
      };
    case 'vortex':
      return {
        levels: [1],
        lines: [
          { a: I.viPlus, col: up },
          { a: I.viMinus, col: dn },
        ],
        label: `Vortex (14) · +VI ${I.viPlus[k].toFixed(2)} · −VI ${I.viMinus[k].toFixed(2)}`,
      };
    case 'trix':
      return {
        levels: [0],
        lines: [
          { a: I.trix, col: a2 },
          { a: I.trixSig, col: a1 },
        ],
        label: `TRIX (15,9) · ${I.trix[k].toFixed(3)}% · Sig ${I.trixSig[k].toFixed(3)}%`,
      };
    case 'linreg':
      return {
        fixed: [-100, 100],
        levels: [-50, 0, 50],
        bars: I.linregDirR2,
        barCol: (i) => col(I.linregDirR2[i]),
        lines: [{ a: I.linregR2, col: a1 }],
        label: `LinReg R² (20) · ${I.linregR2[k].toFixed(0)}% · Slope ${
          I.linregSlopePct[k] >= 0 ? '+' : ''
        }${I.linregSlopePct[k].toFixed(2)}%/b`,
      };
    case 'er':
      return {
        fixed: [0, 100],
        levels: [20, 45, 70],
        lines: [{ a: I.er, col: a2 }],
        label: `Kaufman ER (14) · ${I.er[k].toFixed(0)}% · ${
          I.er[k] >= 45 ? 'Trending' : I.er[k] <= 20 ? 'Choppy' : 'Mixed'
        }`,
      };
    case 'elder':
      return {
        levels: [0],
        bars: I.elderNet,
        barCol: (i) => col(I.elderNet[i]),
        lines: [
          { a: I.elderBull, col: up },
          { a: I.elderBear, col: dn },
        ],
        label: `Elder-Ray (13) · Bull ${f(I.elderBull[k])} · Bear ${f(I.elderBear[k])}`,
      };
    case 'kst':
      return {
        levels: [0],
        lines: [
          { a: I.kst, col: a2 },
          { a: I.kstSig, col: a1 },
        ],
        label: `KST (Pring) · ${I.kst[k].toFixed(1)} · Sig ${I.kstSig[k].toFixed(1)}`,
      };
    case 'squeeze':
      return {
        levels: [0],
        bars: I.sqzVal,
        barCol: (i) => {
          const cur = I.sqzVal[i];
          const prev = i > 0 ? I.sqzVal[i - 1] : 0;
          if (cur >= 0) return cur >= prev ? up : a1;
          return cur <= prev ? dn : a1;
        },
        lines: [],
        label: `Squeeze Mom (20) · ${f(I.sqzVal[k])} · ${I.sqzOn[k] ? 'Squeeze ON' : 'Released'}`,
      };
    case 'bbw':
      return {
        levels: [],
        lines: [
          { a: I.bbw, col: a2 },
          { a: I.bbwAvg, col: a1 },
        ],
        zeroMin: true,
        label: `BB Width (20,2) · ${I.bbw[k].toFixed(2)}% · Avg ${I.bbwAvg[k].toFixed(2)}%`,
      };
    case 'atr':
      return {
        levels: [],
        lines: [{ a: I.atr, col: a2 }],
        zeroMin: true,
        label: `ATR (14) · ${fp(I.atr[k])}`,
      };
    case 'hv':
      return {
        levels: [],
        lines: [{ a: I.hv, col: a2 }],
        zeroMin: true,
        label: `Hist Volatility (20, ann.) · ${I.hv[k].toFixed(1)}%`,
      };
    case 'vol': {
      const vma = smaNum(c.map((x) => x.v), 20);
      return {
        levels: [],
        bars: c.map((x) => x.v),
        barCol: (i) => (c[i].c >= c[i].o ? up : dn),
        lines: [{ a: vma, col: a1 }],
        zeroMin: true,
        label: `Volume · ${fv(c[k].v)} · Avg ${fv(vma[k])}`,
      };
    }
    case 'rvol':
      return {
        levels: [1, 1.8],
        bars: I.rvol,
        barCol: (i) => {
          const r = I.rvol[i];
          const bullish = c[i].c >= c[i].o;
          if (r >= 1.8) return bullish ? up : dn;
          if (r >= 1.1) return bullish ? a2 : a1;
          return '#64748b';
        },
        lines: [],
        zeroMin: true,
        label: `Relative Vol (20) · ${I.rvol[k].toFixed(2)}× · ${
          I.rvol[k] >= 1.8 ? 'Climax' : I.rvol[k] >= 1.15 ? 'Above Avg' : 'Quiet'
        }`,
      };
    case 'cvd':
      return {
        levels: [0],
        lines: [
          { a: I.cvd, col: a2 },
          { a: I.cvdEma, col: a1 },
        ],
        label: `Cum Vol Delta · ${I.cvd[k] >= 0 ? '+' : ''}${fv(I.cvd[k])} · EMA20 ${fv(I.cvdEma[k])}`,
      };
    case 'pvo':
      return {
        levels: [0],
        bars: I.pvoHist,
        barCol: (i) => col(I.pvoHist[i]),
        lines: [
          { a: I.pvo, col: a2 },
          { a: I.pvoSig, col: a1 },
        ],
        label: `Vol Osc (PVO 12,26,9) · ${I.pvo[k].toFixed(1)}% · Sig ${I.pvoSig[k].toFixed(1)}%`,
      };
    case 'pvdiv': {
      const v = I.pvDivScore[k];
      const tag =
        v >= 1.25
          ? 'Bullish Vol Div'
          : v <= -1.25
            ? 'Bearish Exhaustion'
            : Math.abs(v) >= 0.65
              ? v > 0
                ? 'Mild Bull Flow'
                : 'Mild Bear Lag'
              : 'Aligned';
      return {
        levels: [-1.5, 0, 1.5],
        bars: I.pvDivScore,
        barCol: (i) => {
          const val = I.pvDivScore[i];
          if (val >= 1.25) return up;
          if (val <= -1.25) return dn;
          return val >= 0 ? a2 : a1;
        },
        lines: [{ a: I.pvDivSig, col: a1 }],
        label: `Price-Vol Div · ${v >= 0 ? '+' : ''}${v.toFixed(2)}σ · ${tag}`,
      };
    }
    case 'cdelta':
      return {
        levels: [0],
        bars: I.volDelta,
        barCol: (i) => col(I.volDelta[i]),
        lines: [{ a: I.volDeltaEma, col: a1 }],
        label: `Vol Delta Flow · ${I.volDelta[k] >= 0 ? '+' : ''}${fv(I.volDelta[k])} · EMA20 ${fv(I.volDeltaEma[k])}`,
      };
    case 'mfi':
      return {
        fixed: [0, 100],
        levels: [20, 50, 80],
        lines: [{ a: I.mfi, col: a2 }],
        label: `MFI (14) · ${I.mfi[k].toFixed(1)}`,
      };
    case 'obv':
      return {
        levels: [],
        lines: [{ a: I.obv, col: a2 }],
        label: `OBV · ${fv(I.obv[k])}`,
      };
    case 'cmf':
      return {
        fixed: [-1, 1],
        levels: [-0.25, 0, 0.25],
        lines: [{ a: I.cmf, col: a2 }],
        label: `CMF (20) · ${I.cmf[k].toFixed(2)}`,
      };
    case 'efi':
      return {
        levels: [0],
        lines: [{ a: I.efi, col: a2 }],
        label: `Elder Force Index (13) · ${fv(I.efi[k])}`,
      };
    case 'cko':
      return {
        levels: [0],
        lines: [{ a: I.cko, col: a2 }],
        label: `Chaikin Osc (3,10) · ${fv(I.cko[k])}`,
      };
    case 'zscore':
      return {
        levels: [-2, -1, 0, 1, 2],
        lines: [{ a: I.zscore, col: a2 }],
        label: `Z-Score (20) · ${I.zscore[k] >= 0 ? '+' : ''}${I.zscore[k].toFixed(2)}σ`,
      };
    case 'chg':
      return {
        levels: [0],
        bars: I.chg,
        barCol: (i) => col(I.chg[i]),
        lines: [],
        label: `Change · ${I.chg[k].toFixed(2)}%`,
      };
    case 'gap':
      return {
        levels: [0],
        bars: I.gap,
        barCol: (i) => col(I.gap[i]),
        lines: [],
        label: `Gap · ${I.gap[k].toFixed(2)}%`,
      };
    case 'deliv': {
      if (!c.some((x) => Number.isFinite(x.dp))) return null;
      const dv = c.map((x) => (Number.isFinite(x.dp) ? (x.dp as number) : NaN));
      const ok = dv.filter(Number.isFinite);
      const av = ok.reduce((a, b) => a + b, 0) / ok.length;
      return {
        fixed: [0, 100],
        levels: [30, 60],
        bars: dv,
        barCol: (i) => (c[i].c >= c[i].o ? up : dn),
        lines: [],
        label: `Delivery % · ${Number.isFinite(dv[k]) ? dv[k].toFixed(1) : '—'} · avg ${av.toFixed(1)}`,
      };
    }
    case 'trades': {
      if (!c.some((x) => (x.tr || 0) > 0)) return null;
      return {
        levels: [],
        bars: c.map((x) => x.tr || 0),
        barCol: (i) => (c[i].c >= c[i].o ? up : dn),
        lines: [],
        zeroMin: true,
        label: `Trades · ${fv(c[k].tr || 0)}`,
      };
    }
  }
  return null;
}
