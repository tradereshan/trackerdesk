import {
  AnalyzeResult,
  BrokerProfile,
  Candle,
  CandlePatternGroupId,
  EvalResult,
  ExtraStats,
  LevelVirtualTradePlan,
  MajorLevelAnalysisResult,
  MajorLevelLiquidityState,
  MajorVolLevel,
  Pattern,
  PatternCategory,
  SessionDef,
  SmcData,
  Swing,
  SymbolSource,
} from '../types';
import { atrArr, boll, emaArr, rsiArr } from './indicators';
import { clamp, fp, timeParts } from './format';
import {
  computePositionMetrics,
  getDefaultBrokerById,
  inferBrokerAssetCategory,
  readActiveBrokerId,
  readBrokerProfiles,
} from './brokerConfig';
import { detectAssetCurrency } from '../services/liveQuote';

export const DEF: Record<string, { s: string; w: number; dir: number; k: string; d: string }> = {
  'Bullish Engulfing': { s: 'ENG', w: 8, dir: 1, k: 'rev', d: 'Bull body fully engulfs the prior bear body' },
  'Bearish Engulfing': { s: 'ENG', w: 8, dir: -1, k: 'rev', d: 'Bear body fully engulfs the prior bull body' },
  'Morning Star': { s: 'MS', w: 9, dir: 1, k: 'rev', d: 'Bear, small star, bull closing past the first midpoint' },
  'Morning Doji Star': { s: 'MDS', w: 9, dir: 1, k: 'rev', d: 'Morning star where the middle candle is a doji' },
  'Evening Star': { s: 'ES', w: 9, dir: -1, k: 'rev', d: 'Bull, small star, bear closing past the first midpoint' },
  'Evening Doji Star': { s: 'EDS', w: 9, dir: -1, k: 'rev', d: 'Evening star where the middle candle is a doji' },
  'Three White Soldiers': { s: '3WS', w: 8, dir: 1, k: 'rev', d: 'Three strong bull candles, each closing higher' },
  'Three Black Crows': { s: '3BC', w: 8, dir: -1, k: 'rev', d: 'Three strong bear candles, each closing lower' },
  'Three Outside Up': { s: '3OU', w: 7, dir: 1, k: 'rev', d: 'Bullish engulfing confirmed by a higher close' },
  'Three Outside Down': { s: '3OD', w: 7, dir: -1, k: 'rev', d: 'Bearish engulfing confirmed by a lower close' },
  'Three Inside Up': { s: '3IU', w: 7, dir: 1, k: 'rev', d: 'Bullish harami confirmed by a close above the first open' },
  'Three Inside Down': { s: '3ID', w: 7, dir: -1, k: 'rev', d: 'Bearish harami confirmed by a close below the first open' },
  'Piercing Line': { s: 'PL', w: 6, dir: 1, k: 'rev', d: 'Bull candle closes above the midpoint of a prior bear' },
  'Dark Cloud Cover': { s: 'DCC', w: 6, dir: -1, k: 'rev', d: 'Bear candle closes below the midpoint of a prior bull' },
  Hammer: { s: 'HAM', w: 6, dir: 1, k: 'rev', d: 'Long lower wick after a downtrend' },
  'Hanging Man': { s: 'HM', w: 6, dir: -1, k: 'rev', d: 'Hammer shape after an uptrend' },
  'Inverted Hammer': { s: 'IH', w: 5, dir: 1, k: 'rev', d: 'Long upper wick after a downtrend' },
  'Shooting Star': { s: 'SS', w: 6, dir: -1, k: 'rev', d: 'Long upper wick after an uptrend' },
  'Bullish Harami': { s: 'HAR', w: 5, dir: 1, k: 'rev', d: 'Small bull body inside a large bear body' },
  'Bearish Harami': { s: 'HAR', w: 5, dir: -1, k: 'rev', d: 'Small bear body inside a large bull body' },
  'Tweezer Bottom': { s: 'TWB', w: 5, dir: 1, k: 'rev', d: 'Two candles sharing the same low, bear then bull' },
  'Tweezer Top': { s: 'TWT', w: 5, dir: -1, k: 'rev', d: 'Two candles sharing the same high, bull then bear' },
  'Dragonfly Doji': { s: 'DRG', w: 5, dir: 1, k: 'rev', d: 'Doji with a long lower wick' },
  'Gravestone Doji': { s: 'GRV', w: 5, dir: -1, k: 'rev', d: 'Doji with a long upper wick' },
  'Bullish Marubozu': { s: 'MAR', w: 5, dir: 1, k: 'cont', d: 'Large bull body, almost no wicks' },
  'Bearish Marubozu': { s: 'MAR', w: 5, dir: -1, k: 'cont', d: 'Large bear body, almost no wicks' },
  Doji: { s: 'DOJ', w: 3, dir: 0, k: 'neu', d: 'Open ≈ close — indecision' },
  'Long-Legged Doji': { s: 'LLD', w: 3, dir: 0, k: 'neu', d: 'Doji with long wicks both sides' },
  'Spinning Top': { s: 'SPN', w: 2, dir: 0, k: 'neu', d: 'Small body, wicks both sides' },
  'Double Bottom (W)': { s: 'W', w: 7, dir: 1, k: 'rev', d: 'Two swing lows at the same level, neckline broken upward' },
  'Double Top (M)': { s: 'M', w: 7, dir: -1, k: 'rev', d: 'Two swing highs at the same level, neckline broken downward' },
  'Head and Shoulders': { s: 'H&S', w: 8, dir: -1, k: 'rev', d: 'Three peaks, middle highest; neckline broken downward' },
  'Inverse Head and Shoulders': { s: 'iH&S', w: 8, dir: 1, k: 'rev', d: 'Three troughs, middle lowest; neckline broken upward' },
  'Cup and Handle': { s: 'C&H', w: 8, dir: 1, k: 'cont', d: 'Rounded base with a shallow pullback, then breakout above the rim' },
  'Bull Flag': { s: 'BF', w: 6, dir: 1, k: 'cont', d: 'Strong rise, tight counter-trend pause, breakout upward' },
  'Bear Flag': { s: 'BeF', w: 6, dir: -1, k: 'cont', d: 'Strong drop, tight counter-trend bounce, breakdown downward' },
  'Bull Compression Breakout': { s: 'CB', w: 6, dir: 1, k: 'cont', d: 'Range contraction, then a large bullish breakout candle' },
  'Bear Compression Breakout': { s: 'CB', w: 6, dir: -1, k: 'cont', d: 'Range contraction, then a large bearish breakout candle' },
  'Ascending Triangle Breakout': {
    s: 'AT',
    w: 7,
    dir: 1,
    k: 'cont',
    d: 'Repeated highs near flat resistance with rising swing lows; confirmed on a close above resistance',
  },
  'Descending Triangle Breakdown': {
    s: 'DT',
    w: 7,
    dir: -1,
    k: 'cont',
    d: 'Repeated lows near flat support with falling swing highs; confirmed on a close below support',
  },
  'Symmetrical Triangle Breakout': {
    s: 'ST',
    w: 6,
    dir: 1,
    k: 'cont',
    d: 'Lower swing highs and higher swing lows; bullish direction only after an upside close-break',
  },
  'Symmetrical Triangle Breakdown': {
    s: 'ST',
    w: 6,
    dir: -1,
    k: 'cont',
    d: 'Lower swing highs and higher swing lows; bearish direction only after a downside close-break',
  },
  'Range Breakout': { s: 'RB', w: 7, dir: 1, k: 'cont', d: 'Close above a multi-bar range after contraction, with volume confirmation when available' },
  'Range Breakdown': { s: 'RB', w: 7, dir: -1, k: 'cont', d: 'Close below a multi-bar range after contraction, with volume confirmation when available' },
  'Darvas Box Breakout': {
    s: 'DB',
    w: 7,
    dir: 1,
    k: 'cont',
    d: 'Price contained beneath a confirmed box top and above its floor before a close above the top',
  },
  'Darvas Box Breakdown': {
    s: 'DB',
    w: 7,
    dir: -1,
    k: 'cont',
    d: 'Price contained beneath a confirmed box top and above its floor before a close below the floor',
  },
  'Rising Trendline Break': { s: 'TL', w: 6, dir: -1, k: 'rev', d: 'Close below a line through rising confirmed swing lows' },
  'Falling Trendline Break': { s: 'TL', w: 6, dir: 1, k: 'rev', d: 'Close above a line through falling confirmed swing highs' },
  'Channel Breakout': { s: 'CH', w: 6, dir: 1, k: 'cont', d: 'Close above a confirmed parallel swing channel' },
  'Channel Breakdown': { s: 'CH', w: 6, dir: -1, k: 'cont', d: 'Close below a confirmed parallel swing channel' },
  'Bullish ABCD Completion': { s: 'ABCD', w: 7, dir: 1, k: 'rev', d: 'AB and CD legs are similar in size with an allowed C retracement; D turns upward' },
  'Bearish ABCD Completion': { s: 'ABCD', w: 7, dir: -1, k: 'rev', d: 'AB and CD legs are similar in size with an allowed C retracement; D turns downward' },
  'Buying Exhaustion': { s: 'EX', w: 6, dir: -1, k: 'rev', d: 'Climax after a strong rise: huge range, long upper wick, volume spike' },
  'Selling Exhaustion': { s: 'EX', w: 6, dir: 1, k: 'rev', d: 'Climax after a strong drop: huge range, long lower wick, volume spike' },
  'Bearish Divergence (price up, volume down)': { s: 'DIV', w: 6, dir: -1, k: 'rev', d: 'New 10-candle high on shrinking volume: the rally is losing buyers' },
  'Bullish Divergence (price down, volume down)': { s: 'DIV', w: 6, dir: 1, k: 'rev', d: 'New 10-candle low on shrinking volume: the sell-off is losing sellers' },
};

export const PATTERN_CATEGORIES: { id: PatternCategory; label: string }[] = [
  { id: 'candlestick', label: 'Candlestick formations' },
  { id: 'reversal', label: 'Reversal structures' },
  { id: 'continuation', label: 'Continuation patterns' },
  { id: 'breakout', label: 'Breakouts & range breaks' },
  { id: 'trendline', label: 'Trendlines & channels' },
  { id: 'harmonic', label: 'Harmonic / ABCD' },
  { id: 'volume', label: 'Volume / exhaustion' },
];

export function patternCategory(p: Pick<Pattern, 'name' | 'k'>): PatternCategory {
  const n = String(p.name || '');
  if (/ABCD|Fibonacci|Harmonic/i.test(n)) return 'harmonic';
  if (/trendline|channel/i.test(n)) return 'trendline';
  if (/breakout|breakdown|range|Darvas|compression/i.test(n)) return 'breakout';
  if (/divergence|exhaustion|volume/i.test(n)) return 'volume';
  if (
    /doji|hammer|hanging man|shooting star|marubozu|spinning top|engulfing|harami|piercing line|dark cloud|tweezer|star|soldiers|crows|inside up|inside down|outside up|outside down/i.test(
      n
    )
  ) {
    return 'candlestick';
  }
  if (p.k === 'rev') return 'reversal';
  return 'continuation';
}

export const CANDLE_PATTERN_GROUPS: {
  id: CandlePatternGroupId;
  label: string;
  hint: string;
}[] = [
  { id: 'doji', label: 'Doji', hint: 'Doji, Long-Legged, Dragonfly, Gravestone' },
  { id: 'hammer', label: 'Hammer', hint: 'Hammer, Inv. Hammer, Hanging Man, Shooting Star' },
  { id: 'engulfing', label: 'Engulfing', hint: 'Bullish / Bearish Engulfing, 3 Outside' },
  { id: 'harami', label: 'Harami', hint: 'Bullish / Bearish Harami, 3 Inside' },
  { id: 'star', label: 'Morning / Evening Star', hint: 'Morning Star, Evening Star, Doji Stars' },
  { id: 'marubozu', label: 'Marubozu', hint: 'Bullish / Bearish Marubozu' },
  { id: 'otherCandle', label: 'Other Candles', hint: 'Piercing, Dark Cloud, Tweezer, Spinning Top' },
  { id: 'structure', label: 'Chart Structures', hint: 'Breakouts, W/M, H&S, Trendlines, ABCD' },
];

export function candlePatternGroup(name: string): CandlePatternGroupId {
  if (/Doji Star/i.test(name)) return 'star';
  if (/Doji/i.test(name)) return 'doji';
  if (/Hammer|Hanging Man|Shooting Star/i.test(name)) return 'hammer';
  if (/Engulfing|Three Outside/i.test(name)) return 'engulfing';
  if (/Harami|Three Inside/i.test(name)) return 'harami';
  if (/Morning Star|Evening Star/i.test(name)) return 'star';
  if (/Marubozu/i.test(name)) return 'marubozu';
  if (
    /Piercing Line|Dark Cloud Cover|Tweezer|Spinning Top|Three White Soldiers|Three Black Crows/i.test(
      name
    )
  ) {
    return 'otherCandle';
  }
  return 'structure';
}

const OVERLAY_LABELS: Record<string, string> = {
  Doji: 'Doji',
  'Long-Legged Doji': 'Long Doji',
  'Dragonfly Doji': 'Dragonfly Doji',
  'Gravestone Doji': 'Gravestone Doji',
  Hammer: 'Hammer',
  'Inverted Hammer': 'Inv Hammer',
  'Hanging Man': 'Hanging Man',
  'Shooting Star': 'Shooting Star',
  'Bullish Engulfing': 'Bull Engulfing',
  'Bearish Engulfing': 'Bear Engulfing',
  'Three Outside Up': '3 Outside Up',
  'Three Outside Down': '3 Outside Dn',
  'Bullish Harami': 'Bull Harami',
  'Bearish Harami': 'Bear Harami',
  'Three Inside Up': '3 Inside Up',
  'Three Inside Down': '3 Inside Dn',
  'Morning Star': 'Morning Star',
  'Morning Doji Star': 'Morning Doji',
  'Evening Star': 'Evening Star',
  'Evening Doji Star': 'Evening Doji',
  'Bullish Marubozu': 'Bull Marubozu',
  'Bearish Marubozu': 'Bear Marubozu',
  'Piercing Line': 'Piercing',
  'Dark Cloud Cover': 'Dark Cloud',
  'Tweezer Bottom': 'Tweezer Bot',
  'Tweezer Top': 'Tweezer Top',
  'Three White Soldiers': '3 Soldiers',
  'Three Black Crows': '3 Crows',
  'Spinning Top': 'Spinning Top',
};

