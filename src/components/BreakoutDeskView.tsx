import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Briefcase, LineChart, Play, Star } from 'lucide-react';
import { SimPrefillTarget, SymbolSource } from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { downloadLocal, readStorageJson, writeStorageJson } from '../utils/format';
import { MAX_ALERT_AGE_MS, normalizeAlarmSymbol } from '../utils/alertDedupe';
import { playBreakoutAlertChime } from '../utils/sound';
import { atrArr, emaArr, rsiArr } from '../utils/indicators';
import { evaluateLocalSignalDecision } from '../utils/signalDecisionEngine';

function dedupeDeskAlertLogs(items: any[], now = Date.now()): any[] {
  const recent = (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item.t === 'number' && now - item.t <= MAX_ALERT_AGE_MS)
    .sort((a, b) => (b.t || 0) - (a.t || 0));
  const seen = new Set<string>();
  const out: any[] = [];
  for (const item of recent) {
    const key = normalizeAlarmSymbol(item.sym) || String(item.sym || '').toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.slice(0, 200);
}

interface BreakoutDeskViewProps {
  theme?: 'slate' | 'paper';
  onSelectSymbol?: (sym: string, src: SymbolSource, explicitTf?: string, explicitMkt?: 'spot' | 'fut') => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
}

const BASES = ['https://api.binance.com', 'https://data-api.binance.vision'];
const FB = ['https://fapi.binance.com'];

async function api(p: string, bases: string[] = BASES): Promise<any> {
  for (const b of bases) {
    try {
      const r = await fetch(b + p);
      if (r.ok) return await r.json();
    } catch (e) {}
  }
  throw new Error('Binance API unreachable');
}

const sma = (a: number[], i: number, p: number): number => {
  let s = 0;
  for (let j = i - p + 1; j <= i; j++) s += a[j];
  return s / p;
};

function wilder(a: number[], p: number): number[] {
  const o: number[] = [];
  let s = 0;
  a.forEach((x, i) => {
    if (i < p) {
      s += x;
      if (i === p - 1) o.push(s / p);
    } else {
      o.push((o[o.length - 1] * (p - 1) + x) / p);
    }
  });
  return o;
}

function adx(B: any[], p = 14) {
  const tr: number[] = [], pd: number[] = [], md: number[] = [];
  for (let i = 1; i < B.length; i++) {
    const u = B[i].h - B[i - 1].h, d = B[i - 1].l - B[i].l;
    pd.push(u > d && u > 0 ? u : 0);
    md.push(d > u && d > 0 ? d : 0);
    tr.push(Math.max(B[i].h - B[i].l, Math.abs(B[i].h - B[i - 1].c), Math.abs(B[i].l - B[i - 1].c)));
  }
  const sm = (a: number[]) => {
    const o: number[] = [];
    let s = 0;
    a.forEach((x, i) => {
      if (i < p) {
        s += x;
        if (i === p - 1) o.push(s);
      } else {
        o.push(o[o.length - 1] - o[o.length - 1] / p + x);
      }
    });
    return o;
  };
  const T = sm(tr), P = sm(pd), M = sm(md);
  const pdi = P.map((x, i) => 100 * x / (T[i] || 1));
  const mdi = M.map((x, i) => 100 * x / (T[i] || 1));
  const dx = pdi.map((x, i) => 100 * Math.abs(x - mdi[i]) / (x + mdi[i] || 1));
  const A = wilder(dx, p);
  return { adx: A[A.length - 1] || 0, pdi: pdi[pdi.length - 1] || 0, mdi: mdi[mdi.length - 1] || 0 };
}

const prep = (raw: any[], dir: number) =>
  raw.slice(0, -1).map((r, i) => ({
    t: +r[0] || i,
    o: dir * +r[1],
    h: dir > 0 ? +r[2] : -r[3],
    l: dir > 0 ? +r[3] : -r[2],
    c: dir * +r[4],
    v: +r[5],
    b: dir > 0 ? +r[9] : +r[5] - +r[9],
    closed: true,
  }));

function trendFromArrays(c: number[], e20: number[], e50: number[], idx: number) {
  return {
    ok: c[idx] > e20[idx] && e20[idx] > e50[idx],
    c50: c[idx] > e50[idx],
    up: e50[idx] > e50[Math.max(0, idx - 5)],
  };
}

function trendOf(B: any[]) {
  const c = B.map((x) => x.c);
  const e20 = emaArr(c, 20);
  const e50 = emaArr(c, 50);
  return trendFromArrays(c, e20, e50, c.length - 1);
}

function analyze(raw: any[], hraw: any[], btcOk: boolean | null, dir: number, riskUsd: number, btcRet: number | null) {
  const B = prep(raw, dir), n = B.length;
  if (n < 90) return null;
  const c = B.map((x) => x.c);
  const atrSeries = atrArr(B, 14);
  const atr = (i: number) => atrSeries[Math.max(0, i)] || 1e-9;
  const a = atr(n - 1);
  const pv: number[] = [];
  for (let i = 3; i < n - 3; i++) {
    let ok = 1;
    for (let j = i - 3; j <= i + 3; j++) if (j !== i && B[j].h >= B[i].h) { ok = 0; break; }
    if (ok) pv.push(i);
  }
  let best: any = null;
  for (const i of pv) {
    if (i > n - 6) continue;
    const L = B[i].h, touches = pv.filter((q) => Math.abs(B[q].h - L) <= 0.5 * a).length;
    let cand: any = null;
    for (let j = n - 1; j >= n - 4; j--) {
      if (c[j] > L && c[j - 1] <= L) {
        let mx = -Infinity;
        for (let q = i + 1; q < j; q++) mx = Math.max(mx, B[q].h);
        if (mx <= L + 0.3 * a) { cand = { k: j, brk: 1 }; break; }
      }
    }
    if (!cand && c[n - 1] <= L && L - c[n - 1] <= 0.6 * a && B.slice(i + 1).every((x) => x.c <= L))
      cand = { k: n - 1, brk: 0 };
    if (!cand) continue;
    cand.L = L;
    cand.i = i;
    cand.t = touches;
    cand.rank = (cand.brk ? 1000 : 0) + touches * 10 + i / n - (cand.brk ? 0 : (L - c[n - 1]) / a);
    if (!best || cand.rank > best.rank) best = cand;
  }
  if (!best) return null;
  const { L, k, brk, t: touches } = best, bk = B[k], ak = atr(k), rng = bk.h - bk.l || 1e-9, ck: any[] = [];
  let pts = 0, max = 0;
  const add = (name: string, m: number, f: number, note: string) => {
    f = Math.max(0, Math.min(1, f));
    pts += m * f;
    max += m;
    ck.push({ name, f, note });
  };
  const last = c[n - 1];
  const ea20 = emaArr(c, 20);
  const ea50 = emaArr(c, 50);
  add('Level quality', 10, touches >= 3 ? 1 : touches === 2 ? 0.8 : 0.4, touches + ' pivot touch(es) near level');
  const bey = (bk.c - L) / ak;
  add('Closed beyond level (not wick)', 10, brk ? (bey >= 0.15 ? 1 : 0.4) : 0, brk ? bey.toFixed(2) + ' ATR beyond' : 'no close beyond yet');
  const vol = sma(B.map((x) => x.v), k - 1, 20), vr = bk.v / vol;
  add('Volume vs 20-bar avg', 12, vr >= 1.5 ? 1 : vr >= 1.2 ? 0.5 : 0, vr.toFixed(2) + 'x (need ≥1.5x)');
  const tk = bk.b / bk.v;
  add('Buy-side pressure (taker)', 5, tk >= 0.55 ? 1 : tk >= 0.5 ? 0.5 : 0, (tk * 100).toFixed(0) + '% aggressive in direction');
  const body = Math.abs(bk.c - bk.o) / rng, pos = (bk.c - bk.l) / rng;
  add('Candle strength', 8, body >= 0.55 && pos >= 0.7 ? 1 : body >= 0.4 && pos >= 0.6 ? 0.5 : 0, 'body ' + (body * 100).toFixed(0) + '%, close at ' + (pos * 100).toFixed(0) + '% of range');
  add('Range expansion', 6, rng / ak >= 1.2 ? 1 : rng / ak >= 0.9 ? 0.5 : 0, (rng / ak).toFixed(2) + ' ATR range');
  const w: number[] = [];
  for (let i = 19; i <= k - 1; i++) {
    const m = sma(c, i, 20);
    let s = 0;
    for (let j = i - 19; j <= i; j++) s += (c[j] - m) ** 2;
    w.push(4 * Math.sqrt(s / 20) / Math.abs(m));
  }
  const ww = w.slice(-100), rk = ww.filter((x) => x <= ww[ww.length - 1]).length / ww.length;
  add('Pre-break squeeze (BB width)', 8, rk <= 0.35 ? 1 : rk <= 0.5 ? 0.5 : 0, 'width percentile ' + (rk * 100).toFixed(0) + '% (low = coiled)');
  const tt = trendFromArrays(c, ea20, ea50, k);
  add('Trend (EMA20>EMA50, price>EMA50)', 8, tt.ok ? (tt.up ? 1 : 0.7) : tt.c50 ? 0.4 : 0, tt.ok ? 'aligned' : 'not aligned');
  const ht = trendOf(prep(hraw, dir));
  add('Higher-TF trend agrees', 8, ht.ok ? 1 : ht.c50 ? 0.4 : 0, ht.ok ? 'aligned' : 'against / mixed');
  if (btcOk !== null) add('BTC filter', 5, btcOk ? 1 : 0, btcOk ? 'BTC supports direction' : 'BTC against direction');
  const rsiSeries = rsiArr(B, 14);
  const R = rsiSeries[k] ?? 50;
  add('RSI room (55–78)', 6, R >= 55 && R <= 78 ? 1 : (R > 78 && R <= 84) || (R >= 50 && R < 55) ? 0.4 : 0, 'RSI ' + R.toFixed(0));
  const D = adx(B.slice(0, k + 1));
  add('ADX ≥20 with +DI>-DI', 6, D.adx >= 20 && D.pdi > D.mdi ? 1 : D.pdi > D.mdi ? 0.4 : 0, 'ADX ' + D.adx.toFixed(0) + ', +DI ' + D.pdi.toFixed(0) + ' / -DI ' + D.mdi.toFixed(0));
  const failed = !!brk && last <= L;
  const ext = (last - L) / a;
  add('Not extended (chasing)', 6, !brk || failed ? 0 : ext <= 1.2 ? 1 : ext <= 2 ? 0.4 : 0, brk ? ext.toFixed(2) + ' ATR above level' : 'n/a');
  const fol = k < n - 1 ? (last > L && last >= bk.c - 0.5 * ak) : null;
  add('Follow-through / holding', 4, fol === null ? 0.5 : fol ? 1 : 0, fol === null ? 'breakout candle is the latest' : fol ? 'holding above level' : 'fell back toward level');
  let fails = 0;
  for (let i = best.i + 1; i < k - 1; i++) if (c[i] > L && c.slice(i + 1, i + 4).some((x) => x < L)) fails++;
  add('Few past fakeouts at level', 4, fails === 0 ? 1 : fails === 1 ? 0.5 : 0, fails + ' earlier failed break(s)');
  const e12 = emaArr(c, 12), e26 = emaArr(c, 26), ml = e12.map((v, i) => v - e26[i]), sg = emaArr(ml, 9), hs = ml.map((v, i) => v - sg[i]);
  add('MACD momentum rising', 5, hs[k] > 0 && hs[k] > hs[k - 1] ? 1 : hs[k] > 0 ? 0.5 : 0, 'histogram ' + (hs[k] > 0 ? 'supportive' : 'against') + (hs[k] > hs[k - 1] ? ', rising' : ', fading'));
  if (btcRet !== null) {
    const rs = c[n - 1] / c[n - 21] - 1, d = dir * (rs - btcRet);
    add('Relative strength vs BTC (20 bars)', 6, d > 0.02 ? 1 : d > 0 ? 0.5 : 0, ((rs - btcRet) * 100).toFixed(1) + '% vs BTC');
  }
  const ac = atr(k - 1) / atr(k - 20);
  add('Volatility contraction before break', 5, ac <= 0.85 ? 1 : ac <= 1 ? 0.5 : 0, 'ATR now / 20 bars ago = ' + ac.toFixed(2));
  const lage = k - best.i;
  add('Level age (older = stronger)', 4, lage >= 30 ? 1 : lage >= 15 ? 0.6 : 0.2, lage + ' bars old');
  const age = n - 1 - k;
  add('Freshness of breakout', 4, !brk ? 0.3 : age <= 1 ? 1 : age === 2 ? 0.6 : 0.3, brk ? age + ' bar(s) since break' : 'waiting for break');
  const entry = brk && !failed ? last : L,
    stop = brk ? Math.min(bk.l, L - 0.5 * ak) : L - 0.8 * a,
    risk = Math.max(entry - stop, 1e-12);
  const up = pv.map((q) => B[q].h).filter((h) => h > entry + 0.5 * a),
    nxt = up.length ? Math.min(...up) : null,
    target = nxt || entry + 2 * risk,
    rr = (target - entry) / risk;
  add('Room to next resistance (R:R)', 8, rr >= 2 ? 1 : rr >= 1.2 ? 0.5 : 0, (nxt ? 'next level' : 'no overhead level') + ', R:R ' + rr.toFixed(1));
  const o0 = Math.max(0, n - 110),
    CH = {
      cd: B.slice(o0).map((x) => [dir * x.o, dir > 0 ? x.h : -x.l, dir > 0 ? x.l : -x.h, dir * x.c, x.v]),
      e20: ea20.slice(o0).map((v) => dir * v),
      e50: ea50.slice(o0).map((v) => dir * v),
      k: k - o0,
      tl: pv.filter((q) => Math.abs(B[q].h - L) <= 0.5 * a && q >= o0).map((q) => q - o0),
    };
  const score = Math.round((pts / max) * 100);
  let st = brk ? (score >= 70 ? 'VALID' : score >= 50 ? 'WATCH' : 'FAKE') : 'NEAR';
  if (failed) st = 'FAKE';
  const veto = brk && (vr < 1 || tk < 0.45);
  if (veto && st === 'VALID') st = 'WATCH';
  return {
    dir,
    score,
    st,
    veto,
    ck,
    price: dir * last,
    level: dir * L,
    beyond: ((last - L) / Math.abs(L)) * 100,
    passed: ck.filter((x: any) => x.f >= 0.7).length,
    total: ck.length,
    ch: CH,
    plan: {
      entry: dir * entry,
      stop: dir * stop,
      target: dir * target,
      rr,
      qty: riskUsd / Math.abs(entry - stop),
      brk,
      failed,
    },
  };
}

const DEF_WL = 'BTC SOL ZEC XRP LINK ETH BNB BCH UNI AVAX ADA LTC ATOM DOT ALGO DOGE XAUT XAG CL XPD XPT NATGAS';
const COMSET = new Set('XAUT XAU PAXG XAG CL BZ XPD XPT NATGAS COPPER'.split(' '));
const MS: Record<string, number> = { '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };
const HTF: Record<string, string> = { '15m': '1h', '1h': '4h', '4h': '1d', '1d': '1w' };
const TFS = ['15m', '1h', '4h', '1d'];

export const BreakoutDeskView: React.FC<BreakoutDeskViewProps> = ({
  theme = 'slate',
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const [tf, setTf] = useState('1h');
  const [grp, setGrp] = useState('All');
  const [fst, setFst] = useState('All');
  const [minScore, setMinScore] = useState(40);
  const [minRr, setMinRr] = useState(0);
  const [query, setQuery] = useState('');
  const [shorts, setShorts] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');
  const [progress, setProgress] = useState(0);

  // Trade planner inputs
  const [riskUsd, setRiskUsd] = useState(2);
  const [leverage, setLeverage] = useState(10);
  const [feePct, setFeePct] = useState(0.05);

  // Settings & Watchlist
  const [watchlist, setWatchlist] = useState(DEF_WL);
  const [barsCount, setBarsCount] = useState(110);
  const [activePane, setActivePane] = useState<'scan' | 'chk' | 'bt' | 'log' | 'set'>('scan');
  const [soundOn, setSoundOn] = useState(true);

  // Data states
  const [resList, setResList] = useState<any[]>([]);
  const [mtfData, setMtfData] = useState<Record<string, number[]>>({});
  const [mktInfo, setMktInfo] = useState<any>({ list: [], total: 0, ok: 0 });
  const [scannedTf, setScannedTf] = useState('');
  const [failedList, setFailedList] = useState<string[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [sortConfig] = useState<{ k: string; d: number }>({ k: 'st', d: 1 });

  // Logs & Seen (1 latest row per symbol, max 2-day retention)
  const [logItems, setLogItems] = useState<any[]>(() =>
    dedupeDeskAlertLogs(readStorageJson('bd.log', []))
  );
  const [seenSet, setSeenSet] = useState<Set<string>>(() => new Set(readStorageJson('bd.seen', [])));
  const [autoScan, setAutoScan] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number>(60);

  const busyRef = useRef(false);
  const btBusyRef = useRef(false);
  const mountedRef = useRef(false);

  const [btStatus, setBtStatus] = useState('');
  const [btKpis, setBtKpis] = useState<any[]>([]);
  const [btEquityCurve, setBtEquityCurve] = useState<number[]>([]);
  const [btTrades, setBtTrades] = useState<any[]>([]);

  const watchSymbols = useMemo(() => {
    return [
      ...new Set(
        watchlist
          .toUpperCase()
          .split(/[\s,]+/)
          .map((s) => s.replace(/[^A-Z0-9]/g, '').replace(/USDT$/, ''))
          .filter(Boolean)
      ),
    ];
  }, [watchlist]);

  const kl = async (m: any, interval: string, limit: number) => {
    return api(`${m.fut ? '/fapi/v1' : '/api/v3'}/klines?symbol=${m.s}&interval=${interval}&limit=${limit}`, m.fut ? FB : BASES);
  };

  const resolveWatchlist = async () => {
    let spot: any[] = [], fut: any[] = [], ft: any[] = [], pi: any[] = [];
    const opt = async (p: string) => {
      try {
        return await api(p, FB);
      } catch {
        return [];
      }
    };
    const [a, b, c, d] = await Promise.all([
      api('/api/v3/ticker/24hr').catch(() => []),
      opt('/fapi/v1/exchangeInfo'),
      opt('/fapi/v1/ticker/24hr'),
      opt('/fapi/v1/premiumIndex'),
    ]);
    spot = a;
    fut = b.symbols || [];
    ft = c;
    pi = d;
    const sm = new Map(spot.filter((t: any) => +t.count > 0 && Date.now() - t.closeTime < 864e5).map((t: any) => [t.symbol, t]));
    const fs = new Set(fut.filter((y: any) => y.status === 'TRADING').map((y: any) => y.symbol));
    const fm = new Map(ft.map((t: any) => [t.symbol, t]));
    const fr = new Map(pi.map((t: any) => [t.symbol, +t.lastFundingRate]));
    const out: any[] = [], miss: string[] = [];
    for (const base of watchSymbols) {
      const s = base + 'USDT', isF = !sm.has(s);
      if (isF && !fs.has(s)) {
        miss.push(base);
        continue;
      }
      const t = isF ? fm.get(s) : sm.get(s);
      out.push({
        base,
        s,
        fut: isF,
        g: COMSET.has(base) ? 'Commodity' : 'Crypto',
        chg: t ? +t.priceChangePercent : null,
        qv: t ? +t.quoteVolume : null,
        fund: fs.has(s) && fr.has(s) ? fr.get(s) : null,
      });
    }
    return { out, miss };
  };

  const trendStateRaw = (raw: any[]) => {
    if (!raw || raw.length < 60) return 0;
    if (trendOf(prep(raw, 1)).ok) return 1;
    return trendOf(prep(raw, -1)).ok ? -1 : 0;
  };

  const runScan = useCallback(async () => {
    if (busyRef.current || btBusyRef.current) return;
    busyRef.current = true;
    setStatusMsg('Loading markets…');
    setProgress(3);
    try {
      const { out, miss } = await resolveWatchlist();
      if (!out.length) throw new Error('No watchlist symbol could be loaded');
      const btc = await kl({ s: 'BTCUSDT' }, tf, 200);
      const bok: Record<string, boolean> = {
        '1': trendOf(prep(btc, 1)).c50,
        '-1': trendOf(prep(btc, -1)).c50,
      };
      const bcl = btc.slice(0, -1).map((r: any) => +r[4]);
      const bret = bcl[bcl.length - 1] / bcl[bcl.length - 21] - 1;
      const res: any[] = [], mtf: Record<string, number[]> = {}, fail: string[] = [];
      let done = 0, idx = 0;
      const H = HTF[tf];
      const worker = async () => {
        while (idx < out.length) {
          const m = out[idx++];
          try {
            const need = [...new Set([...TFS, tf, H])], data: Record<string, any> = {};
            await Promise.all(
              need.map(async (i) => {
                try {
                  data[i] = await kl(m, i, 200);
                } catch (e) {
                  if (i === tf || i === H) throw e;
                }
              })
            );
            mtf[m.base] = TFS.map((i) => trendStateRaw(data[i]));
            for (const d of shorts ? [1, -1] : [1]) {
              const com = m.g === 'Commodity';
              const x = analyze(data[tf], data[H], com ? null : bok[d], d, 1, com || m.base === 'BTC' ? null : bret);
              if (x) {
                Object.assign(x, {
                  sym: m.base,
                  grp: m.g,
                  tf,
                  chg: m.chg,
                  fund: m.fund,
                  qv: m.qv,
                  fut: m.fut,
                  mtf: mtf[m.base],
                  agree: mtf[m.base].filter((v: number) => v === d).length,
                  bt: data[tf][data[tf].length - 2 - (x.ch.cd.length - 1 - x.ch.k)][0],
                });
                res.push(x);
              }
            }
          } catch {
            fail.push(m.base);
          }
          done++;
          setStatusMsg(`Scanning ${done}/${out.length}…`);
          setProgress((done / out.length) * 100);
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      if (fail.length === out.length) throw new Error('All candle requests failed');
      setResList(res);
      setMtfData(mtf);
      setFailedList([...miss.map((s) => s + ' (not found)'), ...fail.map((s) => s + ' (data failed)')]);
      setMktInfo({ list: out, total: watchSymbols.length, ok: out.length - fail.length });
      setScannedTf(tf);
      setStatusMsg('Updated ' + new Date().toLocaleTimeString());
      onToast?.('Breakout scan completed successfully');
    } catch (e: any) {
      setStatusMsg('Error: ' + (e?.message || 'Scan failed'));
      onToast?.(e?.message || 'Scan error');
    }
    setProgress(0);
    busyRef.current = false;
  }, [tf, shorts, watchSymbols, onToast]);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      runScan();
    }
  }, [runScan]);

  useEffect(() => {
    if (!autoScan) {
      setCountdownSec(60);
      return;
    }
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setCountdownSec((prev) => {
        if (prev <= 1) {
          runScan();
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [autoScan, runScan]);

  // Check alerts
  useEffect(() => {
    const nw = resList.filter(
      (x) =>
        x.st === 'VALID' &&
        x.score >= minScore &&
        x.plan.rr >= minRr &&
        !seenSet.has([x.sym, x.dir, x.tf, x.bt].join('|'))
    );
    if (!nw.length) return;
    const now = Date.now();
    const nextSeen = new Set(seenSet);
    const additions: any[] = [];
    for (const x of nw) {
      nextSeen.add([x.sym, x.dir, x.tf, x.bt].join('|'));
      additions.push({
        t: now,
        sym: x.sym,
        dir: x.dir,
        tf: x.tf,
        score: x.score,
        entry: x.plan.entry,
        stop: x.plan.stop,
        target: x.plan.target,
        rr: x.plan.rr,
      });
    }
    const trimmedLogs = dedupeDeskAlertLogs([...additions, ...logItems], now);
    setLogItems(trimmedLogs);
    writeStorageJson('bd.log', trimmedLogs);
    const trimmedSeen = new Set([...nextSeen].slice(-500));
    setSeenSet(trimmedSeen);
    writeStorageJson('bd.seen', [...trimmedSeen]);
    if (soundOn) {
      playBreakoutAlertChime();
    }
  }, [resList, minScore, minRr, soundOn, seenSet, logItems]);

  const rows = useMemo(() => {
    return resList
      .filter(
        (x) =>
          x.score >= minScore &&
          x.plan.rr >= minRr &&
          (grp === 'All' || x.grp === grp) &&
          (fst === 'All' || x.st === fst) &&
          x.sym.includes(query.toUpperCase())
      )
      .sort((a, b) => {
        const ord: Record<string, number> = { VALID: 0, WATCH: 1, NEAR: 2, FAKE: 3 };
        const val = (x: any, k: string) =>
          k === 'st' ? ord[x.st] : k === 'rr' ? x.plan.rr : x[k] ?? -Infinity;
        const u = val(a, sortConfig.k), v = val(b, sortConfig.k);
        return (u > v ? 1 : u < v ? -1 : 0) * sortConfig.d || b.score - a.score;
      });
  }, [resList, minScore, minRr, grp, fst, query, sortConfig]);

  useEffect(() => {
    if (!rows.some((r) => r.sym + '|' + r.dir === selectedKey) && rows.length) {
      setSelectedKey(rows[0].sym + '|' + rows[0].dir);
    }
  }, [rows, selectedKey]);

  const currentSetup = useMemo(() => {
    return rows.find((r) => r.sym + '|' + r.dir === selectedKey) || rows[0] || null;
  }, [rows, selectedKey]);

  // Backtest simulator
  const simulate = (raw: any[], hraw: any[], btc: any[], m: any, timeframe: string, dir: number, hold: number, fee: number) => {
    const trades: any[] = [], ms = MS[timeframe], hms = timeframe === '1d' ? 6048e5 : MS[HTF[timeframe]], closed = raw.slice(0, -1);
    const bi = new Map(btc.map((r: any, i: number) => [r[0], i]));
    let h = 0, free = 0;
    for (let t = 119; t < closed.length - 1; t++) {
      if (t < free) continue;
      const now = closed[t][0] + ms;
      while (h < hraw.length && hraw[h][0] + hms <= now) h++;
      if (h < 60) continue;
      let bok = null, bret = null;
      if (m.g !== 'Commodity') {
        const j = bi.get(closed[t][0]);
        if (j === undefined || j < 60) continue;
        const w = btc.slice(Math.max(0, j - 198), j + 2);
        if (w[w.length - 1][0] === closed[t][0]) w.push(w[w.length - 1]);
        bok = trendOf(prep(w, dir)).c50;
        if (m.base !== 'BTC') bret = +btc[j][4] / +btc[j - 20][4] - 1;
      }
      const win = closed.slice(Math.max(0, t - 198), t + 1);
      win.push(closed[t]);
      const hw = hraw.slice(Math.max(0, h - 99), h);
      hw.push(hw[hw.length - 1]);
      const x = analyze(win, hw, bok, dir, 1, bret);
      if (!x || x.st !== 'VALID' || x.ch.k !== x.ch.cd.length - 1) continue;
      const { entry, stop, target } = x.plan, risk = Math.abs(entry - stop);
      if (!(risk > 0)) continue;
      let exit = null, why = '', j = t + 1;
      for (; j < closed.length && j <= t + hold; j++) {
        const o = +closed[j][1], hi = +closed[j][2], lo = +closed[j][3];
        if (dir > 0 ? lo <= stop : hi >= stop) {
          exit = dir > 0 ? Math.min(o, stop) : Math.max(o, stop);
          why = 'Stop';
          break;
        }
        if (dir > 0 ? hi >= target : lo <= target) {
          exit = target;
          why = 'Target';
          break;
        }
      }
      if (exit === null) {
        if (j <= t + hold) break;
        j = t + hold;
        exit = +closed[j][4];
        why = 'Time';
      }
      trades.push({
        time: closed[t][0] + ms,
        sym: m.base,
        dir,
        score: x.score,
        entry,
        exit,
        why,
        bars: j - t,
        r: (dir * (exit - entry) - fee * (entry + exit)) / risk,
      });
      free = j;
    }
    return trades;
  };

  const runBacktest = async (all: boolean) => {
    if (btBusyRef.current || busyRef.current) return;
    if (!scannedTf && !all) {
      setBtStatus('Run a scan and select a setup first.');
      return;
    }
    btBusyRef.current = true;
    setBtStatus('Running backtest…');
    const tfChoice = scannedTf || tf;
    const holdBars = Math.max(1, Math.floor(barsCount || 48));
    const feeVal = Math.max(0, feePct || 0.05) / 100;
    const list = all ? mktInfo.list : mktInfo.list.filter((m: any) => m.base === currentSetup?.sym);
    const dirs = shorts ? [1, -1] : [1];
    try {
      const btc = await kl({ s: 'BTCUSDT' }, tfChoice, 1000);
      let tr: any[] = [], bad: string[] = [], i = 0;
      for (const m of list) {
        setBtStatus(`Testing ${m.base} (${++i}/${list.length})…`);
        try {
          const [r, h] = await Promise.all([kl(m, tfChoice, 1000), kl(m, HTF[tfChoice], 1000)]);
          for (const d of dirs) {
            await new Promise((z) => setTimeout(z, 5));
            tr = tr.concat(simulate(r, h, btc, m, tfChoice, d, holdBars, feeVal));
          }
        } catch {
          bad.push(m.base);
        }
      }
      tr.sort((a, b) => a.time - b.time);
      setBtTrades(tr);
      let eq = 0, peak = 0, dd = 0, gw = 0, gl = 0;
      const curve = [0];
      for (const t of tr) {
        eq += t.r;
        peak = Math.max(peak, eq);
        dd = Math.max(dd, peak - eq);
        curve.push(eq);
        if (t.r > 0) gw += t.r;
        else gl -= t.r;
      }
      setBtEquityCurve(curve);
      const n = tr.length;
      setBtKpis([
        ['Test', (all ? 'Watchlist' : list[0]?.base || 'Chart') + ' ' + tfChoice],
        ['Trades', n + (n < 30 ? ' (small sample)' : '')],
        ['Win rate', n ? (tr.filter((t) => t.r > 0).length / n * 100).toFixed(0) + '%' : '0%'],
        ['Avg R / trade', n ? (eq / n).toFixed(2) : '0'],
        ['Total R', eq.toFixed(1)],
        ['Profit factor', gl ? (gw / gl).toFixed(2) : 'no losses'],
        ['Max drawdown (R)', dd.toFixed(1)],
      ]);
      setBtStatus(`Done. Fee ${(feeVal * 100).toFixed(3)}% per side.${bad.length ? ' Failed: ' + bad.join(', ') : ''}`);
    } catch (e: any) {
      setBtStatus('Error: ' + (e?.message || 'Backtest failed'));
    }
    btBusyRef.current = false;
  };

  const exportCsv = () => {
    if (!rows.length) return;
    const h = 'symbol,direction,timeframe,price,level,score,status,veto,rr,entry,stop,target,mtf_agree,change_24h,funding';
    const body = rows.map((x) =>
      [
        x.sym,
        x.dir > 0 ? 'LONG' : 'SHORT',
        x.tf,
        x.price,
        x.level,
        x.score,
        x.st,
        x.veto,
        x.plan.rr.toFixed(2),
        x.plan.entry,
        x.plan.stop,
        x.plan.target,
        x.agree,
        x.chg ?? '',
        x.fund ?? '',
      ].join(',')
    );
    downloadLocal('breakout-scan.csv', [h, ...body].join('\n'), 'text/csv');
  };

  const { watchlist: savedWatchlist, addWatchlistItem, addHolding, addSimAlert } = useAppData();

  const deskWatchSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of savedWatchlist) s.add(w.symbol.toUpperCase());
    return s;
  }, [savedWatchlist]);

  const toPairSym = (x: any) => (x.sym.endsWith('USDT') ? x.sym : `${x.sym}USDT`);

  const handleDeskWatch = async (x: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const pair = toPairSym(x);
    await addWatchlistItem({
      symbol: pair,
      source: 'bn',
      label: x.sym,
      notes: `${x.dir > 0 ? 'LONG' : 'SHORT'} Breakout Desk (${x.tf})`,
    });
    onToast?.(`Pinned ${pair} to Watchlist.`);
  };

  const handleDeskPortfolio = async (x: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const pair = toPairSym(x);
    await addHolding({
      symbol: pair,
      source: 'bn',
      name: x.sym,
      assetClass: x.grp === 'Commodity' ? 'Commodity' : 'Crypto',
      qty: 1,
      avgCost: x.price,
      currency: 'USD',
      stopLoss: x.plan?.stop,
      targetPrice: x.plan?.target,
      notes: `Breakout Desk ${x.tf}`,
    });
    onToast?.(`Added 1 ${x.sym} to Portfolio @ $${Number(x.price).toFixed(2)}`);
  };

  const handleDeskAlert = async (x: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const pair = toPairSym(x);
    const dir = x.price >= x.level ? 'BELOW' : 'ABOVE';
    await addSimAlert({
      symbol: pair,
      source: 'bn',
      targetPrice: Number(x.level),
      direction: dir,
      label: `Desk ${x.dir > 0 ? 'LONG' : 'SHORT'} (${x.tf})`,
      sound: true,
    });
    onToast?.(`Armed Breakout Alert on ${pair} ${dir === 'ABOVE' ? '≥' : '≤'} ${Number(x.level).toFixed(2)}`);
  };

  const handleDeskSimulate = (x: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const pair = toPairSym(x);
    onSimulateSymbol?.({
      sym: pair,
      src: 'bn',
      side: x.dir > 0 ? 'LONG' : 'SHORT',
      entryPrice: Number(x.plan?.entry || x.price),
      stopLoss: Number(x.plan?.stop),
      takeProfit: Number(x.plan?.target),
      mode: 'replace',
    });
  };

  const isDark = theme === 'slate';

  return (
    <div className={`p-3 text-xs font-sans select-none ${isDark ? 'text-slate-200' : 'text-slate-900'}`}>
      {/* Top Bar */}
      <div className={`flex flex-wrap gap-2 items-center p-2 rounded-xl mb-2 border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
        <span className="font-extrabold text-sm px-1">Breakout Desk</span>
        <label className="flex gap-1 items-center">
          TF{' '}
          <select value={tf} onChange={(e) => setTf(e.target.value)} className="border rounded px-1.5 py-0.5 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700">
            <option>15m</option>
            <option>1h</option>
            <option>4h</option>
            <option>1d</option>
          </select>
        </label>
        <label className="flex gap-1 items-center">
          Group{' '}
          <select value={grp} onChange={(e) => setGrp(e.target.value)} className="border rounded px-1.5 py-0.5 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700">
            <option>All</option>
            <option>Crypto</option>
            <option>Commodity</option>
          </select>
        </label>
        <label className="flex gap-1 items-center">
          Status{' '}
          <select value={fst} onChange={(e) => setFst(e.target.value)} className="border rounded px-1.5 py-0.5 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700">
            <option>All</option>
            <option>VALID</option>
            <option>WATCH</option>
            <option>NEAR</option>
            <option>FAKE</option>
          </select>
        </label>
        <label className="flex gap-1 items-center">
          Min score <input type="number" value={minScore} onChange={(e) => setMinScore(+e.target.value)} className="w-14 border rounded px-1 text-center bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700" />
        </label>
        <label className="flex gap-1 items-center">
          Min R:R <input type="number" value={minRr} step={0.5} min={0} onChange={(e) => setMinRr(+e.target.value)} className="w-14 border rounded px-1 text-center bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700" />
        </label>
        <input placeholder="Search symbol" size={12} value={query} onChange={(e) => setQuery(e.target.value)} className="border rounded px-1.5 py-0.5 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700" />
        <label className="flex gap-1 items-center">
          <input type="checkbox" checked={shorts} onChange={(e) => setShorts(e.target.checked)} /> Shorts
        </label>
        <label className="flex gap-1 items-center">
          <input type="checkbox" checked={autoScan} onChange={(e) => setAutoScan(e.target.checked)} /> Auto scan (1m)
        </label>
        {autoScan && <span className="text-slate-400 text-[11px]">Next in {countdownSec}s</span>}
        <button onClick={runScan} className="bg-blue-600 hover:bg-blue-500 text-white font-semibold px-3 py-1 rounded transition">
          Scan
        </button>
        <span className="text-slate-400 text-[11px] ml-auto">{statusMsg}</span>
      </div>

      {progress > 0 && <div className="h-0.5 bg-blue-600 transition-all duration-200 mb-1" style={{ width: `${progress}%` }} />}

      {/* KPI Summary */}
      {scannedTf && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 mb-2">
          <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <small className="text-slate-400 block text-[10px]">Loaded</small>
            <b className="text-sm">{mktInfo.ok}/{mktInfo.total}</b>
          </div>
          <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <small className="text-slate-400 block text-[10px]">Valid</small>
            <b className="text-sm text-green-500">{resList.filter((x) => x.st === 'VALID').length}</b>
          </div>
          <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <small className="text-slate-400 block text-[10px]">Watch</small>
            <b className="text-sm text-yellow-500">{resList.filter((x) => x.st === 'WATCH').length}</b>
          </div>
          <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <small className="text-slate-400 block text-[10px]">Near breakout</small>
            <b className="text-sm text-blue-500">{resList.filter((x) => x.st === 'NEAR').length}</b>
          </div>
          <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <small className="text-slate-400 block text-[10px]">Fake risk</small>
            <b className="text-sm text-red-500">{resList.filter((x) => x.st === 'FAKE').length}</b>
          </div>
          <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <small className="text-slate-400 block text-[10px]">1h breadth</small>
            <b className="text-sm">
              <span className="text-green-500">{Object.values(mtfData).filter((v: any) => v[1] > 0).length}▲</span>{' '}
              <span className="text-red-500">{Object.values(mtfData).filter((v: any) => v[1] < 0).length}▼</span>
            </b>
          </div>
        </div>
      )}

      {/* Main Chart & Planner */}
      <div className={`p-2 rounded-xl mb-2 border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
        <div className="flex justify-between items-center mb-1 px-1">
          <span className="font-bold">{currentSetup ? `${currentSetup.sym} (${currentSetup.dir > 0 ? 'LONG' : 'SHORT'})` : scannedTf ? 'No setup to chart' : 'Press Scan'}</span>
          <div className="flex gap-2 items-center">
            <label className="text-[11px] text-slate-400">
              Bars{' '}
              <select value={barsCount} onChange={(e) => setBarsCount(+e.target.value)} className="border rounded px-1 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700">
                <option value={60}>60</option>
                <option value={110}>110</option>
                <option value={180}>180</option>
              </select>
            </label>
            <button
              onClick={() => {
                if (rows.length) {
                  const best = rows.slice().sort((a, b) => (['VALID', 'WATCH', 'NEAR', 'FAKE'].indexOf(a.st) - ['VALID', 'WATCH', 'NEAR', 'FAKE'].indexOf(b.st)) || b.score - a.score)[0];
                  if (best) setSelectedKey(best.sym + '|' + best.dir);
                }
              }}
              className="border rounded px-2 py-0.5 hover:border-blue-500 transition"
            >
              Best setup
            </button>
          </div>
        </div>
        <div className="text-[11px] text-slate-400 px-1 min-h-[16px]"></div>
        {/* SVG Chart Render */}
        <div className="w-full h-[320px] relative overflow-hidden flex items-center justify-center">
          {currentSetup && currentSetup.ch ? (
            <svg viewBox={`0 0 800 320`} width="100%" height="100%" preserveAspectRatio="none">
              {(() => {
                const C = currentSetup.ch;
                const cd = C.cd;
                if (!cd || !cd.length) return null;
                const minP = Math.min(...cd.map((c: any) => c[2]), currentSetup.level, currentSetup.plan.stop);
                const maxP = Math.max(...cd.map((c: any) => c[1]), currentSetup.level, currentSetup.plan.target);
                const rng = maxP - minP || 1e-9;
                const getY = (val: number) => 280 - ((val - minP) / rng) * 240;
                const getX = (i: number) => 30 + (i / cd.length) * 720;
                const bw = 720 / cd.length * 0.7;
                return (
                  <>
                    {cd.map((c: any, i: number) => {
                      const col = c[3] >= c[0] ? '#16a34a' : '#dc2626';
                      const x = getX(i);
                      return (
                        <g key={i}>
                          <line x1={x} x2={x} y1={getY(c[1])} y2={getY(c[2])} stroke={col} strokeWidth="1" />
                          <rect x={x - bw / 2} y={getY(Math.max(c[0], c[3]))} width={bw} height={Math.max(1, Math.abs(getY(c[0]) - getY(c[3])))} fill={col} />
                        </g>
                      );
                    })}
                    <line x1="0" x2="800" y1={getY(currentSetup.level)} y2={getY(currentSetup.level)} stroke="#2563eb" strokeWidth="1.5" strokeDasharray="4 2" />
                    <line x1="0" x2="800" y1={getY(currentSetup.plan.entry)} y2={getY(currentSetup.plan.entry)} stroke="#6b7280" strokeWidth="1" strokeDasharray="2 2" />
                    <line x1="0" x2="800" y1={getY(currentSetup.plan.stop)} y2={getY(currentSetup.plan.stop)} stroke="#dc2626" strokeWidth="1" />
                    <line x1="0" x2="800" y1={getY(currentSetup.plan.target)} y2={getY(currentSetup.plan.target)} stroke="#16a34a" strokeWidth="1" />
                  </>
                );
              })()}
            </svg>
          ) : (
            <span className="text-slate-400">Select a setup to view chart</span>
          )}
        </div>
        <div className="flex gap-3 text-[11px] text-slate-400 px-1 mt-1 flex-wrap">
          <span><i className="inline-block w-3 h-1 bg-blue-600 mr-1"></i>Level</span>
          <span><i className="inline-block w-3 h-1 bg-slate-500 mr-1"></i>Entry</span>
          <span><i className="inline-block w-3 h-1 bg-red-600 mr-1"></i>Stop</span>
          <span><i className="inline-block w-3 h-1 bg-green-600 mr-1"></i>Target</span>
          <span><i className="inline-block w-3 h-1 bg-amber-500 mr-1"></i>EMA20</span>
          <span><i className="inline-block w-3 h-1 bg-purple-500 mr-1"></i>EMA50</span>
        </div>
      </div>

      {/* Trade Planner */}
      <div className={`p-3 rounded-xl mb-2 border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="font-bold">Trade planner</div>
          {currentSetup && (
            <div className="flex flex-wrap items-center gap-1.5">
              {onSimulateSymbol && (
                <button
                  type="button"
                  onClick={(e) => handleDeskSimulate(currentSetup, e)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-semibold cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  <span>Simulate {currentSetup.dir > 0 ? 'LONG' : 'SHORT'}</span>
                </button>
              )}
              {onSelectSymbol && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectSymbol(
                      toPairSym(currentSetup),
                      'bn',
                      currentSetup.tf,
                      currentSetup.fut ? 'fut' : 'spot'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 font-semibold cursor-pointer"
                >
                  <LineChart className="w-3 h-3" />
                  <span>Open Full Chart</span>
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-3 flex-wrap mb-2">
          <label className="flex gap-1 items-center">
            Risk $ <input type="number" value={riskUsd} step={0.5} min={0} onChange={(e) => setRiskUsd(+e.target.value)} className="w-16 border rounded px-1" />
          </label>
          <label className="flex gap-1 items-center">
            Leverage <input type="number" value={leverage} min={1} onChange={(e) => setLeverage(+e.target.value)} className="w-16 border rounded px-1" />
          </label>
          <label className="flex gap-1 items-center">
            Fee %/side <input type="number" value={feePct} step={0.01} min={0} onChange={(e) => setFeePct(+e.target.value)} className="w-16 border rounded px-1" />
          </label>
        </div>
        {currentSetup ? (
          (() => {
            const p = currentSetup.plan;
            const dist = Math.abs(p.entry - p.stop);
            const perUnit = dist + (feePct / 100) * (p.entry + p.stop);
            const qty = riskUsd / perUnit;
            const notional = qty * p.entry;
            const margin = notional / leverage;
            const gain = qty * (Math.abs(p.target - p.entry) - (feePct / 100) * (p.entry + p.target));
            const liq = p.entry * (1 - currentSetup.dir / leverage);
            const unsafe = leverage > 1 && currentSetup.dir * (liq - p.stop) >= 0;
            const kv = (a: string, b: string) => (
              <div key={a} className="flex justify-between py-1 border-b border-dashed border-slate-700/50">
                <span className="text-slate-400">{a}</span>
                <b className={isDark ? 'text-slate-200' : 'text-slate-900'}>{b}</b>
              </div>
            );
            return (
              <div>
                {kv(p.failed ? 'Failed break (if reclaimed)' : p.brk ? 'Setup' : 'Setup (if it breaks)', currentSetup.sym + ' ' + (currentSetup.dir > 0 ? 'LONG' : 'SHORT'))}
                {kv('Entry', p.entry.toFixed(2))}
                {kv('Stop', p.stop.toFixed(2) + ' (' + ((dist / p.entry) * 100).toFixed(2) + '%)')}
                {kv('Target 1R', (p.entry + currentSetup.dir * dist).toFixed(2))}
                {kv('Final target', p.target.toFixed(2))}
                {kv('R:R before fees', p.rr.toFixed(2))}
                {kv('Quantity', (qty >= 1 ? qty.toFixed(2) : qty.toPrecision(3)) + ' ' + currentSetup.sym)}
                {kv('Position value', '$' + notional.toFixed(2))}
                {kv('Margin at ' + leverage + '×', '$' + margin.toFixed(2))}
                {kv('Loss at stop, with fees', '$' + riskUsd.toFixed(2))}
                {kv('Profit at target, after fees', '$' + gain.toFixed(2))}
                {kv('Est. liquidation', leverage > 1 ? liq.toFixed(2) : '–')}
                {unsafe && <div className="text-red-500 font-semibold mt-1">⚠ Estimated liquidation comes before your stop.</div>}
              </div>
            );
          })()
        ) : (
          <div className="text-slate-400">Select a setup.</div>
        )}
      </div>

      {/* Bottom Tabs & Pane */}
      <div className={`p-3 rounded-xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
        <div className="flex gap-2 mb-3 flex-wrap items-center">
          {(['scan', 'chk', 'bt', 'log', 'set'] as const).map((p) => (
            <button
              key={p}
              onClick={() => setActivePane(p)}
              className={`px-3 py-1 rounded font-semibold transition ${activePane === p ? 'bg-blue-600 text-white' : 'border hover:border-blue-500'}`}
            >
              {p === 'scan' ? 'Scanner' : p === 'chk' ? 'Checks' : p === 'bt' ? 'Backtest' : p === 'log' ? 'Alert log' : 'Settings & help'}
            </button>
          ))}
          <button onClick={exportCsv} className="ml-auto border rounded px-2.5 py-1 hover:border-blue-500 font-semibold">
            Export CSV
          </button>
        </div>

        {/* Scanner Pane */}
        {activePane === 'scan' && (
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={`border-b ${isDark ? 'border-slate-700 text-slate-400 bg-slate-900' : 'border-slate-200 text-slate-500 bg-white'}`}>
                  {['Symbol', 'Dir', 'Price', '24h %', 'Level', 'Beyond', 'Score', 'Status', 'Gate', 'R:R', 'MTF', 'Funding', '24h Vol', 'Passed', 'Actions'].map((h, i) => (
                    <th key={i} className={`py-2 px-2 sticky top-0 cursor-pointer font-semibold ${i === 14 ? 'text-right' : ''}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length ? (
                  rows.map((x) => {
                    const k = x.sym + '|' + x.dir;
                    const pairSym = toPairSym(x);
                    return (
                      <tr
                        key={k}
                        onClick={() => setSelectedKey(k)}
                        className={`cursor-pointer border-b transition ${selectedKey === k ? (isDark ? 'bg-slate-800' : 'bg-blue-50') : isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'}`}
                      >
                        <td className="py-2 px-2 font-bold">
                          {x.sym} {x.fut && <span className="text-[10px] text-slate-400">PERP</span>}
                        </td>
                        <td className={`py-2 px-2 font-semibold ${x.dir > 0 ? 'text-green-500' : 'text-red-500'}`}>{x.dir > 0 ? 'LONG' : 'SHORT'}</td>
                        <td className="py-2 px-2">{x.price.toFixed(2)}</td>
                        <td className={`py-2 px-2 ${x.chg >= 0 ? 'text-green-500' : 'text-red-500'}`}>{x.chg != null ? x.chg.toFixed(2) + '%' : '–'}</td>
                        <td className="py-2 px-2">{x.level.toFixed(2)}</td>
                        <td className="py-2 px-2">{x.beyond > 0 ? '+' : ''}{x.beyond.toFixed(2)}%</td>
                        <td className="py-2 px-2 font-bold">{x.score}</td>
                        <td className="py-2 px-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${x.st === 'VALID' ? 'bg-green-100 text-green-800' : x.st === 'WATCH' ? 'bg-yellow-100 text-yellow-800' : x.st === 'NEAR' ? 'bg-blue-100 text-blue-800' : 'bg-red-100 text-red-800'}`}>
                            {x.st}
                          </span>
                        </td>
                        <td className="py-2 px-2 font-mono text-[10.5px] whitespace-nowrap">
                          {(() => {
                            const isBull = x.dir > 0;
                            const fundPct = x.fund != null ? x.fund * 100 : null;
                            const crowded =
                              fundPct != null &&
                              ((isBull && fundPct >= 0.06) || (!isBull && fundPct <= -0.05));
                            const g = evaluateLocalSignalDecision({
                              symbol: pairSym,
                              tf: x.tf || '1h',
                              horizon: 'short',
                              horizonLabel: x.tf || '1h',
                              currentPrice: x.plan.entry,
                              regime: x.st === 'VALID' ? (isBull ? 'Trending Bull' : 'Trending Bear') : x.st === 'FAIL' ? 'Range / Chop' : 'Breakout Watch',
                              bias: isBull ? 'BULLISH' : 'BEARISH',
                              confidencePct: x.score,
                              compositeScore: x.dir * Math.round((x.score - 30) * 1.1),
                              divergenceKind: x.plan.failed ? (isBull ? 'Regular Bearish' : 'Regular Bullish') : 'None',
                              factors: [
                                { name: 'Score', category: 'structure', score: x.dir * Math.min(90, x.score), weight: 35, signal: isBull ? 'Bullish' : 'Bearish', detail: '' },
                                { name: 'MTF', category: 'trend', score: x.dir * ((x.agree - 2) * 35), weight: 35, signal: x.agree >= 3 ? (isBull ? 'Bullish' : 'Bearish') : 'Neutral', detail: `${x.agree}/4` },
                                { name: 'Checks', category: 'flow', score: x.dir * Math.round(((x.passed / Math.max(1, x.total)) - 0.5) * 140), weight: 30, signal: isBull ? 'Bullish' : 'Bearish', detail: `${x.passed}/${x.total}` },
                              ],
                              plans: [
                                {
                                  tag: 'Primary Plan',
                                  title: x.st,
                                  bias: isBull ? 'LONG' : 'SHORT',
                                  probabilityPct: x.score,
                                  entryZone: String(x.plan.entry),
                                  stopLoss: x.plan.stop,
                                  target1: x.plan.target,
                                  target2: x.plan.target,
                                  rrText: `1 : ${x.plan.rr.toFixed(2)}`,
                                },
                              ],
                            });
                            const takePct = Math.round(g.decisions.takeSignal.probability * 100);
                            const fakeout = g.decisions.fakeoutRisk.score.toFixed(1);
                            return (
                              <span
                                title={`Fakeout ${fakeout}/3 · ${g.decisions.recommendedAction.choice}${crowded ? ' · Crowded funding risk' : ''}`}
                                className={`px-1.5 py-0.5 rounded font-semibold ${
                                  crowded
                                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                    : takePct >= 60
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : takePct >= 45
                                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                        : 'bg-slate-500/10 text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {takePct}%{crowded ? ' ⚠' : ''}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-2 px-2">{x.plan.rr.toFixed(1)}</td>
                        <td className="py-2 px-2">{x.agree}/4</td>
                        <td className="py-2 px-2">{x.fund != null ? (x.fund * 100).toFixed(4) + '%' : '–'}</td>
                        <td className="py-2 px-2">{x.qv != null ? (x.qv / 1e6).toFixed(1) + 'M' : '–'}</td>
                        <td className="py-2 px-2">{x.passed}/{x.total}</td>
                        <td className="py-2 px-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => void handleDeskWatch(x, e)}
                              title="Pin to Watchlist"
                              className={`p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700 cursor-pointer ${
                                deskWatchSet.has(pairSym) ? 'text-amber-500' : 'text-slate-400'
                              }`}
                            >
                              <Star className={`w-3.5 h-3.5 ${deskWatchSet.has(pairSym) ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => void handleDeskPortfolio(x, e)}
                              title="Add to Portfolio"
                              className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700 text-slate-400 cursor-pointer"
                            >
                              <Briefcase className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => void handleDeskAlert(x, e)}
                              title="Arm Breakout Alert"
                              className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700 text-slate-400 cursor-pointer"
                            >
                              <Bell className="w-3.5 h-3.5" />
                            </button>
                            {onSimulateSymbol && (
                              <button
                                type="button"
                                onClick={(e) => handleDeskSimulate(x, e)}
                                title="Simulate setup in Paper Simulator"
                                className="px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-semibold cursor-pointer inline-flex items-center gap-0.5"
                              >
                                <Play className="w-3 h-3" />
                                <span>Sim</span>
                              </button>
                            )}
                            {onSelectSymbol && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectSymbol(pairSym, 'bn', x.tf, x.fut ? 'fut' : 'spot');
                                }}
                                title="Open main chart"
                                className="px-1.5 py-0.5 rounded bg-blue-600 text-white hover:bg-blue-700 font-semibold cursor-pointer inline-flex items-center gap-0.5"
                              >
                                <LineChart className="w-3 h-3" />
                                <span>Chart</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={14} className="py-4 text-center text-slate-400">
                      {scannedTf ? 'No setup matches the filters.' : 'Press Scan. Click a row to chart it.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Checks Pane */}
        {activePane === 'chk' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {currentSetup ? (
              currentSetup.ck.map((c: any, i: number) => (
                <div key={i} className={`p-2.5 rounded border flex gap-2 items-start ${isDark ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-slate-50'}`}>
                  <span className="text-base">{c.f >= 0.7 ? '✅' : c.f > 0 ? '🟡' : '❌'}</span>
                  <div>
                    <div className="font-semibold">{c.name}</div>
                    <div className="text-[11px] text-slate-400">{c.note}</div>
                  </div>
                </div>
              ))
            ) : (
              <span className="text-slate-400">Select a setup.</span>
            )}
          </div>
        )}

        {/* Backtest Pane */}
        {activePane === 'bt' && (
          <div>
            <div className="flex gap-2 mb-3 flex-wrap items-center">
              <button onClick={() => runBacktest(false)} className="bg-blue-600 hover:bg-blue-500 text-white font-semibold px-3 py-1 rounded transition">
                Test charted symbol
              </button>
              <button onClick={() => runBacktest(true)} className="border rounded px-3 py-1 font-semibold hover:border-blue-500 transition">
                Test whole watchlist
              </button>
              <label className="text-[11px] text-slate-400 flex gap-1 items-center">
                Max hold (bars) <input type="number" value={barsCount} onChange={(e) => setBarsCount(+e.target.value)} className="w-16 border rounded px-1" />
              </label>
              <span className="text-slate-400 text-[11px]">{btStatus}</span>
            </div>
            {btKpis.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2 mb-3">
                {btKpis.map(([a, b], idx) => (
                  <div key={idx} className={`p-2 rounded border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                    <small className="text-slate-400 block text-[10px]">{a}</small>
                    <b className="text-sm">{b}</b>
                  </div>
                ))}
              </div>
            )}
            <div className="overflow-x-auto max-h-[300px]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={`border-b ${isDark ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-500'}`}>
                    <th className="py-2 px-2">Time</th>
                    <th className="py-2 px-2">Symbol</th>
                    <th className="py-2 px-2">Dir</th>
                    <th className="py-2 px-2">Score</th>
                    <th className="py-2 px-2">Entry</th>
                    <th className="py-2 px-2">Exit</th>
                    <th className="py-2 px-2">Reason</th>
                    <th className="py-2 px-2">Bars</th>
                    <th className="py-2 px-2">R</th>
                  </tr>
                </thead>
                <tbody>
                  {btTrades.length ? (
                    btTrades.slice().reverse().map((t, i) => (
                      <tr key={i} className={`border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                        <td className="py-1.5 px-2">{new Date(t.time).toLocaleString()}</td>
                        <td className="py-1.5 px-2 font-bold">{t.sym}</td>
                        <td className={`py-1.5 px-2 font-semibold ${t.dir > 0 ? 'text-green-500' : 'text-red-500'}`}>{t.dir > 0 ? 'LONG' : 'SHORT'}</td>
                        <td className="py-1.5 px-2">{t.score}</td>
                        <td className="py-1.5 px-2">{t.entry.toFixed(2)}</td>
                        <td className="py-1.5 px-2">{t.exit.toFixed(2)}</td>
                        <td className="py-1.5 px-2">{t.why}</td>
                        <td className="py-1.5 px-2">{t.bars}</td>
                        <td className={`py-1.5 px-2 font-bold ${t.r > 0 ? 'text-green-500' : 'text-red-500'}`}>{t.r.toFixed(2)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={9} className="py-4 text-center text-slate-400">
                        No backtest results yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Alert Log Pane */}
        {activePane === 'log' && (
          <div>
            <div className="flex justify-between items-center mb-3">
              <label className="flex gap-2 items-center">
                <input type="checkbox" checked={soundOn} onChange={(e) => setSoundOn(e.target.checked)} /> Sound
              </label>
              <button onClick={() => { setLogItems([]); writeStorageJson('bd.log', []); }} className="border rounded px-2.5 py-1 text-red-500 font-semibold hover:border-red-500">
                Clear log
              </button>
            </div>
            <div className="overflow-x-auto max-h-[350px]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={`border-b ${isDark ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-500'}`}>
                    <th className="py-2 px-2">Time</th>
                    <th className="py-2 px-2">Symbol</th>
                    <th className="py-2 px-2">Dir</th>
                    <th className="py-2 px-2">TF</th>
                    <th className="py-2 px-2">Score</th>
                    <th className="py-2 px-2">Entry</th>
                    <th className="py-2 px-2">Stop</th>
                    <th className="py-2 px-2">Target</th>
                    <th className="py-2 px-2">R:R</th>
                  </tr>
                </thead>
                <tbody>
                  {logItems.length ? (
                    logItems.map((a, i) => (
                      <tr key={i} className={`border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                        <td className="py-1.5 px-2">{new Date(a.t).toLocaleString()}</td>
                        <td className="py-1.5 px-2 font-bold">{a.sym}</td>
                        <td className={`py-1.5 px-2 font-semibold ${a.dir > 0 ? 'text-green-500' : 'text-red-500'}`}>{a.dir > 0 ? 'LONG' : 'SHORT'}</td>
                        <td className="py-1.5 px-2">{a.tf}</td>
                        <td className="py-1.5 px-2">{a.score}</td>
                        <td className="py-1.5 px-2">{a.entry.toFixed(2)}</td>
                        <td className="py-1.5 px-2">{a.stop.toFixed(2)}</td>
                        <td className="py-1.5 px-2">{a.target.toFixed(2)}</td>
                        <td className="py-1.5 px-2">{a.rr.toFixed(1)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={9} className="py-4 text-center text-slate-400">
                        New VALID signals appear here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Settings & Help Pane */}
        {activePane === 'set' && (
          <div>
            <div className="font-semibold mb-1">Watchlist (base symbols, space or comma separated; USDT pairs)</div>
            <textarea value={watchlist} onChange={(e) => setWatchlist(e.target.value)} className={`w-full h-24 p-2 border rounded mb-2 ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-200'}`} />
            <button onClick={() => setWatchlist(DEF_WL)} className="border rounded px-3 py-1 font-semibold hover:border-blue-500 mb-4">
              Reset to my list
            </button>
            <div className="text-[11px] text-slate-400 leading-relaxed">
              Closed candles only. Score = weighted checks (level quality, close beyond level, volume, taker pressure, candle body, range expansion, squeeze, trend, higher-TF trend, BTC filter, RSI, ADX, extension, follow-through, room to target, past fakeouts, level age, MACD, relative strength, volatility contraction, freshness). VALID needs score ≥70 and no veto.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