export function candleOverlayLabel(name: string): string {
  return OVERLAY_LABELS[name] || DEF[name]?.s || name;
}

export function analyze(c: Candle[]): AnalyzeResult {
  const n = c.length,
    closes = c.map((x) => x.c);
  const atr = atrArr(c),
    rsi = rsiArr(c),
    e20 = emaArr(closes, 20),
    e50 = emaArr(closes, 50);
  const patterns: Pattern[] = [],
    best = new Map<number, Pattern>(),
    byIdx = new Map<number, Pattern[]>();
  const out: AnalyzeResult = {
    patterns,
    best,
    byIdx,
    atr,
    rsi,
    e20,
    e50,
    swings: [],
    swH: new Array(n).fill(null),
    swL: new Array(n).fill(null),
    br: new Array(n).fill(0),
    avgBr: new Array(n).fill(0),
  };
  if (n < 20) return out;

  const brArr = c.map((x) => {
    const r = x.h - x.l;
    return r > 0 ? Math.abs(x.c - x.o) / r : 0;
  });
  const avgBrArr = brArr.map((_, i) => {
    let s = 0,
      k = 0;
    for (let j = Math.max(0, i - 14); j < i; j++) {
      s += brArr[j];
      k++;
    }
    return k ? s / k : brArr[i];
  });
  out.br = brArr;
  out.avgBr = avgBrArr;

  const SW = 3,
    swH: (Swing | null)[] = new Array(n).fill(null),
    swL: (Swing | null)[] = new Array(n).fill(null),
    swings: Swing[] = [];
  for (let i = SW; i < n - SW; i++) {
    let hi = true,
      lo = true;
    for (let j = i - SW; j <= i + SW; j++) {
      if (j === i) continue;
      const late = j > i;
      if (c[j].h > c[i].h || (c[j].h === c[i].h && !late)) hi = false;
      if (c[j].l < c[i].l || (c[j].l === c[i].l && !late)) lo = false;
    }
    if (hi) {
      const o: Swing = { i, type: 'H', p: c[i].h };
      swH[i] = o;
      swings.push(o);
    }
    if (lo) {
      const o: Swing = { i, type: 'L', p: c[i].l };
      swL[i] = o;
      swings.push(o);
    }
  }

  let lastH: Swing | null = null,
    lastL: Swing | null = null;
  for (const s of swings) {
    if (s.type === 'H') {
      s.lab = lastH ? (s.p > lastH.p ? 'HH' : 'LH') : 'H';
      lastH = s;
    } else {
      s.lab = lastL ? (s.p > lastL.p ? 'HL' : 'LL') : 'L';
      lastL = s;
    }
  }
  out.swH = swH;
  out.swL = swL;
  out.swings = swings;

  const swingNear = (i: number, type: 'H' | 'L') => {
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
      const s = type === 'H' ? swH[j] : swL[j];
      if (s) return s.lab || null;
    }
    return null;
  };

  const isLong = (i: number) => brArr[i] >= Math.max(0.5, avgBrArr[i]);
  const isSmall = (i: number) => brArr[i] <= Math.min(0.35, 0.6 * avgBrArr[i]);
  const body = (i: number) => Math.abs(c[i].c - c[i].o),
    rng = (i: number) => c[i].h - c[i].l;
  const bull = (i: number) => c[i].c > c[i].o,
    bear = (i: number) => c[i].c < c[i].o;
  const top = (i: number) => Math.max(c[i].o, c[i].c),
    bot = (i: number) => Math.min(c[i].o, c[i].c);
  const upS = (i: number) => c[i].h - top(i),
    loS = (i: number) => bot(i) - c[i].l;
  const vp = [0];
  for (let i = 0; i < n; i++) vp.push(vp[i] + c[i].v);
  const vavg = (i: number) => {
    const a = Math.max(0, i - 20);
    return i > a ? (vp[i] - vp[a]) / (i - a) : c[i].v || 1;
  };
  const avgBody = (i: number) => {
    let s = 0,
      k = 0;
    for (let j = Math.max(0, i - 10); j < i; j++) {
      s += body(j);
      k++;
    }
    return k ? s / k : body(i);
  };
  const trendBefore = (s: number) => {
    if (s < 7) return 0;
    const d = (c[s - 1].c - c[s - 6].c) / (atr[s] || 1);
    return d > 1.2 ? 1 : d < -1.2 ? -1 : 0;
  };

  const add = (name: string, s: number, i: number) => {
    const D = DEF[name];
    if (!D) return;
    const dir = D.dir,
      tr = trendBefore(s);
    let tm = 1;
    if (D.k === 'rev') tm = dir * tr === -1 ? 1.15 : dir * tr === 1 ? 0.7 : 0.9;
    else if (D.k === 'cont') tm = dir * tr === 1 ? 1.1 : dir * tr === -1 ? 0.85 : 1;
    let hi = -1e18,
      lo = 1e18,
      sr = 0;
    for (let j = s; j <= i; j++) {
      hi = Math.max(hi, c[j].h);
      lo = Math.min(lo, c[j].l);
      sr += rng(j);
    }
    const k = i - s + 1,
      size = sr / k / (atr[i] || 1),
      sizeM = clamp(0.8 + 0.25 * (size - 1), 0.8, 1.2);
    const vS = c[i].v / (vavg(i) || 1),
      volM = clamp(1 + 0.5 * (vS - 1), 0.8, 1.25);
    let h50 = -1e18,
      l50 = 1e18;
    for (let j = Math.max(0, s - 50); j < s; j++) {
      h50 = Math.max(h50, c[j].h);
      l50 = Math.min(l50, c[j].l);
    }
    let locM = 1,
      loc = '';
    if (dir > 0 && lo <= l50 + 0.5 * atr[i]) {
      locM = 1.15;
      loc = 'support';
    } else if (dir < 0 && hi >= h50 - 0.5 * atr[i]) {
      locM = 1.15;
      loc = 'resistance';
    } else if (dir === 0 && (lo <= l50 + 0.5 * atr[i] || hi >= h50 - 0.5 * atr[i])) locM = 1.05;
    const r = rsi[i];
    let rM = 1;
    if (dir > 0) rM = r < 35 ? 1.1 : r > 70 ? 0.9 : 1;
    else if (dir < 0) rM = r > 65 ? 1.1 : r < 30 ? 0.9 : 1;
    const bodyM = clamp(0.85 + 0.15 * (brArr[i] / (avgBrArr[i] || 0.5) - 1), 0.85, 1.15);
    let swM = 1,
      swTag = '';
    const lH = swingNear(i, 'H'),
      lL = swingNear(i, 'L');
    if (dir > 0 && lL) {
      swM = lL === 'LL' ? 1.25 : 1.15;
      swTag = 'at ' + lL;
    } else if (dir < 0 && lH) {
      swM = lH === 'HH' ? 1.25 : 1.15;
      swTag = 'at ' + lH;
    } else if (dir === 0 && (lH || lL)) {
      const lab = lH || lL;
      const ext = lab === 'HH' || lab === 'LL';
      swM = ext ? 1.3 : 1.2;
      swTag = 'doji at ' + lab;
    }
    const score = clamp(Math.round(D.w * 10 * tm * sizeM * volM * locM * rM * bodyM * swM), 1, 100);
    patterns.push({
      name,
      short: D.s,
      dir,
      w: D.w,
      k: D.k,
      s,
      i,
      score,
      why: {
        tr,
        size: +size.toFixed(2),
        vr: +vS.toFixed(2),
        loc,
        rsi: Math.round(r),
        br: Math.round(brArr[i] * 100),
        abr: Math.round(avgBrArr[i] * 100),
        bm: +bodyM.toFixed(2),
        sw: swTag,
      },
    });
  };

  for (let i = 15; i < n; i++) {
    const a = atr[i],
      ab = avgBody(i) || a * 0.5,
      R = rng(i),
      B = body(i),
      up = upS(i),
      lw = loS(i),
      t = trendBefore(i);
    if (R > 0 && R >= 0.6 * a) {
      const br = brArr[i];
      if (br <= 0.1) {
        if (lw >= 0.65 * R && up <= 0.1 * R) add('Dragonfly Doji', i, i);
        else if (up >= 0.65 * R && lw <= 0.1 * R) add('Gravestone Doji', i, i);
        else add(lw > 0.3 * R && up > 0.3 * R ? 'Long-Legged Doji' : 'Doji', i, i);
      } else if (br <= 0.35 && lw >= 2 * B && up <= 0.15 * R) {
        if (t < 0) add('Hammer', i, i);
        else if (t > 0) add('Hanging Man', i, i);
      } else if (br <= 0.35 && up >= 2 * B && lw <= 0.15 * R) {
        if (t < 0) add('Inverted Hammer', i, i);
        else if (t > 0) add('Shooting Star', i, i);
      } else if (isLong(i) && br >= 0.9 && R >= 1.2 * a) {
        add(bull(i) ? 'Bullish Marubozu' : 'Bearish Marubozu', i, i);
      } else if (br <= 0.5 * avgBrArr[i] && up >= 0.25 * R && lw >= 0.25 * R) {
        add('Spinning Top', i, i);
      }
    }
    const p = i - 1,
      A = body(p);
    if (bear(p) && bull(i) && c[i].o <= c[p].c && c[i].c >= c[p].o && B > A && A >= 0.4 * ab && isLong(i)) add('Bullish Engulfing', p, i);
    if (bull(p) && bear(i) && c[i].o >= c[p].c && c[i].c <= c[p].o && B > A && A >= 0.4 * ab && isLong(i)) add('Bearish Engulfing', p, i);
    if (isLong(p) && isSmall(i) && B <= 0.5 * A && top(i) <= top(p) && bot(i) >= bot(p)) {
      if (bear(p) && bull(i)) add('Bullish Harami', p, i);
      else if (bull(p) && bear(i)) add('Bearish Harami', p, i);
    }
    if (bear(p) && bull(i) && isLong(p) && isLong(i) && c[i].o < c[p].c && c[i].c > (c[p].o + c[p].c) / 2 && c[i].c < c[p].o)
      add('Piercing Line', p, i);
    if (bull(p) && bear(i) && isLong(p) && isLong(i) && c[i].o > c[p].c && c[i].c < (c[p].o + c[p].c) / 2 && c[i].c > c[p].o)
      add('Dark Cloud Cover', p, i);
    if (A >= 0.4 * ab && B >= 0.4 * ab) {
      const tol = 0.1 * a;
      if (bear(p) && bull(i) && Math.abs(c[p].l - c[i].l) <= tol) add('Tweezer Bottom', p, i);
      if (bull(p) && bear(i) && Math.abs(c[p].h - c[i].h) <= tol) add('Tweezer Top', p, i);
    }
    const x = i - 2,
      y = i - 1;
    if (bear(x) && isLong(x) && isSmall(y) && top(y) <= c[x].c + 0.15 * a && bull(i) && isLong(i) && c[i].c > (c[x].o + c[x].c) / 2) {
      add(body(y) <= 0.1 * rng(y) ? 'Morning Doji Star' : 'Morning Star', x, i);
    }
    if (bull(x) && isLong(x) && isSmall(y) && bot(y) >= c[x].c - 0.15 * a && bear(i) && isLong(i) && c[i].c < (c[x].o + c[x].c) / 2) {
      add(body(y) <= 0.1 * rng(y) ? 'Evening Doji Star' : 'Evening Star', x, i);
    }
    if (
      bull(x) &&
      bull(y) &&
      bull(i) &&
      c[y].c > c[x].c &&
      c[i].c > c[y].c &&
      c[y].o >= c[x].o &&
      c[y].o <= c[x].c &&
      c[i].o >= c[y].o &&
      c[i].o <= c[y].c &&
      isLong(x) &&
      isLong(y) &&
      isLong(i) &&
      upS(x) <= 0.3 * body(x) &&
      upS(y) <= 0.3 * body(y) &&
      up <= 0.3 * B
    ) {
      add('Three White Soldiers', x, i);
    }
    if (
      bear(x) &&
      bear(y) &&
      bear(i) &&
      c[y].c < c[x].c &&
      c[i].c < c[y].c &&
      c[y].o <= c[x].o &&
      c[y].o >= c[x].c &&
      c[i].o <= c[y].o &&
      c[i].o >= c[y].c &&
      isLong(x) &&
      isLong(y) &&
      isLong(i) &&
      loS(x) <= 0.3 * body(x) &&
      loS(y) <= 0.3 * body(y) &&
      lw <= 0.3 * B
    ) {
      add('Three Black Crows', x, i);
    }
    if (bear(x) && isLong(x) && bull(y) && top(y) <= top(x) && bot(y) >= bot(x) && body(y) <= 0.6 * body(x) && bull(i) && c[i].c > c[x].o)
      add('Three Inside Up', x, i);
    if (bull(x) && isLong(x) && bear(y) && top(y) <= top(x) && bot(y) >= bot(x) && body(y) <= 0.6 * body(x) && bear(i) && c[i].c < c[x].o)
      add('Three Inside Down', x, i);
    if (bear(x) && bull(y) && c[y].o <= c[x].c && c[y].c >= c[x].o && body(y) > body(x) && body(x) >= 0.4 * ab && bull(i) && c[i].c > c[y].c)
      add('Three Outside Up', x, i);
    if (bull(x) && bear(y) && c[y].o >= c[x].c && c[y].c <= c[x].o && body(y) > body(x) && body(x) >= 0.4 * ab && bear(i) && c[i].c < c[y].c)
      add('Three Outside Down', x, i);
  }

  /* ---- chart-structure patterns (multi-candle) ---- */
  const sH = swings.filter((s) => s.type === 'H'),
    sL = swings.filter((s) => s.type === 'L');
  const recent = (arr: Swing[], upto: number, k: number) => arr.filter((s) => s.i <= upto).slice(-k);

  for (let i = 30; i < n; i++) {
    const a = atr[i];
    if (!(a > 0)) continue;
    const cl = c[i].c,
      pc = c[i - 1].c;

    // Double Bottom (W) & Double Top (M)
    const L2 = recent(sL, i - 4, 2);
    if (L2.length === 2) {
      const [p1, p2] = L2;
      if (i - p2.i <= 30 && p1.i >= i - 45 && Math.abs(p1.p - p2.p) <= 0.5 * a) {
        let neck = -1e18;
        for (let j = p1.i; j <= p2.i; j++) neck = Math.max(neck, c[j].h);
        if (cl > neck && pc <= neck && bull(i)) add('Double Bottom (W)', p1.i, i);
      }
    }
    const H2 = recent(sH, i - 4, 2);
    if (H2.length === 2) {
      const [p1, p2] = H2;
      if (i - p2.i <= 30 && p1.i >= i - 45 && Math.abs(p1.p - p2.p) <= 0.5 * a) {
        let neck = 1e18;
        for (let j = p1.i; j <= p2.i; j++) neck = Math.min(neck, c[j].l);
        if (cl < neck && pc >= neck && bear(i)) add('Double Top (M)', p1.i, i);
      }
    }

    // Head and Shoulders / Inverse
    const H3 = recent(sH, i - 4, 3);
    if (H3.length === 3) {
      const [h1, h2, h3] = H3;
      if (i - h3.i <= 30 && h1.i >= i - 60 && h2.p > h1.p && h2.p > h3.p && Math.abs(h1.p - h3.p) <= a) {
        let t1 = 1e18,
          t2 = 1e18;
        for (let j = h1.i; j <= h2.i; j++) t1 = Math.min(t1, c[j].l);
        for (let j = h2.i; j <= h3.i; j++) t2 = Math.min(t2, c[j].l);
        const neck = (t1 + t2) / 2;
        if (cl < neck && pc >= neck && bear(i)) add('Head and Shoulders', h1.i, i);
      }
    }
    const L3 = recent(sL, i - 4, 3);
    if (L3.length === 3) {
      const [l1, l2, l3] = L3;
      if (i - l3.i <= 30 && l1.i >= i - 60 && l2.p < l1.p && l2.p < l3.p && Math.abs(l1.p - l3.p) <= a) {
        let t1 = -1e18,
          t2 = -1e18;
        for (let j = l1.i; j <= l2.i; j++) t1 = Math.max(t1, c[j].h);
        for (let j = l2.i; j <= l3.i; j++) t2 = Math.max(t2, c[j].h);
        const neck = (t1 + t2) / 2;
        if (cl > neck && pc <= neck && bull(i)) add('Inverse Head and Shoulders', l1.i, i);
      }
    }

    // Cup and Handle
    if (i >= 70) {
      let r = -1,
        R = -1e18;
      for (let j = i - 60; j <= i - 15; j++) {
        if (c[j].h > R) {
          R = c[j].h;
          r = j;
        }
      }
      let cLo = 1e18,
        ct = -1;
      for (let j = r + 8; j <= i - 10; j++) {
        if (c[j].l < cLo) {
          cLo = c[j].l;
          ct = j;
        }
      }
      const depth = R - cLo;
      if (ct > 0 && depth >= 3 * a && depth <= 20 * a) {
        let hLo = 1e18;
        for (let j = i - 9; j <= i - 1; j++) hLo = Math.min(hLo, c[j].l);
        if (hLo >= cLo + 0.5 * depth && cl > R && pc <= R && bull(i)) add('Cup and Handle', r, i);
      }
    }

    // Bull / Bear Flag
    {
      const p0 = i - 18,
        pole = c[i - 8].c - c[p0].c;
      let hiC = -1e18,
        loC = 1e18;
      for (let j = i - 8; j <= i - 1; j++) {
        hiC = Math.max(hiC, c[j].h);
        loC = Math.min(loC, c[j].l);
      }
      const cr = hiC - loC;
      if (pole >= 3 * a && cr <= 0.5 * pole && cl > hiC && pc <= hiC && bull(i)) add('Bull Flag', p0, i);
      if (pole <= -3 * a && cr <= -0.5 * pole && cl < loC && pc >= loC && bear(i)) add('Bear Flag', p0, i);
    }

    // Compression Breakout
    {
      let ra = 0,
        rp = 0,
        cap = -1e18,
        floor = 1e18;
      for (let j = i - 7; j <= i - 2; j++) {
        ra += rng(j);
        cap = Math.max(cap, c[j].h);
        floor = Math.min(floor, c[j].l);
      }
      ra /= 6;
      for (let j = i - 27; j <= i - 8; j++) rp += rng(j);
      rp /= 20;
      if (rp > 0 && ra <= 0.5 * rp && rng(i) >= 1.5 * ra && isLong(i)) {
        if (bull(i) && cl > cap && pc <= cap) add('Bull Compression Breakout', i - 7, i);
        if (bear(i) && cl < floor && pc >= floor) add('Bear Compression Breakout', i - 7, i);
      }
    }

    // Triangle patterns
    {
      const hs = recent(sH, i - 1, 3).filter((x) => x.i >= i - 45),
        ls = recent(sL, i - 1, 3).filter((x) => x.i >= i - 45);
      if (hs.length === 3 && ls.length === 3) {
        const [h1, h2, h3] = hs,
          [l1, l2, l3] = ls;
        const span = i - Math.min(h1.i, l1.i),
          tol = Math.max(0.18 * a, 0.001 * c[i].c);
        if (span >= 12 && span <= 45 && h1.i < h2.i && h2.i < h3.i && l1.i < l2.i && l2.i < l3.i) {
          const flatHigh = Math.max(h1.p, h2.p, h3.p) - Math.min(h1.p, h2.p, h3.p) <= tol;
          const flatLow = Math.max(l1.p, l2.p, l3.p) - Math.min(l1.p, l2.p, l3.p) <= tol;
          const risingLows = l3.p - l1.p >= 0.35 * a && l2.p >= l1.p - 0.15 * a && l3.p >= l2.p - 0.15 * a;
          const fallingHighs = h1.p - h3.p >= 0.35 * a && h2.p <= h1.p + 0.15 * a && h3.p <= h2.p + 0.15 * a;
          const contracting = h1.p - l1.p > h3.p - l3.p + 0.2 * a;
          const resistance = (h1.p + h2.p + h3.p) / 3,
            support = (l1.p + l2.p + l3.p) / 3;
          if (flatHigh && risingLows && cl > resistance + 0.05 * a && pc <= resistance + 0.05 * a && bull(i))
            add('Ascending Triangle Breakout', Math.min(h1.i, l1.i), i);
          if (flatLow && fallingHighs && cl < support - 0.05 * a && pc >= support - 0.05 * a && bear(i))
            add('Descending Triangle Breakdown', Math.min(h1.i, l1.i), i);
          if (fallingHighs && risingLows && contracting) {
            if (cl > h3.p + 0.05 * a && pc <= h3.p + 0.05 * a && bull(i)) add('Symmetrical Triangle Breakout', Math.min(h1.i, l1.i), i);
            if (cl < l3.p - 0.05 * a && pc >= l3.p - 0.05 * a && bear(i)) add('Symmetrical Triangle Breakdown', Math.min(h1.i, l1.i), i);
          }
        }
      }
    }

    // Horizontal Range Breakout
    {
      const start = i - 20;
      let hi = -1e18,
        lo = 1e18,
        vol = 0,
        base = 0;
      for (let j = start; j < i; j++) {
        hi = Math.max(hi, c[j].h);
        lo = Math.min(lo, c[j].l);
        vol += c[j].v;
      }
      for (let j = Math.max(0, start - 20); j < start; j++) base += rng(j);
      const width = hi - lo,
        avgRange = base / Math.max(1, Math.min(20, start));
      const vRatio = c[i].v / (vol / 20 || 1);
      if (width <= 8 * a && avgRange > 0 && width <= 12 * avgRange && rng(i) >= 0.6 * a) {
        if (cl > hi && pc <= hi && bull(i) && vRatio >= 1.1) add('Range Breakout', start, i);
        if (cl < lo && pc >= lo && bear(i) && vRatio >= 1.1) add('Range Breakdown', start, i);
      }
    }

    // Darvas Box
    {
      const hs = recent(sH, i - 1, 3).filter((x) => x.i >= i - 60),
        ls = recent(sL, i - 1, 3).filter((x) => x.i >= i - 60);
      if (hs.length === 3 && ls.length === 3) {
        const tol = Math.max(0.22 * a, 0.001 * c[i].c),
          topBox = hs.reduce((z, x) => z + x.p, 0) / 3,
          botBox = ls.reduce((z, x) => z + x.p, 0) / 3;
        const flatTop = Math.max(...hs.map((x) => x.p)) - Math.min(...hs.map((x) => x.p)) <= tol;
        const flatBot = Math.max(...ls.map((x) => x.p)) - Math.min(...ls.map((x) => x.p)) <= tol;
        const from = Math.min(hs[0].i, ls[0].i),
          contained = from < i - 5 && i - from <= 60 && c.slice(from + 1, i).every((x) => x.c <= topBox + tol && x.c >= botBox - tol);
        if (flatTop && flatBot && contained && topBox > botBox) {
          if (cl > topBox + 0.05 * a && pc <= topBox + 0.05 * a && bull(i)) add('Darvas Box Breakout', from, i);
          if (cl < botBox - 0.05 * a && pc >= botBox - 0.05 * a && bear(i)) add('Darvas Box Breakdown', from, i);
        }
      }
    }

    // Trendline & Channel Breaks
    {
      const ls = recent(sL, i - 1, 3).filter((x) => x.i >= i - 45),
        hs = recent(sH, i - 1, 3).filter((x) => x.i >= i - 45);
      const lineAt = (p1: Swing, p3: Swing, x: number) => p1.p + ((p3.p - p1.p) * (x - p1.i)) / (p3.i - p1.i);
      if (ls.length === 3) {
        const [a0, b0, d0] = ls;
        if (a0.i < b0.i && b0.i < d0.i && d0.p > a0.p + 0.5 * a && b0.p >= a0.p - 0.15 * a && d0.p >= b0.p - 0.15 * a) {
          const y = lineAt(a0, d0, i);
          if (pc >= lineAt(a0, d0, i - 1) && cl < y - 0.08 * a && bear(i)) add('Rising Trendline Break', a0.i, i);
        }
      }
      if (hs.length === 3) {
        const [a0, b0, d0] = hs;
        if (a0.i < b0.i && b0.i < d0.i && d0.p < a0.p - 0.5 * a && b0.p <= a0.p + 0.15 * a && d0.p <= b0.p + 0.15 * a) {
          const y = lineAt(a0, d0, i);
          if (pc <= lineAt(a0, d0, i - 1) && cl > y + 0.08 * a && bull(i)) add('Falling Trendline Break', a0.i, i);
        }
      }
      if (hs.length >= 2 && ls.length >= 2) {
        const h1 = hs[hs.length - 2],
          h2 = hs[hs.length - 1],
          l1 = ls[ls.length - 2],
          l2 = ls[ls.length - 1],
          dh = h2.i - h1.i,
          dl = l2.i - l1.i;
        if (dh > 0 && dl > 0) {
          const sh = (h2.p - h1.p) / dh,
            sl = (l2.p - l1.p) / dl,
            mid = (sh + sl) / 2,
            parallel = Math.abs(sh - sl) * Math.max(dh, dl) <= 0.3 * a;
          const width1 = h1.p - l1.p,
            width2 = h2.p - l2.p,
            stable = Math.abs(width2 - width1) <= 0.45 * Math.max(a, width1);
          if (parallel && stable && width2 > 0.5 * a) {
            const upper = h2.p + mid * (i - h2.i),
              lower = l2.p + mid * (i - l2.i);
            if (cl > upper + 0.05 * a && pc <= upper + 0.05 * a && bull(i)) add('Channel Breakout', Math.min(h1.i, l1.i), i);
            if (cl < lower - 0.05 * a && pc >= lower - 0.05 * a && bear(i)) add('Channel Breakdown', Math.min(h1.i, l1.i), i);
          }
        }
      }
    }

    // ABCD Harmonic
    {
      const piv = swings.filter((x) => x.i < i && x.i >= i - 60).slice(-4);
      if (piv.length === 4) {
        const [A0, B0, C0, D0] = piv,
          seq = A0.type + B0.type + C0.type + D0.type,
          ab = Math.abs(B0.p - A0.p),
          bc = Math.abs(B0.p - C0.p),
          ratio = ab ? bc / ab : 0;
        const near = (x: number, y: number, t: number) => Math.abs(x - y) <= t;
        if (ab > 1.2 * a && ratio >= 0.382 && ratio <= 0.886 && seq === 'LHLH' && B0.p > A0.p && C0.p < B0.p) {
          const target = C0.p + ab,
            prior = c[i - 1].c;
          if (cl >= target - 0.25 * a && cl <= target + 0.25 * a && bull(i) && prior < target - 0.1 * a && near(target, D0.p, 0.9 * a))
            add('Bullish ABCD Completion', A0.i, i);
        }
        if (ab > 1.2 * a && ratio >= 0.382 && ratio <= 0.886 && seq === 'HLHL' && B0.p < A0.p && C0.p > B0.p) {
          const target = C0.p - ab,
            prior = c[i - 1].c;
          if (cl >= target - 0.25 * a && cl <= target + 0.25 * a && bear(i) && prior > target + 0.1 * a && near(target, D0.p, 0.9 * a))
            add('Bearish ABCD Completion', A0.i, i);
        }
      }
    }

    // Price vs Volume Divergence
    {
      const avgV = (a0: number, b0: number) => {
        let s = 0;
        for (let j = a0; j <= b0; j++) s += c[j].v;
        return s / (b0 - a0 + 1);
      };
      const shrink = avgV(i - 4, i) <= 0.75 * avgV(i - 9, i - 5);
      const hiN = (j: number) => {
        let m = -1e18;
        for (let q = j - 10; q < j; q++) m = Math.max(m, c[q].c);
        return m;
      };
      const loN = (j: number) => {
        let m = 1e18;
        for (let q = j - 10; q < j; q++) m = Math.min(m, c[q].c);
        return m;
      };
      if (shrink) {
        if (cl > hiN(i) && !(pc > hiN(i - 1))) add('Bearish Divergence (price up, volume down)', i - 9, i);
        if (cl < loN(i) && !(pc < loN(i - 1))) add('Bullish Divergence (price down, volume down)', i - 9, i);
      }
    }

    // Buying / Selling Exhaustion
    {
      const up5 = c[i - 1].c - c[i - 6].c,
        R = rng(i),
        vr = c[i].v / (vavg(i) || 1);
      if (up5 >= 2.5 * a && R >= 2 * a && upS(i) >= 0.4 * R && vr >= 1.8 && c[i].c < (c[i].h + c[i].l) / 2) add('Buying Exhaustion', i - 5, i);
      if (up5 <= -2.5 * a && R >= 2 * a && loS(i) >= 0.4 * R && vr >= 1.8 && c[i].c > (c[i].h + c[i].l) / 2) add('Selling Exhaustion', i - 5, i);
    }
  }

  for (const p of patterns) {
    if (!byIdx.has(p.i)) byIdx.set(p.i, []);
    byIdx.get(p.i)!.push(p);
  }
  for (const [idx, arr] of byIdx) {
    arr.sort((a, b) => b.score - a.score);
    best.set(idx, arr[0]);
  }
  return out;
}

export function verdictOf(v: number): string {
  return v >= 55 ? 'Strong bullish' : v >= 20 ? 'Bullish' : v > -20 ? 'Neutral / mixed' : v > -55 ? 'Bearish' : 'Strong bearish';
}

export function evaluate(c: Candle[], res: AnalyzeResult, patternCats?: Record<PatternCategory, boolean>): EvalResult {
  const n = c.length,
    k = n - 1;
  if (n < 20) return { pat: 0, ind: 0, comp: 0, bu: 0, be: 0, rsi: 50, verdict: 'Not enough data' };
  let raw = 0,
    bu = 0,
    be = 0;
  const isSelected = (p: Pattern) => (!patternCats ? true : !!patternCats[patternCategory(p)]);
  for (const [i, items] of res.byIdx) {
    const p = items.filter(isSelected).sort((a, b) => b.score - a.score)[0];
    if (!p) continue;
    const age = k - i;
    if (age >= 12 || p.dir === 0) continue;
    const f = i === k && !c[k].closed ? 0.6 : 1;
    raw += p.dir * p.score * Math.pow(0.88, age) * f;
    if (p.dir > 0) bu++;
    else be++;
  }
  const pat = Math.round(100 * Math.tanh(raw / 140)),
    r = res.rsi[k];
  const ind = Math.round(
    40 * Math.sign(res.e20[k] - res.e50[k]) + 25 * Math.sign(c[k].c - res.e20[k]) + clamp((r - 50) * 1.5, -35, 35)
  );
  const comp = clamp(Math.round(0.7 * pat + 0.3 * ind), -100, 100);
  return { pat, ind, comp, bu, be, rsi: r, verdict: verdictOf(comp) };
}

export function smcAnalyze(c: Candle[], res: AnalyzeResult): SmcData {
  const n = c.length;
  const out: SmcData = { fvg: [], ob: [], brk: [], sweeps: [], mid: null, pos: 50, trend: 0 };
  if (n < 30) return out;
  for (let i = 2; i < n; i++) {
    if (c[i].l > c[i - 2].h) {
      const bot = c[i - 2].h,
        top = c[i].l;
      let m = false;
      for (let j = i + 1; j < n; j++) {
        if (c[j].l <= bot) {
          m = true;
          break;
        }
      }
      if (!m) out.fvg.push({ i0: i - 2, i, type: 'bull', top, bot });
    } else if (c[i].h < c[i - 2].l) {
      const top = c[i - 2].l,
        bot = c[i].h;
      let m = false;
      for (let j = i + 1; j < n; j++) {
        if (c[j].h >= top) {
          m = true;
          break;
        }
      }
      if (!m) out.fvg.push({ i0: i - 2, i, type: 'bear', top, bot });
    }
  }
  out.fvg = out.fvg.slice(-8);
  const sw = res.swings;
  let ptr = 0,
    lastH: Swing | null = null,
    prevH: Swing | null = null,
    lastL: Swing | null = null,
    prevL: Swing | null = null,
    trend = 0;
  for (let i = 1; i < n; i++) {
    while (ptr < sw.length && sw[ptr].i + 3 <= i) {
      const s = sw[ptr++];
      if (s.type === 'H') {
        prevH = lastH;
        lastH = s;
      } else {
        prevL = lastL;
        lastL = s;
      }
      if (lastH && prevH && lastL && prevL) {
        trend = lastH.p > prevH.p && lastL.p > prevL.p ? 1 : lastH.p < prevH.p && lastL.p < prevL.p ? -1 : trend;
      }
    }
    if (lastH && c[i].c > lastH.p && c[i - 1].c <= lastH.p) {
      out.brk.push({ i, p: lastH.p, dir: 1, kind: trend < 0 ? 'CHoCH' : 'BOS' });
      for (let j = i - 1; j >= Math.max(0, i - 8); j--) {
        if (c[j].c < c[j].o) {
          out.ob.push({ i: j, type: 'bull', top: c[j].h, bot: c[j].l });
          break;
        }
      }
    }
    if (lastL && c[i].c < lastL.p && c[i - 1].c >= lastL.p) {
      out.brk.push({ i, p: lastL.p, dir: -1, kind: trend > 0 ? 'CHoCH' : 'BOS' });
      for (let j = i - 1; j >= Math.max(0, i - 8); j--) {
        if (c[j].c > c[j].o) {
          out.ob.push({ i: j, type: 'bear', top: c[j].h, bot: c[j].l });
          break;
        }
      }
    }
    if (lastH && c[i].h > lastH.p && c[i].c < lastH.p) out.sweeps.push({ i, type: 'high', p: lastH.p });
    if (lastL && c[i].l < lastL.p && c[i].c > lastL.p) out.sweeps.push({ i, type: 'low', p: lastL.p });
  }
  out.brk = out.brk.slice(-10);
  out.ob = out.ob.slice(-6);
  out.sweeps = out.sweeps.slice(-10);
  out.trend = trend;
  let hi = -1e18,
    lo = 1e18;
  for (let j = Math.max(0, n - 50); j < n; j++) {
    hi = Math.max(hi, c[j].h);
    lo = Math.min(lo, c[j].l);
  }
  out.mid = (hi + lo) / 2;
  out.pos = hi > lo ? ((c[n - 1].c - lo) / (hi - lo)) * 100 : 50;
  return out;
}

export function computeExtraStats(c: Candle[]): ExtraStats | null {
  const n = c.length;
  if (n < 20) return null;
  const W = c.slice(-Math.min(n, 250)),
    m = W.length,
    last = c[n - 1].c;
  const K = 3,
    piv: { p: number }[] = [];
  for (let i = K; i < m - K; i++) {
    let hi = true,
      lo = true;
    for (let j = i - K; j <= i + K; j++) {
      if (j === i) continue;
      if (W[j].h >= W[i].h) hi = false;
      if (W[j].l <= W[i].l) lo = false;
    }
    if (hi) piv.push({ p: W[i].h });
    if (lo) piv.push({ p: W[i].l });
  }
  const tol = last * 0.004,
    levels: { p: number; touch: number }[] = [];
  for (const x of piv.sort((a, b) => a.p - b.p)) {
    const g = levels.find((z) => Math.abs(z.p - x.p) <= tol);
    if (g) {
      g.touch++;
      g.p = (g.p * (g.touch - 1) + x.p) / g.touch;
    } else levels.push({ p: x.p, touch: 1 });
  }
  const above = levels.filter((z) => z.p > last).sort((a, b) => a.p - b.p).slice(0, 3);
  const below = levels.filter((z) => z.p <= last).sort((a, b) => b.p - a.p).slice(0, 3);

  const B = 24,
    lo = Math.min(...W.map((x) => x.l)),
    hi = Math.max(...W.map((x) => x.h)),
    step = (hi - lo) / B || 1;
  const vol = new Array(B).fill(0);
  let tot = 0;
  for (const x of W) {
    const tp = (x.h + x.l + x.c) / 3,
      bi = Math.min(B - 1, Math.max(0, Math.floor((tp - lo) / step)));
    vol[bi] += x.v;
    tot += x.v;
  }
  let poc = 0;
  for (let i = 1; i < B; i++) if (vol[i] > vol[poc]) poc = i;
  let L = poc,
    R = poc,
    acc = vol[poc];
  while (acc < 0.7 * tot && (L > 0 || R < B - 1)) {
    const up = R < B - 1 ? vol[R + 1] : -1,
      dn = L > 0 ? vol[L - 1] : -1;
    if (up >= dn) {
      R++;
      acc += vol[R];
    } else {
      L--;
      acc += vol[L];
    }
  }
  const pocP = lo + (poc + 0.5) * step,
    vah = lo + (R + 1) * step,
    val = lo + L * step;

  const tr: number[] = [];
  for (let i = 1; i < m; i++) tr.push(Math.max(W[i].h - W[i].l, Math.abs(W[i].h - W[i - 1].c), Math.abs(W[i].l - W[i - 1].c)));
  const atr14 = tr.slice(-14).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(14, tr.length));
  const L20 = W.slice(-20);
  const avgRange = L20.reduce((a, x) => a + ((x.h - x.l) / x.c) * 100, 0) / L20.length;
  const bb = boll(c, 20, 2);
  let bw: number | null = null,
    pctl: number | null = null;
  const ws: number[] = [];
  for (let i = Math.max(0, n - 250); i < n; i++) {
    const u = bb.up[i],
      d = bb.lo[i];
    if (u != null && d != null) ws.push(((u - d) / ((u + d) / 2)) * 100);
  }
  if (ws.length) {
    bw = ws[ws.length - 1];
    pctl = (ws.filter((v) => v <= bw!).length / ws.length) * 100;
  }
  const bulls = L20.filter((x) => x.c > x.o).length,
    bears = L20.filter((x) => x.c < x.o).length;
  const dojis = L20.filter((x) => {
    const r = x.h - x.l;
    return r > 0 && Math.abs(x.c - x.o) / r < 0.1;
  }).length;
  const bodyPct =
    L20.reduce((a, x) => {
      const r = x.h - x.l;
      return a + (r > 0 ? (Math.abs(x.c - x.o) / r) * 100 : 0);
    }, 0) / L20.length;
  let streak = 0,
    streakDir = 0;
  for (let i = n - 1; i >= 0 && i > n - 40; i--) {
    const d = c[i].c >= c[i].o ? 1 : -1;
    if (streakDir === 0) streakDir = d;
    if (d !== streakDir) break;
    streak++;
  }
  const bars = L20.map((x) => ({
    r: ((x.h - x.l) / x.c) * 100,
    up: x.c >= x.o,
    doji: x.h - x.l > 0 && Math.abs(x.c - x.o) / (x.h - x.l) < 0.1,
  }));

  return {
    n,
    above,
    below,
    last,
    vol,
    lo,
    step,
    poc,
    L,
    R,
    pocP,
    vah,
    val,
    atr14,
    atrPct: (atr14 / last) * 100,
    avgRange,
    bw,
    pctl,
    bulls,
    bears,
    dojis,
    bodyPct,
    streak,
    streakDir,
    bars,
  };
}

export function computeConfluence(c: Candle[], res: AnalyzeResult, smc: SmcData | null) {
  if (!c.length || !res) return null;
  const k = c.length - 1;
  const checks: [string, number, string][] = [];
  const trend = res.e20[k] > res.e50[k] ? 1 : -1;
  checks.push(['Trend · EMA20/50', trend, 'EMA20 ' + (trend > 0 ? 'above' : 'below') + ' EMA50']);
  const mom = res.rsi[k] >= 55 ? 1 : res.rsi[k] <= 45 ? -1 : 0;
  checks.push(['Momentum · RSI14', mom, 'RSI ' + res.rsi[k].toFixed(1)]);
  const volAvg = c.slice(Math.max(0, k - 20), k).reduce((a, x) => a + x.v, 0) / Math.max(1, Math.min(20, k));
  const volRatio = volAvg ? c[k].v / volAvg : 0;
  const volDir = volRatio >= 1.25 ? (c[k].c > c[k].o ? 1 : c[k].c < c[k].o ? -1 : 0) : 0;
  checks.push(['Participation · volume', volDir, volRatio ? volRatio.toFixed(2) + '× average' : 'unavailable']);
  const st = (smc && smc.trend) || 0;
  checks.push(['Structure · swing', st, st > 0 ? 'bullish structure' : st < 0 ? 'bearish structure' : 'mixed / unclear']);
  const pat = [...res.patterns].filter((x) => k - x.i <= 12 && x.dir).sort((a, b) => b.i - a.i || b.score - a.score)[0];
  checks.push(['Recent pattern', pat ? pat.dir : 0, pat ? pat.name + ' · ' + pat.score + '/100' : 'none confirmed']);
  const bull = checks.filter((x) => x[1] > 0).length;
  const bear = checks.filter((x) => x[1] < 0).length;
  return { checks, bull, bear, neutral: checks.length - bull - bear };
}

export function swingPlan(c: Candle[], res: AnalyzeResult | null, smc: SmcData | null) {
  if (!res || !smc || c.length < 60) return null;
  const k = c.length - 1,
    px = c[k].c,
    a = res.atr[k],
    e20 = res.e20[k],
    e50 = res.e50[k];
  const H = res.swings.filter((s) => s.type === 'H' && s.i <= k - 3).pop();
  const L = res.swings.filter((s) => s.type === 'L' && s.i <= k - 3).pop();
  const up = smc.trend > 0 && e20 > e50,
    dn = smc.trend < 0 && e20 < e50;
  if ((!up && !dn) || !H || !L) return { ok: false as const, why: 'No clear trend: swing structure and EMA 20/50 do not agree.' };
  if (up) {
    const entry = e20,
      stop = L.p - 0.5 * a,
      risk = entry - stop || 1e-9,
      t1 = Math.max(H.p, entry + risk),
      t2 = entry + 2 * risk;
    const status = px < stop ? 'Invalidated: price below stop' : px > entry + 0.5 * a ? 'Wait for pullback to entry' : 'Price in entry zone';
    return { ok: true as const, dir: 'Long' as const, entry, stop, t1, t2, rr: (t1 - entry) / risk, status };
  }
  const entry = e20,
    stop = H.p + 0.5 * a,
    risk = stop - entry || 1e-9,
    t1 = Math.min(L.p, entry - risk),
    t2 = entry - 2 * risk;
  const status = px > stop ? 'Invalidated: price above stop' : px < entry - 0.5 * a ? 'Wait for rally to entry' : 'Price in entry zone';
  return { ok: true as const, dir: 'Short' as const, entry, stop, t1, t2, rr: (entry - t1) / risk, status };
}

export function oddsForecast(c: Candle[], res: AnalyzeResult | null) {
  const n = c.length,
    H = 5;
  if (!res || n < 120) return null;
  const key = (i: number) => {
    const t = res.e20[i] > res.e50[i] ? 'EMA20>50' : 'EMA20<50',
      r = res.rsi[i];
    return t + ' · RSI ' + (r < 30 ? '<30' : r > 70 ? '>70' : '30–70');
  };
  const kk = key(n - 1);
  let cnt = 0,
    up = 0;
  const rets: number[] = [];
  for (let i = 30; i < n - H; i++) {
    if (key(i) !== kk) continue;
    const r = c[i + H].c / c[i].c - 1;
    rets.push(r);
    cnt++;
    if (r > 0) up++;
  }
  if (!cnt) return { n: 0, key: kk, up: 0, med: 0 };
  rets.sort((a, b) => a - b);
  return { n: cnt, up: up / cnt, med: rets[Math.floor(rets.length / 2)], key: kk };
}

export function projectionLevels(c: Candle[], res: AnalyzeResult | null) {
  if (!c.length || !res) return [];
  const k = c.length - 1,
    px = c[k].c,
    atr = res.atr[k];
  if (!(atr > 0)) return [];
  const active = (res.patterns || []).filter((p) => k - p.i <= 12 && p.dir !== 0).sort((a, b) => b.i - a.i || b.score - a.score)[0];
  const swings = (res.swings || []).filter((x) => x.i <= k - 3),
    H = [...swings].reverse().find((x) => x.type === 'H'),
    L = [...swings].reverse().find((x) => x.type === 'L');
  if (active) {
    const d = active.dir,
      range = H && L ? Math.abs(H.p - L.p) : 2 * atr;
    return [
      { p: px + d * atr, label: `${d > 0 ? '↑' : '↓'} 1 ATR`, color: d > 0 ? 'up' : 'down' },
      { p: px + d * 2 * atr, label: `${d > 0 ? '↑' : '↓'} 2 ATR`, color: d > 0 ? 'up' : 'down' },
      { p: px + d * range, label: 'Measured move', color: d > 0 ? 'up' : 'down' },
    ];
  }
  return [
    { p: px + atr, label: '+1 ATR', color: 'up' },
    { p: px + 2 * atr, label: '+2 ATR', color: 'up' },
    { p: px - atr, label: '−1 ATR', color: 'down' },
    { p: px - 2 * atr, label: '−2 ATR', color: 'down' },
  ];
}

export function projectionSummaryRows(c: Candle[], res: AnalyzeResult | null): [string, string][] {
  if (!c.length || !res) return [];
  const k = c.length - 1,
    px = c[k].c,
    atr = res.atr[k];
  const sig = (res.patterns || []).filter((p) => k - p.i <= 12 && p.dir !== 0).sort((a, b) => b.score - a.score)[0];
  const swings = (res.swings || []).filter((x) => x.i <= k - 3),
    H = [...swings].reverse().find((x) => x.type === 'H'),
    L = [...swings].reverse().find((x) => x.type === 'L');
  const out: [string, string][] = [];
  if (sig) {
    const dir = sig.dir,
      move = H && L ? Math.abs(H.p - L.p) : atr * 2;
    out.push(['Recent setup', `${sig.name} · ${sig.score}/100`]);
    out.push(['ATR scenario 1', fp(px + dir * atr)]);
    out.push(['ATR scenario 2', fp(px + dir * 2 * atr)]);
    out.push(['Measured-move scenario', fp(px + dir * move)]);
  } else {
    out.push(['Recent setup', 'None confirmed in last 12 candles']);
    out.push(['ATR ±1', `${fp(px - atr)} / ${fp(px + atr)}`]);
    out.push(['ATR ±2', `${fp(px - 2 * atr)} / ${fp(px + 2 * atr)}`]);
  }
  if (H && L && H.p > L.p) {
    const span = H.p - L.p;
    out.push(['Recent swing range', `${fp(L.p)} – ${fp(H.p)}`]);
    out.push(['Fib retracements', `${fp(H.p - span * 0.382)} · ${fp(H.p - span * 0.5)} · ${fp(H.p - span * 0.618)}`]);
    out.push(['Fib extensions from swing', `${fp(H.p + span * 0.272)} / ${fp(H.p + span * 0.618)}`]);
  } else {
    out.push(['Fib levels', 'Need a confirmed swing high and low']);
  }
  return out;
}

export interface SessionRange {
  name: string;
  t: number;
  t2: number;
  hi: number;
  lo: number;
  opHi: number | null;
  opLo: number | null;
}

export function computeSessionRanges(c: Candle[], sessions: SessionDef[]): SessionRange[] {
  if (!c.length) return [];
  const last = timeParts(c[c.length - 1].t);
  const out: SessionRange[] = [];
  const mins = (x: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(x || '');
    return m ? +m[1] * 60 + +m[2] : 0;
  };
  sessions.forEach((q) => {
    const st = mins(q.start),
      en = mins(q.end);
    if (en === st) return;
    const over = en < st;
    const dn = (z: { year: number; month: number; day: number }) => Date.UTC(z.year, z.month - 1, z.day) / 864e5;
    const inS = (m: number) => (over ? m >= st || m < en : m >= st && m < en);
    const adj = (z: { year: number; month: number; day: number }, m: number) => (over && m < en ? dn(z) - 1 : dn(z));
    const lm = last.hour * 60 + last.minute;
    const anchor = over ? (lm < en ? dn(last) - 1 : lm >= st ? dn(last) : dn(last) - 1) : dn(last);
    const xs: { x: Candle; m: number }[] = [];
    for (const x of c) {
      const z = timeParts(x.t);
      const m = z.hour * 60 + z.minute;
      if (!inS(m) || adj(z, m) !== anchor) continue;
      xs.push({ x, m: over && m < en ? m + 1440 : m });
    }
    if (!xs.length) return;
    const firstEnd = st + 60,
      opening = xs.filter((z) => z.m < firstEnd);
    out.push({
      name: q.name,
      t: xs[0].x.t,
      t2: xs[xs.length - 1].x.t,
      hi: Math.max(...xs.map((z) => z.x.h)),
      lo: Math.min(...xs.map((z) => z.x.l)),
      opHi: opening.length ? Math.max(...opening.map((z) => z.x.h)) : null,
      opLo: opening.length ? Math.min(...opening.map((z) => z.x.l)) : null,
    });
  });
  return out;
}

export interface PatternTargetConfidence {
  pattern: Pattern;
  likelihoodPct: number;
  rawHitRatePct: number;
  exactHits: number;
  exactTotal: number;
  peerHits: number;
  peerTotal: number;
  avgBarsToTarget: number | null;
  avgMfeAtr: number;
  targetPrice: number;
  stopPrice: number;
  entryPrice: number;
  tier: 'High Edge' | 'Moderate Edge' | 'Balanced' | 'Low Edge';
  scopeLabel: string;
}

/**
 * Evaluates the statistical likelihood of a pattern reaching a +1 ATR target
 * before hitting a -1 ATR stop within a 16-bar window, using actual historical
 * occurrences across the loaded candle series.
 */
export function computePatternTargetConfidence(
  c: Candle[],
  res: AnalyzeResult | null,
  pattern: Pattern | null
): PatternTargetConfidence | null {
  if (!res || !c.length || !pattern) return null;
  const n = c.length;
  const k = n - 1;
  const lookahead = 16;

  const entryPrice = c[pattern.i]?.c ?? c[k].c;
  const curAtr = res.atr[pattern.i] || res.atr[k] || Math.abs(c[k].h - c[k].l) || entryPrice * 0.01;
  const dir = pattern.dir !== 0 ? pattern.dir : res.e20[k] >= res.e50[k] ? 1 : -1;
  const targetPrice = entryPrice + dir * curAtr;
  const stopPrice = Math.max(0.0000001, entryPrice - dir * curAtr);

  const evalOccurrence = (occ: Pattern): { hit: boolean; resolved: boolean; bars: number; mfeAtr: number } => {
    const idx = occ.i;
    const atr = res.atr[idx] || Math.abs(c[idx].h - c[idx].l) || c[idx].c * 0.01;
    if (atr <= 0) return { hit: false, resolved: false, bars: lookahead, mfeAtr: 0 };
    const ent = c[idx].c;
    const d = occ.dir !== 0 ? occ.dir : dir;
    const tgt = ent + d * atr;
    const stp = ent - d * atr;

    let hit = false;
    let resolved = false;
    let bars = lookahead;
    let maxFav = 0;

    const end = Math.min(n - 1, idx + lookahead);
    for (let j = idx + 1; j <= end; j++) {
      const fav = d > 0 ? c[j].h - ent : ent - c[j].l;
      if (fav > maxFav) maxFav = fav;

      const hitTgt = d > 0 ? c[j].h >= tgt : c[j].l <= tgt;
      const hitStp = d > 0 ? c[j].l <= stp : c[j].h >= stp;

      if (hitTgt && !hitStp) {
        hit = true;
        resolved = true;
        bars = j - idx;
        break;
      }
      if (hitStp && !hitTgt) {
        hit = false;
        resolved = true;
        bars = j - idx;
        break;
      }
      if (hitTgt && hitStp) {
        // Both touched on same bar: use close direction as tie-breaker
        hit = d > 0 ? c[j].c >= c[j].o : c[j].c < c[j].o;
        resolved = true;
        bars = j - idx;
        break;
      }
    }

    if (!resolved && end > idx) {
      const net = (c[end].c - ent) * d;
      if (net >= 0.4 * atr) hit = true;
    }

    return { hit, resolved: true, bars, mfeAtr: maxFav / atr };
  };

  // Evaluate historical occurrences (exclude most recent 4 bars so outcome window has meaningful bars)
  const cutoff = n - 5;
  const targetCat = patternCategory(pattern);

  let exactHits = 0;
  let exactTotal = 0;
  let peerHits = 0;
  let peerTotal = 0;
  let totalWinBars = 0;
  let winBarsCount = 0;
  let totalMfe = 0;
  let mfeSamples = 0;

  for (const occ of res.patterns) {
    if (occ.i >= cutoff || occ.i === pattern.i) continue;
    if (occ.name === pattern.name && occ.dir === pattern.dir) {
      const r = evalOccurrence(occ);
      exactTotal++;
      if (r.hit) {
        exactHits++;
        totalWinBars += r.bars;
        winBarsCount++;
      }
      totalMfe += r.mfeAtr;
      mfeSamples++;
    } else if (patternCategory(occ) === targetCat && occ.dir === pattern.dir) {
      const r = evalOccurrence(occ);
      peerTotal++;
      if (r.hit) {
        peerHits++;
        if (exactTotal < 5) {
          totalWinBars += r.bars;
          winBarsCount++;
        }
      }
      if (exactTotal < 5) {
        totalMfe += r.mfeAtr;
        mfeSamples++;
      }
    }
  }

  // Blend exact historical hit rate + category peer rate + pattern technical score prior
  const prior = clamp(42 + (pattern.score - 50) * 0.45, 30, 75);
  const exactRate = exactTotal > 0 ? (exactHits / exactTotal) * 100 : null;
  const peerRate = peerTotal > 0 ? (peerHits / peerTotal) * 100 : null;

  let rawHitRatePct = prior;
  let likelihoodPct = prior;
  let scopeLabel = 'Technical Prior';

  if (exactTotal >= 5 && exactRate !== null) {
    rawHitRatePct = exactRate;
    const weightExact = Math.min(0.8, exactTotal / (exactTotal + 4));
    likelihoodPct = exactRate * weightExact + prior * (1 - weightExact);
    scopeLabel = `${exactHits}/${exactTotal} exact hits`;
  } else if (exactTotal + peerTotal >= 4) {
    const combHits = exactHits + peerHits;
    const combTot = exactTotal + peerTotal;
    rawHitRatePct = (combHits / combTot) * 100;
    const w = Math.min(0.72, combTot / (combTot + 5));
    likelihoodPct = rawHitRatePct * w + prior * (1 - w);
    scopeLabel =
      exactTotal > 0
        ? `${exactHits}/${exactTotal} exact · ${combHits}/${combTot} cat`
        : `${peerHits}/${peerTotal} category hits`;
  } else if (peerRate !== null) {
    rawHitRatePct = peerRate;
    likelihoodPct = peerRate * 0.5 + prior * 0.5;
    scopeLabel = `${peerHits}/${peerTotal} peers`;
  }

  // Slight adjustment (+ / - 4 pts) if current EMA trend aligns with pattern direction
  const trendDir = res.e20[k] >= res.e50[k] ? 1 : -1;
  if (pattern.dir !== 0) {
    likelihoodPct += trendDir === pattern.dir ? 4 : -4;
  }

  const finalPct = Math.round(clamp(likelihoodPct, 12, 95));
  const tier: PatternTargetConfidence['tier'] =
    finalPct >= 65
      ? 'High Edge'
      : finalPct >= 52
        ? 'Moderate Edge'
        : finalPct >= 40
          ? 'Balanced'
          : 'Low Edge';

  return {
    pattern,
    likelihoodPct: finalPct,
    rawHitRatePct: Math.round(rawHitRatePct),
    exactHits,
    exactTotal,
    peerHits,
    peerTotal,
    avgBarsToTarget: winBarsCount > 0 ? Math.round((totalWinBars / winBarsCount) * 10) / 10 : null,
    avgMfeAtr: mfeSamples > 0 ? Math.round((totalMfe / mfeSamples) * 100) / 100 : 1.0,
    targetPrice,
    stopPrice,
    entryPrice,
    tier,
    scopeLabel,
  };
}

export interface PatternWinLossBreakdown {
  name: string;
  wins: number;
  losses: number;
  total: number;
  winRatePct: number;
}

export interface PatternWinLossSummary {
  sampleCount: number;
  totalDetected: number;
  wins: number;
  losses: number;
  scratches: number;
  winRatePct: number;
  winLossRatio: number | null;
  bullWins: number;
  bullTotal: number;
  bearWins: number;
  bearTotal: number;
  topPatterns: PatternWinLossBreakdown[];
}

/**
 * Computes the Win / Loss ratio of detected directional patterns for the currently
 * loaded symbol & timeframe over the last `maxOccurrences` (default 100) occurrences.
 * Uses a +1 ATR target vs -1 ATR stop over a 16-bar forward evaluation window,
 * falling back to net directional close follow-through when neither barrier triggers.
 */
export function computePatternWinLossSummary(
  c: Candle[],
  res: AnalyzeResult | null,
  patternCats?: Record<PatternCategory, boolean>,
  maxOccurrences = 100
): PatternWinLossSummary | null {
  if (!res || c.length < 25) return null;
  const n = c.length;
  const lookahead = 16;

  // Filter directional occurrences in active categories with at least 2 forward bars to resolve
  const eligible = res.patterns
    .filter((p) => {
      if (p.dir === 0) return false;
      if (p.i > n - 3) return false;
      if (patternCats && !patternCats[patternCategory(p)]) return false;
      return true;
    })
    .sort((a, b) => b.i - a.i || b.score - a.score);

  const totalDetected = eligible.length;
  const sample = eligible.slice(0, maxOccurrences);
  if (!sample.length) {
    return {
      sampleCount: 0,
      totalDetected: 0,
      wins: 0,
      losses: 0,
      scratches: 0,
      winRatePct: 0,
      winLossRatio: null,
      bullWins: 0,
      bullTotal: 0,
      bearWins: 0,
      bearTotal: 0,
      topPatterns: [],
    };
  }

  let wins = 0;
  let losses = 0;
  let scratches = 0;
  let bullWins = 0;
  let bullTotal = 0;
  let bearWins = 0;
  let bearTotal = 0;
  const byName = new Map<string, { wins: number; losses: number }>();

  for (const occ of sample) {
    const idx = occ.i;
    const atr = res.atr[idx] || Math.abs(c[idx].h - c[idx].l) || c[idx].c * 0.01;
    if (!(atr > 0)) {
      scratches++;
      continue;
    }

    const ent = c[idx].c;
    const d = occ.dir;
    const tgt = ent + d * atr;
    const stp = ent - d * atr;

    let outcome: 'win' | 'loss' | 'scratch' = 'scratch';
    const end = Math.min(n - 1, idx + lookahead);

    for (let j = idx + 1; j <= end; j++) {
      const hitTgt = d > 0 ? c[j].h >= tgt : c[j].l <= tgt;
      const hitStp = d > 0 ? c[j].l <= stp : c[j].h >= stp;

      if (hitTgt && !hitStp) {
        outcome = 'win';
        break;
      }
      if (hitStp && !hitTgt) {
        outcome = 'loss';
        break;
      }
      if (hitTgt && hitStp) {
        outcome = (d > 0 ? c[j].c >= c[j].o : c[j].c < c[j].o) ? 'win' : 'loss';
        break;
      }
    }

    if (outcome === 'scratch' && end > idx) {
      const net = (c[end].c - ent) * d;
      if (net > 0) outcome = 'win';
      else if (net < 0) outcome = 'loss';
    }

    if (outcome === 'win') {
      wins++;
      if (d > 0) {
        bullWins++;
        bullTotal++;
      } else {
        bearWins++;
        bearTotal++;
      }
    } else if (outcome === 'loss') {
      losses++;
      if (d > 0) bullTotal++;
      else bearTotal++;
    } else {
      scratches++;
    }

    if (outcome !== 'scratch') {
      const cur = byName.get(occ.name) || { wins: 0, losses: 0 };
      if (outcome === 'win') cur.wins++;
      else cur.losses++;
      byName.set(occ.name, cur);
    }
  }

  const decided = wins + losses;
  const winRatePct = decided > 0 ? Math.round((wins / decided) * 100) : 0;
  const winLossRatio =
    losses > 0 ? Math.round((wins / losses) * 100) / 100 : wins > 0 ? wins : null;

  const topPatterns: PatternWinLossBreakdown[] = Array.from(byName.entries())
    .map(([name, st]) => {
      const total = st.wins + st.losses;
      return {
        name,
        wins: st.wins,
        losses: st.losses,
        total,
        winRatePct: total > 0 ? Math.round((st.wins / total) * 100) : 0,
      };
    })
    .filter((x) => x.total >= 2)
    .sort((a, b) => b.winRatePct - a.winRatePct || b.total - a.total)
    .slice(0, 4);

  return {
    sampleCount: sample.length,
    totalDetected,
    wins,
    losses,
    scratches,
    winRatePct,
    winLossRatio,
    bullWins,
    bullTotal,
    bearWins,
    bearTotal,
    topPatterns,
  };
}

/* ==================== LOWER TIMEFRAME (LTF) VERIFICATION & EFFECTIVENESS ==================== */

export interface LtfPatternEffectiveness {
  pattern: Pattern;
  effectivenessScore: number; // 0 to 100
  tier: 'High (Verified)' | 'Confirmed' | 'Moderate / Choppy' | 'Failed / Rejected';
  ltfTf: string; // e.g. '15m' or '5m'
  entryPrice: number;
  targetPrice: number;
  stopPrice: number;
  mfe: number; // Maximum Favorable Excursion in price points
  mae: number; // Maximum Adverse Excursion in price points
  mfeAtr: number; // MFE in ATR multiples
  maeAtr: number; // MAE in ATR multiples
  edgeRatio: number; // MFE / (MFE + MAE)
  favorableBars: number;
  totalLtfBars: number;
  followThroughPct: number; // percentage of bars moving favorably
  hitTargetFirst: boolean;
  hitStopFirst: boolean;
  status:
    | 'Target Reached (+1.0 ATR)'
    | 'Expanding Favorably'
    | 'Pending Follow-through'
    | 'Invalidated on LTF'
    | 'Forming / Active Reaction';
  summary: string;
  observedHours: number;
}

/**
 * Cross-references a pattern identified on a higher timeframe (specifically 1h anchor)
 * with lower-timeframe data (e.g. 5m / 15m) to evaluate the post-formation price reaction,
 * MFE/MAE excursions, directional follow-through, and compute an Effectiveness Score (0–100).
 */
export function computeLtfPatternEffectiveness(
  pattern: Pattern | null,
  higherCandles: Candle[],
  ltfCandles: Candle[] | null | undefined,
  ltfTf: string = '15m',
  higherRes?: AnalyzeResult | null
): LtfPatternEffectiveness | null {
  if (!pattern || !higherCandles.length) return null;
  const patBar = higherCandles[pattern.i];
  if (!patBar) return null;

  const entryTime = patBar.t;
  const entryPrice = patBar.c;
  const dir = pattern.dir !== 0 ? pattern.dir : 1;
  const atr =
    higherRes?.atr[pattern.i] ||
    Math.max(0.0001, patBar.h - patBar.l) ||
    entryPrice * 0.008;
  const targetPrice = entryPrice + dir * atr;
  const stopPrice = Math.max(0.0000001, entryPrice - dir * atr);

  // Reaction lookahead window: up to 16 bars on 15m (4h) or 36 bars on 5m (3h)
  const maxLtfBars = ltfTf === '5m' ? 36 : 16;
  const msStep = ltfTf === '5m' ? 5 * 60 * 1000 : 15 * 60 * 1000;

  // Find lower-timeframe bars post-formation (t >= entryTime)
  let reactionBars: Candle[] = [];
  if (ltfCandles && ltfCandles.length) {
    reactionBars = ltfCandles.filter((b) => b.t >= entryTime).slice(0, maxLtfBars);
  }

  // Fallback if lower timeframe candles are missing or outside loaded window:
  // Synthesize from higher timeframe subsequent candles (e.g. 1h next 5 candles)
  if (!reactionBars.length) {
    const postHigher = higherCandles.slice(pattern.i, pattern.i + 5);
    if (postHigher.length > 1) {
      reactionBars = postHigher;
    }
  }

  if (!reactionBars.length) {
    return {
      pattern,
      effectivenessScore: pattern.score,
      tier: pattern.score >= 75 ? 'High (Verified)' : pattern.score >= 55 ? 'Confirmed' : 'Moderate / Choppy',
      ltfTf,
      entryPrice,
      targetPrice,
      stopPrice,
      mfe: 0,
      mae: 0,
      mfeAtr: 0,
      maeAtr: 0,
      edgeRatio: 0.5,
      favorableBars: 0,
      totalLtfBars: 0,
      followThroughPct: 50,
      hitTargetFirst: false,
      hitStopFirst: false,
      status: 'Pending Follow-through',
      summary: 'Waiting for lower timeframe post-formation bars.',
      observedHours: 0,
    };
  }

  let maxFav = 0;
  let maxAdv = 0;
  let hitTgt = false;
  let hitStp = false;
  let favorableCount = 0;
  let favVol = 0;
  let advVol = 0;

  for (let idx = 0; idx < reactionBars.length; idx++) {
    const b = reactionBars[idx];
    const fav = dir > 0 ? b.h - entryPrice : entryPrice - b.l;
    const adv = dir > 0 ? entryPrice - b.l : b.h - entryPrice;

    if (fav > maxFav) maxFav = fav;
    if (adv > maxAdv) maxAdv = adv;

    const isFavClose = dir > 0 ? b.c >= entryPrice : b.c <= entryPrice;
    if (isFavClose) {
      favorableCount++;
      favVol += b.v;
    } else {
      advVol += b.v;
    }

    const touchedTgt = dir > 0 ? b.h >= targetPrice : b.l <= targetPrice;
    const touchedStp = dir > 0 ? b.l <= stopPrice : b.h >= stopPrice;

    if (touchedTgt && !touchedStp && !hitTgt && !hitStp) {
      hitTgt = true;
    } else if (touchedStp && !touchedTgt && !hitTgt && !hitStp) {
      hitStp = true;
    } else if (touchedTgt && touchedStp && !hitTgt && !hitStp) {
      if (dir > 0 ? b.c >= b.o : b.c < b.o) hitTgt = true;
      else hitStp = true;
    }
  }

  const mfeAtr = Math.max(0, maxFav / atr);
  const maeAtr = Math.max(0, maxAdv / atr);
  const edgeRatio = (maxFav + 0.0001) / (maxFav + maxAdv + 0.0002);
  const followThroughPct = Math.round((favorableCount / Math.max(1, reactionBars.length)) * 100);

  // Component 1: Excursion Edge (0 to 40 pts)
  const excursionScore = Math.round(edgeRatio * 40);

  // Component 2: Directional Follow-Through Consistency (0 to 25 pts)
  const followThroughScore = Math.round((followThroughPct / 100) * 25);

  // Component 3: Target vs Invalidation outcome (0 to 25 pts)
  let resolutionScore = 12;
  if (hitTgt) {
    resolutionScore = 25;
  } else if (hitStp) {
    resolutionScore = Math.max(2, Math.round(5 - maeAtr * 3));
  } else {
    resolutionScore = Math.round(clamp(mfeAtr / 1.0, 0.2, 0.9) * 20);
  }

  // Component 4: Volume & Momentum Expansion confirmation (0 to 10 pts)
  const totalVol = favVol + advVol;
  let volumeScore = 5;
  if (totalVol > 0) {
    const volRatio = favVol / totalVol;
    volumeScore = Math.round(volRatio * 10);
  }

  const rawScore = excursionScore + followThroughScore + resolutionScore + volumeScore;
  const effectivenessScore = clamp(rawScore, 6, 98);

  let tier: LtfPatternEffectiveness['tier'];
  let status: LtfPatternEffectiveness['status'];
  let summary = '';

  const observedHours = Math.round((reactionBars.length * (msStep / 3600000)) * 10) / 10;

  if (hitTgt) {
    status = 'Target Reached (+1.0 ATR)';
    tier = 'High (Verified)';
    summary = `Confirmed on ${ltfTf}: achieved +${mfeAtr.toFixed(2)} ATR favorable expansion with clean target reach.`;
  } else if (hitStp) {
    status = 'Invalidated on LTF';
    tier = 'Failed / Rejected';
    summary = `Invalidated on ${ltfTf}: price breached stop level (-${maeAtr.toFixed(2)} ATR) prior to target.`;
  } else if (reactionBars.length < 4) {
    status = 'Forming / Active Reaction';
    tier = effectivenessScore >= 60 ? 'Confirmed' : 'Moderate / Choppy';
    summary = `Active on ${ltfTf}: early reaction with ${followThroughPct}% favorable follow-through across ${reactionBars.length} bars.`;
  } else if (mfeAtr >= 0.6) {
    status = 'Expanding Favorably';
    tier = effectivenessScore >= 70 ? 'High (Verified)' : 'Confirmed';
    summary = `Strong ${ltfTf} reaction: +${mfeAtr.toFixed(2)} ATR favorable excursion vs -${maeAtr.toFixed(2)} ATR drawdown.`;
  } else {
    status = 'Pending Follow-through';
    tier = effectivenessScore >= 50 ? 'Moderate / Choppy' : 'Failed / Rejected';
    summary = `Consolidating on ${ltfTf}: narrow expansion (${mfeAtr.toFixed(2)} ATR MFE) without directional momentum.`;
  }

  return {
    pattern,
    effectivenessScore,
    tier,
    ltfTf,
    entryPrice,
    targetPrice,
    stopPrice,
    mfe: maxFav,
    mae: maxAdv,
    mfeAtr,
    maeAtr,
    edgeRatio,
    favorableBars: favorableCount,
    totalLtfBars: reactionBars.length,
    followThroughPct,
    hitTargetFirst: hitTgt,
    hitStopFirst: hitStp,
    status,
    summary,
    observedHours,
  };
}

export function computeBatchLtfEffectiveness(
  patterns: Pattern[],
  higherCandles: Candle[],
  ltfCandles: Candle[] | null | undefined,
  ltfTf: string = '15m',
  higherRes?: AnalyzeResult | null
): Map<string, LtfPatternEffectiveness> {
  const map = new Map<string, LtfPatternEffectiveness>();
  for (const p of patterns) {
    const eff = computeLtfPatternEffectiveness(p, higherCandles, ltfCandles, ltfTf, higherRes);
    if (eff) {
      map.set(`${p.name}-${p.i}`, eff);
    }
  }
  return map;
}

export const SR_BASIS_EXPLANATION = {
  title: 'How Support & Resistance Levels Are Marked',
  summary:
    'Standard S/R levels use 7-bar fractal pivots over the latest 250 candles, clustered within ±0.4% of the last close and ranked by proximity and touch count.',
  steps: [
    {
      label: '1. Fractal Pivot Scan (K = 3)',
      detail:
        'Scans the latest 250 bars for swing highs strictly higher than the 3 bars before & 3 bars after (resistance candidates) and swing lows strictly lower than the 3 bars before & after (support candidates).',
    },
    {
      label: '2. Price Zone Clustering (±0.4%)',
      detail:
        'Nearby pivots within ±0.4% of current price are merged into a single S/R level. Each additional touch increments the touch count (×2, ×3…) and updates the mean zone price; line thickness scales from 1px to 4px.',
    },
    {
      label: '3. Proximity Ranking (Top 3 R / Top 3 S)',
      detail:
        'Clustered levels above the last close become Resistance (R, nearest 3 sorted ascending) and levels at/below the last close become Support (S, nearest 3 sorted descending).',
    },
    {
      label: '4. Major Volatility & Liquidity Levels (Separate Model)',
      detail:
        'Uses wider structural pivots (9-bar), ATR(14)-adaptive clustering, Bollinger squeeze percentile, and tests whether price reversed short of external stops — signaling untouched liquidity and high breakout probability.',
    },
  ],
};

export function analyzeMajorVolatilityLevels(
  c: Candle[],
  res: AnalyzeResult | null,
  extraStats: ExtraStats | null,
  smc: SmcData | null
): MajorLevelAnalysisResult | null {
  const n = c.length;
  if (n < 30) return null;

  const k = n - 1;
  const lastPrice = c[k].c;
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) return null;

  // 1. ATR(14) & Volatility Regime
  const atrSeries = res?.atr;
  let atr14 = atrSeries && Number.isFinite(atrSeries[k]) && atrSeries[k] > 0 ? atrSeries[k] : 0;
  if (atr14 <= 0) {
    let trSum = 0;
    const len = Math.min(14, n - 1);
    for (let i = n - len; i < n; i++) {
      const tr = Math.max(
        c[i].h - c[i].l,
        Math.abs(c[i].h - c[i - 1].c),
        Math.abs(c[i].l - c[i - 1].c)
      );
      trSum += tr;
    }
    atr14 = trSum / Math.max(1, len);
  }
  const safeAtr = Math.max(atr14, lastPrice * 0.0015);
  const atrPct = (safeAtr / lastPrice) * 100;

  let avgAtr = safeAtr;
  if (atrSeries && n > 30) {
    let sum = 0;
    let cnt = 0;
    for (let i = Math.max(0, n - 50); i < n - 10; i++) {
      if (Number.isFinite(atrSeries[i]) && atrSeries[i] > 0) {
        sum += atrSeries[i];
        cnt++;
      }
    }
    if (cnt > 0) avgAtr = sum / cnt;
  }

  let bbWidthPct = extraStats?.bw ?? null;
  let bbPercentile = extraStats?.pctl ?? null;
  if (bbWidthPct == null || bbPercentile == null) {
    const bb = boll(c, 20, 2);
    const ws: number[] = [];
    for (let i = Math.max(0, n - 250); i < n; i++) {
      const u = bb.up[i];
      const d = bb.lo[i];
      if (u != null && d != null && u + d > 0) {
        ws.push(((u - d) / ((u + d) / 2)) * 100);
      }
    }
    if (ws.length) {
      const curW = ws[ws.length - 1];
      bbWidthPct = curW;
      bbPercentile = Math.round((ws.filter((v) => v <= curW).length / ws.length) * 100);
    }
  }

  let volatilityRegime: MajorLevelAnalysisResult['volatilityRegime'] = 'Normal';
  if ((bbPercentile != null && bbPercentile <= 25) || safeAtr < avgAtr * 0.8) {
    volatilityRegime = 'Compressed (Squeeze)';
  } else if ((bbPercentile != null && bbPercentile >= 75) || safeAtr > avgAtr * 1.25) {
    volatilityRegime = 'Expanding (High Vol)';
  }

  // 2. Original Trend & Trend Strength
  const closes = c.map((x) => x.c);
  const e20 = res?.e20 || emaArr(closes, 20);
  const e50 = res?.e50 || emaArr(closes, 50);
  const curE20 = e20[k];
  const curE50 = e50[k];
  const prevE20 = e20[Math.max(0, k - 10)];
  const emaSpreadAtr = (curE20 - curE50) / safeAtr;
  const emaSlopeUp = curE20 > prevE20;
  const emaSlopeDn = curE20 < prevE20;
  const priceAboveE50 = lastPrice > curE50;
  const priceBelowE50 = lastPrice < curE50;
  const smcTrend = smc?.trend || 0;

  let bullScore = 0;
  let bearScore = 0;
  if (curE20 > curE50) bullScore += 1.5;
  else if (curE20 < curE50) bearScore += 1.5;
  if (emaSlopeUp) bullScore += 1;
  else if (emaSlopeDn) bearScore += 1;
  if (priceAboveE50) bullScore += 1;
  else if (priceBelowE50) bearScore += 1;
  if (smcTrend > 0) bullScore += 1;
  else if (smcTrend < 0) bearScore += 1;

  let originalTrend: 1 | -1 | 0 = 0;
  if (bullScore - bearScore >= 1.2) originalTrend = 1;
  else if (bearScore - bullScore >= 1.2) originalTrend = -1;

  let trendStrength: MajorLevelAnalysisResult['trendStrength'] = 'Weak / Choppy';
  if (originalTrend !== 0) {
    const absScore = Math.max(bullScore, bearScore);
    if (absScore >= 3.5 && Math.abs(emaSpreadAtr) >= 0.35) trendStrength = 'Strong';
    else if (absScore >= 2.5) trendStrength = 'Moderate';
  }

  const trendReason =
    originalTrend === 1
      ? `Uptrend (${trendStrength}): EMA20 ${emaSpreadAtr >= 0 ? '+' : ''}${emaSpreadAtr.toFixed(2)} ATR vs EMA50${smcTrend > 0 ? ' + Bullish structure' : ''}`
      : originalTrend === -1
        ? `Downtrend (${trendStrength}): EMA20 ${emaSpreadAtr.toFixed(2)} ATR vs EMA50${smcTrend < 0 ? ' + Bearish structure' : ''}`
        : 'Range / Balanced: EMA20/50 & swing structure mixed';

  // 3. Strictly Unique, Not-Tested Major Structural Pivots
  // Preserves latest untested levels nearest to current price & gives preference to levels followed by sharp price increases/decreases
  const winLen = Math.min(n, 360);
  const startIdx = n - winLen;
  const leftK = winLen >= 60 ? 3 : 2;

  interface UntestedPivot {
    side: 'res' | 'sup';
    price: number;
    touches: number;
    firstIdx: number;
    lastTouchIdx: number;
    volWeight: number;
    prominenceAtr: number;
    sharpMoveAtr: number;
    sharpVelocity: number;
    sharpBars: number;
  }

  let avgVol = 0;
  for (let i = startIdx; i < n; i++) avgVol += c[i].v;
  avgVol = avgVol / Math.max(1, winLen);

  const touchBuffer = Math.max(safeAtr * 0.03, lastPrice * 0.0003);
  const minSwingImpulse = safeAtr * 0.45;
  const rawUntested: UntestedPivot[] = [];

  for (let i = startIdx + leftK; i <= n - 3; i++) {
    const rightSpan = Math.min(leftK, n - 1 - i);
    let isHi = true;
    let isLo = true;
    for (let j = i - leftK; j <= i + rightSpan; j++) {
      if (j === i) continue;
      if (c[j].h >= c[i].h) isHi = false;
      if (c[j].l <= c[i].l) isLo = false;
      if (!isHi && !isLo) break;
    }
    const volRatio = avgVol > 0 ? clamp(c[i].v / avgVol, 0.5, 2.5) : 1;

    if (isHi && c[i].h > lastPrice + touchBuffer) {
      const pPrice = c[i].h;
      // 1) Measure sharp decrease right AFTER this resistance peak (1..6 bars)
      let minPost6L = Infinity;
      let postExtBars = 1;
      const fwdEnd = Math.min(n - 1, i + 6);
      for (let j = i + 1; j <= fwdEnd; j++) {
        if (c[j].l < minPost6L) {
          minPost6L = c[j].l;
          postExtBars = j - i;
        }
      }
      let minLeftL = Infinity;
      for (let j = Math.max(startIdx, i - 6); j < i; j++) {
        if (c[j].l < minLeftL) minLeftL = c[j].l;
      }
      const postDrop = pPrice - minPost6L;
      const preRise = pPrice - minLeftL;

      if (postDrop >= minSwingImpulse && preRise >= minSwingImpulse * 0.75) {
        // 2) Strictly NOT TESTED: no bar after formation reached or broke this level
        let maxPostHigh = -Infinity;
        for (let j = i + 1; j < n; j++) {
          if (c[j].h > maxPostHigh) maxPostHigh = c[j].h;
        }
        if (maxPostHigh < pPrice - touchBuffer) {
          const sharpMoveAtr = postDrop / safeAtr;
          const sharpVelocity = sharpMoveAtr / Math.sqrt(Math.max(1, postExtBars));
          rawUntested.push({
            side: 'res',
            price: pPrice,
            touches: 1,
            firstIdx: i,
            lastTouchIdx: i,
            volWeight: volRatio,
            prominenceAtr: Math.min(postDrop, preRise) / safeAtr,
            sharpMoveAtr,
            sharpVelocity,
            sharpBars: postExtBars,
          });
        }
      }
    }

    if (isLo && c[i].l < lastPrice - touchBuffer) {
      const pPrice = c[i].l;
      // 1) Measure sharp increase right AFTER this support trough (1..6 bars)
      let maxPost6H = -Infinity;
      let postExtBars = 1;
      const fwdEnd = Math.min(n - 1, i + 6);
      for (let j = i + 1; j <= fwdEnd; j++) {
        if (c[j].h > maxPost6H) {
          maxPost6H = c[j].h;
          postExtBars = j - i;
        }
      }
      let maxLeftH = -Infinity;
      for (let j = Math.max(startIdx, i - 6); j < i; j++) {
        if (c[j].h > maxLeftH) maxLeftH = c[j].h;
      }
      const postRally = maxPost6H - pPrice;
      const preDrop = maxLeftH - pPrice;

      if (postRally >= minSwingImpulse && preDrop >= minSwingImpulse * 0.75) {
        // 2) Strictly NOT TESTED: no bar after formation reached or broke this level
        let minPostLow = Infinity;
        for (let j = i + 1; j < n; j++) {
          if (c[j].l < minPostLow) minPostLow = c[j].l;
        }
        if (minPostLow > pPrice + touchBuffer) {
          const sharpMoveAtr = postRally / safeAtr;
          const sharpVelocity = sharpMoveAtr / Math.sqrt(Math.max(1, postExtBars));
          rawUntested.push({
            side: 'sup',
            price: pPrice,
            touches: 1,
            firstIdx: i,
            lastTouchIdx: i,
            volWeight: volRatio,
            prominenceAtr: Math.min(postRally, preDrop) / safeAtr,
            sharpMoveAtr,
            sharpVelocity,
            sharpBars: postExtBars,
          });
        }
      }
    }
  }

  // 3) Keep latest untested level nearest to current price + prefer sharp post-level moves, filtering duplicates/inside noise
  const uniqueGap = Math.max(lastPrice * 0.0045, safeAtr * 0.8);
  const pickUniqueSide = (side: 'res' | 'sup'): UntestedPivot[] => {
    const sidePool = rawUntested.filter((p) => p.side === side);
    if (!sidePool.length) return [];

    // Identify the nearest/latest untested level to current price (preferring sharp move if two sit very close)
    const byClosestPrice = [...sidePool].sort(
      (a, b) => Math.abs(a.price - lastPrice) - Math.abs(b.price - lastPrice)
    );
    const nearestBandTop = Math.abs(byClosestPrice[0].price - lastPrice) + uniqueGap * 0.75;
    const latestAnchor =
      byClosestPrice
        .filter((p) => Math.abs(p.price - lastPrice) <= nearestBandTop)
        .sort((a, b) => b.sharpVelocity - a.sharpVelocity || b.firstIdx - a.firstIdx)[0] ||
      byClosestPrice[0];

    // Rank remaining candidates by sharp post-pivot price increase/decrease + recency + proximity
    const scoredRest = [...sidePool].sort((a, b) => {
      const distAtrA = Math.abs(a.price - lastPrice) / safeAtr;
      const distAtrB = Math.abs(b.price - lastPrice) / safeAtr;
      const recencyA = (a.firstIdx - startIdx) / Math.max(1, winLen);
      const recencyB = (b.firstIdx - startIdx) / Math.max(1, winLen);
      const rankA =
        a.sharpVelocity * 2.4 + a.sharpMoveAtr * 0.9 + recencyA * 0.6 + a.volWeight * 0.25 - distAtrA * 0.14;
      const rankB =
        b.sharpVelocity * 2.4 + b.sharpMoveAtr * 0.9 + recencyB * 0.6 + b.volWeight * 0.25 - distAtrB * 0.14;
      return rankB - rankA;
    });

    const chosen: UntestedPivot[] = [latestAnchor];
    for (const cand of scoredRest) {
      if (cand === latestAnchor) continue;
      if (chosen.some((x) => Math.abs(x.price - cand.price) < uniqueGap)) continue;
      chosen.push(cand);
      if (chosen.length >= 3) break;
    }
    return chosen.sort((a, b) => (side === 'res' ? a.price - b.price : b.price - a.price));
  };

  const resUnique = pickUniqueSide('res');
  const supUnique = pickUniqueSide('sup');
  const candidates: UntestedPivot[] = [];
  for (const cand of [...resUnique, ...supUnique]) {
    if (candidates.some((x) => Math.abs(x.price - cand.price) < uniqueGap)) continue;
    candidates.push(cand);
  }

  const zoneHalf = safeAtr * 0.28;
  const approachBand = safeAtr * 0.85;
  const minPullbackRequired = safeAtr * 0.5;

  const levels: MajorVolLevel[] = candidates.map((cl, idx) => {
    const isRes = cl.side === 'res';
    const lvl = cl.price;
    const scanStart = Math.max(cl.firstIdx + 3, n - 90);

    let liqUnsweptCount = 0;
    const liqSweptCount = 0;
    let reversalIdx: number | null = null;
    let reversalPrice: number | null = null;
    let pullbackPct: number | null = null;

    let i = scanStart;
    while (i < n - 1) {
      const bar = c[i];
      if (isRes) {
        // Price approached near untouched Resistance WITHOUT touching/testing the level, then pulled back
        if (bar.h >= lvl - approachBand && bar.h < lvl - touchBuffer) {
          let peakH = bar.h;
          let peakIdx = i;
          let maxPullback = 0;
          const lookFwd = Math.min(n - 1, i + 7);
          for (let j = i; j <= lookFwd; j++) {
            if (c[j].h > peakH) {
              peakH = c[j].h;
              peakIdx = j;
            }
            const pb = peakH - c[j].l;
            if (pb > maxPullback) maxPullback = pb;
          }
          if (maxPullback >= minPullbackRequired) {
            liqUnsweptCount++;
            reversalIdx = peakIdx;
            reversalPrice = peakH;
            pullbackPct = peakH > 0 ? (maxPullback / peakH) * 100 : null;
            i = peakIdx + 3;
            continue;
          }
        }
      } else {
        // Price dropped near untouched Support WITHOUT touching/testing the level, then bounced
        if (bar.l <= lvl + approachBand && bar.l > lvl + touchBuffer) {
          let troughL = bar.l;
          let troughIdx = i;
          let maxBounce = 0;
          const lookFwd = Math.min(n - 1, i + 7);
          for (let j = i; j <= lookFwd; j++) {
            if (c[j].l < troughL) {
              troughL = c[j].l;
              troughIdx = j;
            }
            const bounce = c[j].h - troughL;
            if (bounce > maxBounce) maxBounce = bounce;
          }
          if (maxBounce >= minPullbackRequired) {
            liqUnsweptCount++;
            reversalIdx = troughIdx;
            reversalPrice = troughL;
            pullbackPct = troughL > 0 ? (maxBounce / troughL) * 100 : null;
            i = troughIdx + 3;
            continue;
          }
        }
      }
      i++;
    }

    const totalTouches = 1;
    const distPct = ((lvl - lastPrice) / lastPrice) * 100;
    const distAtr = (lvl - lastPrice) / safeAtr;
    const trendAligned = (isRes && originalTrend === 1) || (!isRes && originalTrend === -1);
    const isTestingNow = Math.abs(distAtr) <= 0.75;
    const isSharpOrigin = cl.sharpMoveAtr >= 1.35;

    let liqState: MajorLevelLiquidityState = 'holding';
    if (liqUnsweptCount > 0) {
      liqState = 'untouched_breakout';
    } else if (isTestingNow) {
      liqState = 'testing';
    }

    // Breakout Probability Score (24% - 95%)
    let prob = 46;
    if (liqState === 'untouched_breakout') {
      prob += 20 + Math.min(10, (liqUnsweptCount - 1) * 5);
    } else if (isTestingNow) {
      prob += 6;
    }

    if (trendAligned) {
      prob += trendStrength === 'Strong' ? 18 : trendStrength === 'Moderate' ? 11 : 5;
    } else if (originalTrend !== 0) {
      prob -= 6;
    }

    if (volatilityRegime === 'Compressed (Squeeze)') prob += 8;
    else if (volatilityRegime === 'Expanding (High Vol)' && trendAligned) prob += 5;

    if (isTestingNow) prob += 5;
    prob += Math.min(9, Math.round(cl.sharpVelocity * 2.5));
    const breakoutProbPct = Math.round(clamp(prob, 24, 95));

    const strengthScore = Math.round(
      clamp(
        45 +
          Math.min(28, cl.sharpVelocity * 9) +
          (cl.volWeight >= 1.2 ? 12 : 4) +
          (liqState === 'untouched_breakout' ? 14 : 4),
        35,
        98
      )
    );

    const sideTag = isRes ? 'MAJOR R' : 'MAJOR S';
    const impulseNote = `${cl.sharpMoveAtr.toFixed(1)}× ATR sharp ${isRes ? 'drop' : 'surge'} in ${cl.sharpBars}b`;
    let shortLabel = `${sideTag} ${fp(lvl)} · ${isSharpOrigin ? 'Sharp ' : ''}Untested (${breakoutProbPct}%)`;
    let chartLabel = `${sideTag} ${fp(lvl)} · Untested`;
    let rationale = '';

    if (liqState === 'untouched_breakout' && trendAligned) {
      shortLabel = `${sideTag} · High Breakout ${breakoutProbPct}% (Untested)`;
      chartLabel = `${sideTag} ${fp(lvl)} · ${
        isRes ? 'High Breakout' : 'High Breakdown'
      } ${breakoutProbPct}% (Untested · Strong Trend)`;
      rationale = isRes
        ? `Untested Major Resistance ${fp(lvl)} (${impulseNote}) — price approached ${liqUnsweptCount}× and pulled back (${
            pullbackPct != null ? `-${pullbackPct.toFixed(2)}%` : 'short pullback'
          }) WITHOUT touching or sweeping liquidity above. Original ${trendStrength.toLowerCase()} uptrend remains intact (${breakoutProbPct}%).`
        : `Untested Major Support ${fp(lvl)} (${impulseNote}) — price approached ${liqUnsweptCount}× and bounced (${
            pullbackPct != null ? `+${pullbackPct.toFixed(2)}%` : 'short bounce'
          }) WITHOUT touching or sweeping liquidity below. Original ${trendStrength.toLowerCase()} downtrend remains intact (${breakoutProbPct}%).`;
    } else if (liqState === 'untouched_breakout') {
      shortLabel = `${sideTag} · Liq Untouched (${breakoutProbPct}%)`;
      chartLabel = `${sideTag} ${fp(lvl)} · Liq Untouched (${breakoutProbPct}%)`;
      rationale = `Untested level (${impulseNote}) — price reversed ${liqUnsweptCount}× ahead of ${fp(lvl)} without touching/sweeping it; resting liquidity remains intact ${isRes ? 'above' : 'below'}.`;
    } else if (isTestingNow) {
      shortLabel = `${sideTag} · First Test (${breakoutProbPct}%)`;
      chartLabel = `${sideTag} ${fp(lvl)} · First Test`;
      rationale = `Latest untested level ${fp(lvl)} (${impulseNote}) — approaching for its first test (±${fp(zoneHalf)} ATR band).`;
    } else {
      rationale = `Unique untested ${isRes ? 'resistance' : 'support'} followed by ${impulseNote} — never re-tested since formation.`;
    }

    return {
      id: `${cl.side}-${idx}-${Math.round(lvl * 100)}`,
      side: cl.side,
      price: lvl,
      zoneLow: lvl - zoneHalf,
      zoneHigh: lvl + zoneHalf,
      touches: totalTouches,
      firstIdx: cl.firstIdx,
      lastTouchIdx: reversalIdx ?? cl.lastTouchIdx,
      distPct,
      distAtr,
      liqState,
      liqUnsweptCount,
      liqSweptCount,
      reversalIdx,
      reversalPrice,
      pullbackPct,
      trendAligned,
      breakoutProbPct,
      strengthScore,
      chartLabel,
      shortLabel,
      rationale,
    };
  });

  // Sort levels from highest price to lowest price for clean display
  levels.sort((a, b) => b.price - a.price);

  const topBreakoutCandidate =
    [...levels]
      .sort((a, b) => {
        const scoreA =
          a.breakoutProbPct + (a.liqState === 'untouched_breakout' ? 20 : 0) + (a.trendAligned ? 12 : 0);
        const scoreB =
          b.breakoutProbPct + (b.liqState === 'untouched_breakout' ? 20 : 0) + (b.trendAligned ? 12 : 0);
        return scoreB - scoreA;
      })[0] || null;

  return {
    n,
    lastPrice,
    atr14: safeAtr,
    atrPct,
    bbWidthPct,
    bbPercentile,
    volatilityRegime,
    originalTrend,
    trendStrength,
    trendReason,
    levels,
    topBreakoutCandidate,
  };
}

export function getActiveBrokerProfile(): BrokerProfile {
  const list = readBrokerProfiles();
  const id = readActiveBrokerId();
  return list.find((b) => b.id === id) || list[0] || getDefaultBrokerById('dana');
}

function roundLvlPx(val: number, ref: number): number {
  if (!Number.isFinite(val)) return 0;
  const a = Math.abs(ref || val);
  const dec = a >= 1000 ? 2 : a >= 50 ? 2 : a >= 1 ? 3 : a >= 0.05 ? 4 : 6;
  return Number(val.toFixed(dec));
}

export function buildLevelVirtualTradePlan(params: {
  level: MajorVolLevel;
  majorLevels: MajorLevelAnalysisResult;
  sym: string;
  src: SymbolSource;
  extraStats?: ExtraStats | null;
  broker?: BrokerProfile;
  lotSize?: number;
  maxRiskUsd?: number;
  usdInr?: number;
}): LevelVirtualTradePlan {
  const {
    level,
    majorLevels,
    sym,
    src,
    extraStats,
    broker = getActiveBrokerProfile(),
    lotSize = 0.01,
    maxRiskUsd = 3,
    usdInr = 84.5,
  } = params;

  const entry = level.price;
  const atr = Math.max(majorLevels.atr14, entry * 0.0015);
  const currency = detectAssetCurrency(sym, src);
  const fxDivisor = currency === 'INR' ? usdInr : 1;

  const pos = computePositionMetrics({
    broker,
    symbol: sym,
    category: inferBrokerAssetCategory(sym),
    entryPrice: entry,
    lotSize,
  });

  const dollarPerPoint = pos.dollarPerPoint > 0 ? pos.dollarPerPoint / fxDivisor : (lotSize / fxDivisor);
  const effectiveQty = dollarPerPoint * fxDivisor;

  // Calculated structural SL distance around the level volatility zone
  const rawCalcDist = Math.max(atr * 0.72, (level.zoneHigh - level.zoneLow) * 1.25, entry * 0.0025);
  const calculatedSlDist = Math.min(atr * 1.65, rawCalcDist);
  const calculatedRiskUsd = calculatedSlDist * dollarPerPoint;

  // Rule: SL is minimum of $3 cap or Calculated SL
  const slMode: LevelVirtualTradePlan['slMode'] =
    calculatedRiskUsd <= maxRiskUsd ? 'CALCULATED' : 'CAPPED_3USD';
  const appliedRiskUsd = Math.min(maxRiskUsd, calculatedRiskUsd);
  const appliedSlDist =
    dollarPerPoint > 0 ? appliedRiskUsd / dollarPerPoint : calculatedSlDist;

  // Recommended primary direction from liquidity + trend state
  let recommendedSide: 'LONG' | 'SHORT' = 'LONG';
  if (level.side === 'res') {
    recommendedSide =
      level.liqState === 'untouched_breakout' && majorLevels.originalTrend >= 0
        ? 'LONG'
        : level.liqState === 'swept' || majorLevels.originalTrend < 0
          ? 'SHORT'
          : 'LONG';
  } else {
    recommendedSide =
      level.liqState === 'untouched_breakout' && majorLevels.originalTrend <= 0
        ? 'SHORT'
        : 'LONG';
  }

  // Collect candidate structural levels above and below entry to snap T1 cleanly
  const candidatePrices = [
    ...majorLevels.levels.map((l) => l.price),
    ...(extraStats ? extraStats.above.map((z) => z.p) : []),
    ...(extraStats ? extraStats.below.map((z) => z.p) : []),
  ].filter((p) => Number.isFinite(p) && p > 0);

  // 1) Above Target Scenario (LONG @ level, SL below, targets above)
  const minTargetDist = Math.max(appliedSlDist * 1.8, atr * 1.35, entry * 0.003);
  const maxSnapDist = Math.max(appliedSlDist * 4.5, atr * 3.5);
  const nextAbove = candidatePrices
    .filter((p) => p >= entry + Math.max(appliedSlDist * 1.4, atr * 0.85) && p <= entry + maxSnapDist)
    .sort((a, b) => a - b)[0];

  const aboveT1Dist = nextAbove != null ? Math.max(minTargetDist * 0.85, nextAbove - entry) : minTargetDist;
  const aboveT2Dist = Math.max(aboveT1Dist * 1.75, appliedSlDist * 3.6, atr * 2.75);

  const aboveT1 = roundLvlPx(entry + aboveT1Dist, entry);
  const aboveT2 = roundLvlPx(entry + aboveT2Dist, entry);
  const aboveSl = roundLvlPx(Math.max(entry * 0.05, entry - appliedSlDist), entry);
  const aboveRew1 = Math.max(0, (aboveT1 - entry) * dollarPerPoint);
  const aboveRew2 = Math.max(0, (aboveT2 - entry) * dollarPerPoint);

  // 2) Below Target Scenario (SHORT @ level, SL above, targets below)
  const nextBelow = candidatePrices
    .filter((p) => p <= entry - Math.max(appliedSlDist * 1.4, atr * 0.85) && p >= Math.max(entry * 0.1, entry - maxSnapDist))
    .sort((a, b) => b - a)[0];

  const belowT1Dist = nextBelow != null ? Math.max(minTargetDist * 0.85, entry - nextBelow) : minTargetDist;
  const belowT2Dist = Math.max(belowT1Dist * 1.75, appliedSlDist * 3.6, atr * 2.75);

  const belowT1 = roundLvlPx(Math.max(entry * 0.05, entry - belowT1Dist), entry);
  const belowT2 = roundLvlPx(Math.max(entry * 0.02, entry - belowT2Dist), entry);
  const belowSl = roundLvlPx(entry + appliedSlDist, entry);
  const belowRew1 = Math.max(0, (entry - belowT1) * dollarPerPoint);
  const belowRew2 = Math.max(0, (entry - belowT2) * dollarPerPoint);

  const safeRisk = appliedRiskUsd > 0 ? appliedRiskUsd : 0.0001;

  return {
    levelId: level.id,
    entryPrice: roundLvlPx(entry, entry),
    lotSize,
    brokerName: broker.name,
    pointsPerDollarAt001: pos.pointsPerDollarAt001,
    dollarPerPoint,
    effectiveQty,
    currency,
    marginBlockedUsd: pos.marginBlockedUsd / fxDivisor,
    estChargesUsd: pos.estChargesUsd / fxDivisor,
    calculatedSlDist,
    calculatedRiskUsd,
    appliedSlDist,
    appliedRiskUsd,
    slMode,
    recommendedSide,
    above: {
      side: 'LONG',
      stopLoss: aboveSl,
      target1: aboveT1,
      target2: aboveT2,
      rewardT1Usd: aboveRew1,
      rewardT2Usd: aboveRew2,
      netT1Usd: aboveRew1 - pos.estChargesUsd / fxDivisor,
      netT2Usd: aboveRew2 - pos.estChargesUsd / fxDivisor,
      rr1: Number((aboveRew1 / safeRisk).toFixed(2)),
      rr2: Number((aboveRew2 / safeRisk).toFixed(2)),
      moveT1Pct: entry > 0 ? ((aboveT1 - entry) / entry) * 100 : 0,
    },
    below: {
      side: 'SHORT',
      stopLoss: belowSl,
      target1: belowT1,
      target2: belowT2,
      rewardT1Usd: belowRew1,
      rewardT2Usd: belowRew2,
      netT1Usd: belowRew1 - pos.estChargesUsd / fxDivisor,
      netT2Usd: belowRew2 - pos.estChargesUsd / fxDivisor,
      rr1: Number((belowRew1 / safeRisk).toFixed(2)),
      rr2: Number((belowRew2 / safeRisk).toFixed(2)),
      moveT1Pct: entry > 0 ? ((entry - belowT1) / entry) * 100 : 0,
    },
  };
}


