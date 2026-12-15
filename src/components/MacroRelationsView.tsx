import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, RefreshCw } from 'lucide-react';
import { Candle, FastInfoRow, SymbolSource } from '../types';
import { loadKlines } from '../services/marketApi';
import { assetOf, YF_NAMES } from '../services/symbols';
import {
  computeInrAdjustedReturnPct,
  computeMacroCausalChain,
  computeReturnRelationship,
  evaluateIndiaPerspective,
} from '../utils/indiaMacroLens';
import { fp } from '../utils/format';

interface MacroRelationsViewProps {
  theme: 'slate' | 'paper';
  activeSym: string;
  activeSrc: SymbolSource;
  snapshotRows: FastInfoRow[];
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
}

interface TargetPreset {
  sym: string;
  src: SymbolSource;
  label: string;
  isUsdPriced: boolean;
}

interface DriverDef {
  id: string;
  sym: string;
  src: SymbolSource;
  label: string;
  invertForIndia: boolean;
  expectedRule: string;
  expectedSignWithCrypto: 1 | -1;
}

const TARGET_PRESETS: TargetPreset[] = [
  { sym: 'BTCUSDT', src: 'bn', label: 'Bitcoin (BTC)', isUsdPriced: true },
  { sym: 'ETHUSDT', src: 'bn', label: 'Ethereum (ETH)', isUsdPriced: true },
  { sym: 'SOLUSDT', src: 'bn', label: 'Solana (SOL)', isUsdPriced: true },
  { sym: 'GC=F', src: 'yf', label: 'Gold (COMEX)', isUsdPriced: true },
  { sym: '^NSEI', src: 'yf', label: 'Nifty 50', isUsdPriced: false },
  { sym: '^NDX', src: 'yf', label: 'Nasdaq 100', isUsdPriced: true },
  { sym: 'CL=F', src: 'yf', label: 'WTI Crude', isUsdPriced: true },
  { sym: '^TNX', src: 'yf', label: 'US 10Y Yield', isUsdPriced: false },
  { sym: 'USDINR=X', src: 'yf', label: 'INR Strength (vs USD)', isUsdPriced: false },
];

const MACRO_DRIVERS: DriverDef[] = [
  {
    id: 'tnx',
    sym: '^TNX',
    src: 'yf',
    label: 'US 10Y Bond Yield (^TNX)',
    invertForIndia: true,
    expectedRule: 'Inverse to Gold & Crypto: Rising yields increase rate cost; Oil/War inflation pushes yields up',
    expectedSignWithCrypto: -1,
  },
  {
    id: 'dxy',
    sym: 'DX-Y.NYB',
    src: 'yf',
    label: 'US Dollar Index (DXY)',
    invertForIndia: true,
    expectedRule: 'Weak USD lifts Crypto, Gold & EM assets; Strong USD pressures them',
    expectedSignWithCrypto: -1,
  },
  {
    id: 'usdinr',
    sym: 'USDINR=X',
    src: 'yf',
    label: 'Rupee Strength (INR vs USD)',
    invertForIndia: true,
    expectedRule: 'Inverted USD/INR: Up = Stronger Rupee (+), Down = Rupee Weakness (-)',
    expectedSignWithCrypto: 1,
  },
  {
    id: 'gold',
    sym: 'GC=F',
    src: 'yf',
    label: 'Gold Futures',
    invertForIndia: false,
    expectedRule: 'Anti-fiat & war safe-haven; rises when real yields or USD fall',
    expectedSignWithCrypto: 1,
  },
  {
    id: 'crude',
    sym: 'CL=F',
    src: 'yf',
    label: 'WTI Crude Oil (Inflation / War Risk)',
    invertForIndia: true,
    expectedRule: 'War/supply spikes raise Crude -> raises CPI Inflation & Living Cost -> pushes Yields up & INR down',
    expectedSignWithCrypto: -1,
  },
  {
    id: 'ndx',
    sym: '^NDX',
    src: 'yf',
    label: 'Nasdaq 100',
    invertForIndia: false,
    expectedRule: 'Global risk-on liquidity anchor; sensitive to US 10Y yield shifts, correlated with Crypto',
    expectedSignWithCrypto: 1,
  },
  {
    id: 'nifty',
    sym: '^NSEI',
    src: 'yf',
    label: 'Nifty 50',
    invertForIndia: false,
    expectedRule: 'Domestic Indian equity benchmark; hurts when Crude/Yields spike or FIIs pull out',
    expectedSignWithCrypto: 1,
  },
  {
    id: 'btc',
    sym: 'BTCUSDT',
    src: 'bn',
    label: 'Bitcoin (BTC)',
    invertForIndia: false,
    expectedRule: 'Primary crypto liquidity leader; inversely tied to US 10Y yields & DXY',
    expectedSignWithCrypto: 1,
  },
];

const SERIES_COLORS = {
  target: '#2563eb',
  targetInr: '#059669',
  tnx: '#06b6d4',
  dxy: '#e11d48',
  inr: '#d97706',
  gold: '#eab308',
  ndx: '#7c3aed',
};

function normalizeSymbolForFeed(sym: string, src: SymbolSource): { feedSym: string; feedSource: 'spot' | 'yf' } {
  if (src === 'bn') return { feedSym: sym, feedSource: 'spot' };
  if (src === 'nse') {
    const clean = sym.replace(/\.(NS|BO)$/i, '');
    return { feedSym: `${clean}.NS`, feedSource: 'yf' };
  }
  return { feedSym: sym, feedSource: 'yf' };
}

function resolveDisplayLabel(sym: string, src: SymbolSource): string {
  const preset = TARGET_PRESETS.find((p) => p.sym === sym);
  if (preset) return preset.label;
  if (src === 'bn') return assetOf(sym).n || assetOf(sym).l || sym;
  const key = src === 'nse' && !sym.endsWith('.NS') ? `${sym}.NS` : sym;
  return YF_NAMES[key]?.[0] || YF_NAMES[sym]?.[0] || sym;
}

function isAssetUsdPriced(sym: string, src: SymbolSource): boolean {
  if (src === 'bn') return true;
  if (src === 'nse' || sym.endsWith('.NS') || sym.endsWith('.BO') || sym === '^NSEI' || sym === '^NSEBANK' || sym === '^BSESN' || sym === 'USDINR=X') {
    return false;
  }
  return true;
}

export const MacroRelationsView: React.FC<MacroRelationsViewProps> = ({
  theme,
  activeSym,
  activeSrc,
  snapshotRows,
  onSelectSymbol,
}) => {
  const [target, setTarget] = useState<{ sym: string; src: SymbolSource }>(() => ({
    sym: activeSym || 'BTCUSDT',
    src: activeSrc || 'bn',
  }));
  const [windowDays, setWindowDays] = useState<number>(90);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [seriesBySym, setSeriesBySym] = useState<Record<string, Candle[]>>({});
  const [visibleLines, setVisibleLines] = useState<{
    targetInr: boolean;
    tnx: boolean;
    dxy: boolean;
    inr: boolean;
    gold: boolean;
    ndx: boolean;
  }>({
    targetInr: true,
    tnx: true,
    dxy: true,
    inr: true,
    gold: false,
    ndx: false,
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Sync if user changes active chart symbol globally
  useEffect(() => {
    if (activeSym && activeSym !== target.sym) {
      setTarget({ sym: activeSym, src: activeSrc });
    }
    // Only sync when activeSym/activeSrc changes from parent
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSym, activeSrc]);

  const snapshotMap = useMemo(() => {
    const map = new Map<string, FastInfoRow>();
    snapshotRows.forEach((r) => {
      if (r.symbol) map.set(r.symbol.toUpperCase(), r);
    });
    return map;
  }, [snapshotRows]);

  const fetchAllSeries = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const uniqueFeeds = new Map<string, { sym: string; feedSym: string; feedSource: 'spot' | 'yf' }>();
      const tgtNorm = normalizeSymbolForFeed(target.sym, target.src);
      uniqueFeeds.set(target.sym, { sym: target.sym, ...tgtNorm });
      MACRO_DRIVERS.forEach((d) => {
        const norm = normalizeSymbolForFeed(d.sym, d.src);
        uniqueFeeds.set(d.sym, { sym: d.sym, ...norm });
      });

      const limit = Math.max(35, windowDays + 15);
      const entries = Array.from(uniqueFeeds.values());
      const settled = await Promise.allSettled(
        entries.map(async (item) => {
          const bars = await loadKlines(item.feedSym, '1d', limit, item.feedSource);
          return { sym: item.sym, bars };
        })
      );

      const nextMap: Record<string, Candle[]> = {};
      settled.forEach((res) => {
        if (res.status === 'fulfilled' && res.value.bars.length >= 10) {
          nextMap[res.value.sym] = res.value.bars;
        }
      });

      if (!nextMap[target.sym] || Object.keys(nextMap).length < 3) {
        setError('Unable to load enough daily candles for macro comparison.');
      }
      setSeriesBySym(nextMap);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to fetch macro relationship series.');
    } finally {
      setLoading(false);
    }
  }, [target.sym, target.src, windowDays]);

  useEffect(() => {
    fetchAllSeries();
  }, [fetchAllSeries]);

  const targetIsUsdInr = target.sym.toUpperCase() === 'USDINR=X';
  const targetIsUsdAsset = isAssetUsdPriced(target.sym, target.src);
  const targetDisplayName = resolveDisplayLabel(target.sym, target.src);

  // Align dates across loaded series cleanly
  const alignedData = useMemo(() => {
    const tgtBars = seriesBySym[target.sym];
    if (!tgtBars || tgtBars.length < 8) return null;

    // Map YYYY-MM-DD -> close for each symbol
    const closeBySymDate = new Map<string, Map<string, number>>();
    Object.entries(seriesBySym).forEach(([sym, bars]) => {
      const m = new Map<string, number>();
      bars.forEach((b) => {
        if (Number.isFinite(b.c) && b.c > 0) {
          const ds = new Date(b.t).toISOString().slice(0, 10);
          m.set(ds, b.c);
        }
      });
      closeBySymDate.set(sym, m);
    });

    const tgtDates = tgtBars
      .map((b) => new Date(b.t).toISOString().slice(0, 10))
      .filter((ds, idx, arr) => arr.indexOf(ds) === idx)
      .slice(-windowDays);

    if (tgtDates.length < 8) return null;

    // Forward-fill FX/Equity weekends onto crypto dates so 24/7 crypto aligns smoothly with DXY & USD/INR
    const fillCloseSeries = (sym: string): number[] => {
      const m = closeBySymDate.get(sym);
      if (!m || m.size === 0) return [];
      const sortedKeys = Array.from(m.keys()).sort();
      const firstVal = m.get(sortedKeys[0]) ?? NaN;
      let lastKnown = NaN;
      for (const ds of sortedKeys) {
        if (ds <= tgtDates[0]) lastKnown = m.get(ds) ?? lastKnown;
      }
      if (!Number.isFinite(lastKnown)) lastKnown = firstVal;

      return tgtDates.map((ds) => {
        const direct = m.get(ds);
        if (direct != null && Number.isFinite(direct)) {
          lastKnown = direct;
        }
        return lastKnown;
      });
    };

    const targetRaw = fillCloseSeries(target.sym);
    // If target is USDINR=X, present India perspective (1/USDINR = INR strength per USD) for normalized curve
    const targetCloses = targetIsUsdInr ? targetRaw.map((v) => (v > 0 ? 1 / v : NaN)) : targetRaw;
    const tnxCloses = fillCloseSeries('^TNX');
    const dxyCloses = fillCloseSeries('DX-Y.NYB');
    const usdInrCloses = fillCloseSeries('USDINR=X');
    const inrStrengthCloses = usdInrCloses.map((v) => (v > 0 ? 1 / v : NaN));
    const goldCloses = fillCloseSeries('GC=F');
    const ndxCloses = fillCloseSeries('^NDX');

    const toPctCurve = (arr: number[]) => {
      if (!arr.length || !Number.isFinite(arr[0]) || arr[0] <= 0) return [];
      const base = arr[0];
      return arr.map((v) => (Number.isFinite(v) ? ((v - base) / base) * 100 : 0));
    };

    const targetInrCloses =
      targetIsUsdAsset && usdInrCloses.length === targetCloses.length
        ? targetCloses.map((v, i) => v * usdInrCloses[i])
        : [];

    return {
      dates: tgtDates,
      closeBySymDate,
      curves: {
        target: toPctCurve(targetCloses),
        targetInr: toPctCurve(targetInrCloses),
        tnx: toPctCurve(tnxCloses),
        dxy: toPctCurve(dxyCloses),
        inr: toPctCurve(inrStrengthCloses),
        gold: toPctCurve(goldCloses),
        ndx: toPctCurve(ndxCloses),
      },
      latestPrices: {
        targetRaw: targetRaw[targetRaw.length - 1] ?? NaN,
        tnx: tnxCloses[tnxCloses.length - 1] ?? NaN,
        usdInr: usdInrCloses[usdInrCloses.length - 1] ?? NaN,
        dxy: dxyCloses[dxyCloses.length - 1] ?? NaN,
        gold: goldCloses[goldCloses.length - 1] ?? NaN,
      },
    };
  }, [seriesBySym, target.sym, windowDays, targetIsUsdInr, targetIsUsdAsset]);

  // Live Spot Snapshot & India-Lens Regime Metrics
  const liveRegime = useMemo(() => {
    const pickSnap = (sym: string, bars?: Candle[]) => {
      const row = snapshotMap.get(sym.toUpperCase());
      const snapPx = row ? Number(row.price) : NaN;
      const snapChg = row && row.change_pct !== '' ? Number(row.change_pct) : NaN;
      if (Number.isFinite(snapPx) && snapPx > 0 && Number.isFinite(snapChg)) {
        return { price: snapPx, chgPct: snapChg };
      }
      if (bars && bars.length >= 2) {
        const prev = bars[bars.length - 2].c;
        const cur = bars[bars.length - 1].c;
        return {
          price: cur,
          chgPct: prev > 0 ? ((cur - prev) / prev) * 100 : 0,
        };
      }
      return { price: NaN, chgPct: NaN };
    };

    const usdInr = pickSnap('USDINR=X', seriesBySym['USDINR=X']);
    const dxy = pickSnap('DX-Y.NYB', seriesBySym['DX-Y.NYB']);
    const gold = pickSnap('GC=F', seriesBySym['GC=F']);
    const btc = pickSnap('BTCUSDT', seriesBySym['BTCUSDT']);
    const crude = pickSnap('CL=F', seriesBySym['CL=F']);
    const tnx = pickSnap('^TNX', seriesBySym['^TNX']);
    const tgt = pickSnap(target.sym, seriesBySym[target.sym]);

    const inrStrengthPct = Number.isFinite(usdInr.chgPct) ? -usdInr.chgPct : null;
    const tgtInrAdj1d =
      targetIsUsdAsset && Number.isFinite(tgt.chgPct) && Number.isFinite(usdInr.chgPct)
        ? computeInrAdjustedReturnPct(tgt.chgPct, usdInr.chgPct)
        : null;

    return {
      usdInr,
      inrStrengthPct,
      dxy,
      gold,
      btc,
      crude,
      tnx,
      tgt,
      tgtInrAdj1d,
    };
  }, [snapshotMap, seriesBySym, target.sym, targetIsUsdAsset]);

  // Internal Macro Transmission Chain: Crude/War -> Living Cost Inflation -> US 10Y Yield -> Gold/Crypto & INR
  const causalChain = useMemo(
    () =>
      computeMacroCausalChain({
        crudeChgPct: liveRegime.crude.chgPct,
        tnxChgPct: liveRegime.tnx.chgPct,
        dxyChgPct: liveRegime.dxy.chgPct,
        usdInrChgPct: liveRegime.usdInr.chgPct,
        goldChgPct: liveRegime.gold.chgPct,
        btcChgPct: liveRegime.btc.chgPct,
        crudePrice: liveRegime.crude.price,
        tnxYieldPct: liveRegime.tnx.price,
        crudeBars: (seriesBySym['CL=F'] || []).slice(-windowDays),
        tnxBars: (seriesBySym['^TNX'] || []).slice(-windowDays),
        dxyBars: (seriesBySym['DX-Y.NYB'] || []).slice(-windowDays),
        goldBars: (seriesBySym['GC=F'] || []).slice(-windowDays),
        btcBars: (seriesBySym['BTCUSDT'] || []).slice(-windowDays),
        usdInrBars: (seriesBySym['USDINR=X'] || []).slice(-windowDays),
      }),
    [liveRegime, seriesBySym, windowDays]
  );

  // Real Driver Correlation, Beta & Live Day Attribution Table
  const driverStats = useMemo(() => {
    const tgtBars = seriesBySym[target.sym];
    if (!tgtBars || tgtBars.length < 10) return [];

    // Build daily log-return map by YYYY-MM-DD using ONLY real trading bars (no weekend zero-padding bias)
    const buildRetMap = (bars: Candle[], invert: boolean) => {
      const m = new Map<string, number>();
      for (let i = 1; i < bars.length; i++) {
        const prev = bars[i - 1].c;
        const cur = bars[i].c;
        if (prev > 0 && cur > 0) {
          const ds = new Date(bars[i].t).toISOString().slice(0, 10);
          const rawPct = ((cur - prev) / prev) * 100;
          m.set(ds, invert ? -rawPct : rawPct);
        }
      }
      return m;
    };

    const tgtRetMap = buildRetMap(tgtBars, targetIsUsdInr);

    return MACRO_DRIVERS.filter((d) => d.sym !== target.sym).map((driver) => {
      const dBars = seriesBySym[driver.sym];
      const snapRow = snapshotMap.get(driver.sym.toUpperCase());
      const raw1d =
        snapRow && snapRow.change_pct !== '' && Number.isFinite(Number(snapRow.change_pct))
          ? Number(snapRow.change_pct)
          : dBars && dBars.length >= 2 && dBars[dBars.length - 2].c > 0
            ? ((dBars[dBars.length - 1].c - dBars[dBars.length - 2].c) / dBars[dBars.length - 2].c) * 100
            : NaN;
      const persp1d = evaluateIndiaPerspective(driver.sym, raw1d, true);

      let windowRetPct = NaN;
      let stats = { correlation: NaN, beta: NaN, hitRatePct: NaN, sampleCount: 0 };

      if (dBars && dBars.length >= 10) {
        const sliced = dBars.slice(-windowDays);
        const first = sliced[0].c;
        const last = sliced[sliced.length - 1].c;
        if (first > 0 && last > 0) {
          const rawWin = ((last - first) / first) * 100;
          windowRetPct = driver.invertForIndia ? -rawWin : rawWin;
        }

        // Pairwise overlapping dates
        const dRetMap = buildRetMap(sliced, driver.invertForIndia);
        const tArr: number[] = [];
        const dArr: number[] = [];
        for (const [ds, dVal] of dRetMap.entries()) {
          const tVal = tgtRetMap.get(ds);
          if (tVal != null && Number.isFinite(tVal) && Number.isFinite(dVal)) {
            tArr.push(tVal);
            dArr.push(dVal);
          }
        }
        const expectedSign: 1 | -1 = (() => {
          // Estimate expected sign empirically or from rule: if driver is DXY (already inverted to USD weakness for India lens -> +1 means weak USD = +target)
          if (tArr.length >= 5) {
            const probe = computeReturnRelationship(tArr, dArr, 1);
            return probe.correlation < 0 ? -1 : 1;
          }
          return 1;
        })();

        stats = computeReturnRelationship(tArr, dArr, expectedSign);
      }

      // Live implied effect today: driver's India-perspective 1D move * beta
      const impliedImpactPct =
        Number.isFinite(persp1d.effectivePct) && Number.isFinite(stats.beta)
          ? persp1d.effectivePct * stats.beta
          : NaN;

      const tgtEffective1d = targetIsUsdInr ? -liveRegime.tgt.chgPct : liveRegime.tgt.chgPct;
      let liveStatus: 'Aligned' | 'Diverging' | 'Neutral' = 'Neutral';
      if (
        Number.isFinite(impliedImpactPct) &&
        Number.isFinite(tgtEffective1d) &&
        Math.abs(stats.correlation) >= 0.18 &&
        Math.abs(persp1d.effectivePct) >= 0.08 &&
        Math.abs(tgtEffective1d) >= 0.1
      ) {
        liveStatus = impliedImpactPct * tgtEffective1d > 0 ? 'Aligned' : 'Diverging';
      }

      return {
        driver,
        raw1d,
        persp1d,
        windowRetPct,
        stats,
        impliedImpactPct,
        liveStatus,
      };
    });
  }, [seriesBySym, target.sym, targetIsUsdInr, snapshotMap, windowDays, liveRegime.tgt.chgPct]);

  // Draw Normalized Multi-Asset Canvas Chart
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !alignedData) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = cv.clientWidth || 760;
    const cssH = cv.clientHeight || 280;
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round(cssH * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);

    const isDark = theme === 'slate';
    const textMuted = isDark ? '#94a3b8' : '#64748b';
    const gridCol = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
    const zeroCol = isDark ? 'rgba(148,163,184,0.3)' : 'rgba(15,23,42,0.2)';

    const activeSeries: { key: string; label: string; color: string; data: number[]; dashed?: boolean }[] = [
      {
        key: 'target',
        label: targetIsUsdInr ? 'INR Strength' : `${targetDisplayName}${targetIsUsdAsset ? ' (USD)' : ''}`,
        color: SERIES_COLORS.target,
        data: alignedData.curves.target,
      },
    ];
    if (visibleLines.targetInr && alignedData.curves.targetInr.length > 0) {
      activeSeries.push({
        key: 'targetInr',
        label: `${targetDisplayName} (INR-Adj)`,
        color: SERIES_COLORS.targetInr,
        data: alignedData.curves.targetInr,
        dashed: true,
      });
    }
    if (visibleLines.tnx && alignedData.curves.tnx.length > 0 && target.sym !== '^TNX') {
      activeSeries.push({
        key: 'tnx',
        label: 'US 10Y Yield',
        color: SERIES_COLORS.tnx,
        data: alignedData.curves.tnx,
      });
    }
    if (visibleLines.dxy && alignedData.curves.dxy.length > 0 && target.sym !== 'DX-Y.NYB') {
      activeSeries.push({
        key: 'dxy',
        label: 'US Dollar (DXY)',
        color: SERIES_COLORS.dxy,
        data: alignedData.curves.dxy,
      });
    }
    if (visibleLines.inr && alignedData.curves.inr.length > 0 && !targetIsUsdInr) {
      activeSeries.push({
        key: 'inr',
        label: 'INR Strength (vs USD)',
        color: SERIES_COLORS.inr,
        data: alignedData.curves.inr,
      });
    }
    if (visibleLines.gold && alignedData.curves.gold.length > 0 && target.sym !== 'GC=F') {
      activeSeries.push({
        key: 'gold',
        label: 'Gold',
        color: SERIES_COLORS.gold,
        data: alignedData.curves.gold,
      });
    }
    if (visibleLines.ndx && alignedData.curves.ndx.length > 0 && target.sym !== '^NDX') {
      activeSeries.push({
        key: 'ndx',
        label: 'Nasdaq 100',
        color: SERIES_COLORS.ndx,
        data: alignedData.curves.ndx,
      });
    }

    let minY = -2;
    let maxY = 2;
    activeSeries.forEach((s) => {
      s.data.forEach((v) => {
        if (Number.isFinite(v)) {
          if (v < minY) minY = v;
          if (v > maxY) maxY = v;
        }
      });
    });
    const padY = Math.max(1, (maxY - minY) * 0.1);
    minY -= padY;
    maxY += padY;

    const pad = { l: 52, r: 16, t: 16, b: 26 };
    const pw = Math.max(80, cssW - pad.l - pad.r);
    const ph = Math.max(80, cssH - pad.t - pad.b);
    const n = alignedData.dates.length;
    const xAt = (i: number) => pad.l + (n > 1 ? (i / (n - 1)) * pw : pw / 2);
    const yAt = (v: number) => pad.t + ((maxY - v) / Math.max(1e-6, maxY - minY)) * ph;

    g.clearRect(0, 0, cssW, cssH);

    // Horizontal gridlines
    g.font = '10px "JetBrains Mono", monospace';
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const val = minY + ((maxY - minY) * s) / steps;
      const y = yAt(val);
      g.strokeStyle = gridCol;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(pad.l, y);
      g.lineTo(cssW - pad.r, y);
      g.stroke();
      g.fillStyle = textMuted;
      g.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(1)}%`, pad.l - 6, y);
    }

    // Zero baseline
    if (minY < 0 && maxY > 0) {
      const zy = yAt(0);
      g.strokeStyle = zeroCol;
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(pad.l, zy);
      g.lineTo(cssW - pad.r, zy);
      g.stroke();
      g.setLineDash([]);
    }

    // Draw X-axis dates
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillStyle = textMuted;
    const dateTicks = [0, Math.floor((n - 1) / 2), n - 1];
    dateTicks.forEach((idx) => {
      if (alignedData.dates[idx]) {
        g.fillText(alignedData.dates[idx].slice(5), xAt(idx), cssH - 18);
      }
    });

    // Plot curves
    activeSeries.forEach((ser) => {
      if (ser.data.length < 2) return;
      g.save();
      g.strokeStyle = ser.color;
      g.lineWidth = ser.key === 'target' ? 2.2 : 1.6;
      if (ser.dashed) g.setLineDash([5, 3]);
      g.beginPath();
      ser.data.forEach((v, i) => {
        const x = xAt(i);
        const y = yAt(v);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.stroke();
      g.restore();
    });

    // Hover marker
    if (hoverIdx != null && hoverIdx >= 0 && hoverIdx < n) {
      const hx = xAt(hoverIdx);
      g.strokeStyle = isDark ? 'rgba(226,232,240,0.28)' : 'rgba(15,23,42,0.22)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(hx, pad.t);
      g.lineTo(hx, pad.t + ph);
      g.stroke();

      activeSeries.forEach((ser) => {
        const val = ser.data[hoverIdx];
        if (!Number.isFinite(val)) return;
        g.fillStyle = ser.color;
        g.beginPath();
        g.arc(hx, yAt(val), 3.5, 0, Math.PI * 2);
        g.fill();
      });
    }
  }, [alignedData, theme, visibleLines, target.sym, targetDisplayName, targetIsUsdAsset, targetIsUsdInr, hoverIdx]);

  // Plain-English Attribution Narrative from computed driver relationships
  const driverNarrative = useMemo(() => {
    const tgtMove = targetIsUsdInr ? -liveRegime.tgt.chgPct : liveRegime.tgt.chgPct;
    if (!Number.isFinite(tgtMove) || !driverStats.length) return null;

    const strongDrivers = driverStats
      .filter((d) => Number.isFinite(d.stats.correlation) && Math.abs(d.stats.correlation) >= 0.15)
      .sort((a, b) => Math.abs(b.stats.correlation) - Math.abs(a.stats.correlation))
      .slice(0, 3);

    if (!strongDrivers.length) return null;
    const top = strongDrivers[0];
    const parts = strongDrivers.map((d) => {
      const dirTxt =
        d.persp1d.effectivePct >= 0
          ? `+${d.persp1d.effectivePct.toFixed(2)}%`
          : `${d.persp1d.effectivePct.toFixed(2)}%`;
      const impTxt = Number.isFinite(d.impliedImpactPct)
        ? ` (implied ${d.impliedImpactPct >= 0 ? '+' : ''}${d.impliedImpactPct.toFixed(2)}%)`
        : '';
      return `${d.driver.label}: ${dirTxt}${impTxt}`;
    });

    const inrNote =
      targetIsUsdAsset && liveRegime.tgtInrAdj1d != null
        ? ` In INR terms, Rupee movement adjusts your net 1D return to ${liveRegime.tgtInrAdj1d >= 0 ? '+' : ''}${liveRegime.tgtInrAdj1d.toFixed(2)}%.`
        : '';

    return `${targetDisplayName} is ${tgtMove >= 0 ? 'up' : 'down'} ${tgtMove >= 0 ? '+' : ''}${tgtMove.toFixed(2)}% today. Closest historical macro link is ${top.driver.label} (r = ${top.stats.correlation.toFixed(2)}). Key driver readings: ${parts.join(' · ')}.${inrNote}`;
  }, [driverStats, liveRegime.tgt.chgPct, liveRegime.tgtInrAdj1d, targetDisplayName, targetIsUsdAsset, targetIsUsdInr]);

  const targetCumUsd = alignedData?.curves.target[alignedData.curves.target.length - 1];
  const targetCumInr = alignedData?.curves.targetInr[alignedData.curves.targetInr.length - 1];

  return (
    <div className="space-y-4">
      {/* Header & Target Selection */}
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
              India &amp; Inter-Market Price Relationships
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              View currency moves from an Indian perspective (USD/INR rising = Rupee weaker ▼) and see how US Dollar (DXY), Gold, Crude &amp; Nasdaq drive crypto and index moves.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-xs font-mono">
              {[30, 90, 180].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setWindowDays(d)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    windowDays === d
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {d}D
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={fetchAllSeries}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--line)] text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Target Symbol Selector */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--line)]">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
            Analyze asset:
          </span>
          {activeSym && !TARGET_PRESETS.some((p) => p.sym === activeSym) && (
            <button
              type="button"
              onClick={() => setTarget({ sym: activeSym, src: activeSrc })}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                target.sym === activeSym
                  ? 'bg-blue-600 text-white'
                  : 'border border-[var(--line)] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Active: {activeSym}
            </button>
          )}
          {TARGET_PRESETS.map((preset) => {
            const active = target.sym === preset.sym;
            return (
              <button
                key={preset.sym}
                type="button"
                onClick={() => setTarget({ sym: preset.sym, src: preset.src })}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'border border-[var(--line)] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. India & Dollar Macro Regime Strip */}
      <div className="td-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line)] overflow-hidden">
        <div className="p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Rupee Strength (USD/INR Inverted)
          </div>
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(liveRegime.usdInr.price) ? `₹${liveRegime.usdInr.price.toFixed(2)}` : '—'}
            </span>
            {liveRegime.inrStrengthPct != null && (
              <span
                className={`inline-flex items-center gap-0.5 text-xs font-bold ${
                  liveRegime.inrStrengthPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {liveRegime.inrStrengthPct >= 0 ? (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownRight className="w-3.5 h-3.5" />
                )}
                {liveRegime.inrStrengthPct >= 0 ? 'INR +' : 'INR '}
                {liveRegime.inrStrengthPct.toFixed(2)}%
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            {liveRegime.inrStrengthPct == null
              ? 'Loading FX rate…'
              : liveRegime.inrStrengthPct < 0
                ? 'USD/INR up -> Rupee weaker (adds INR return to Gold/Crypto)'
                : 'USD/INR down -> Rupee stronger (imported assets cheaper in INR)'}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            US Dollar Index (DXY) → Crypto &amp; Gold
          </div>
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(liveRegime.dxy.price) ? liveRegime.dxy.price.toFixed(2) : '—'}
            </span>
            {Number.isFinite(liveRegime.dxy.chgPct) && (
              <span
                className={`text-xs font-bold ${
                  liveRegime.dxy.chgPct <= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {liveRegime.dxy.chgPct <= 0
                  ? `Tailwind (${liveRegime.dxy.chgPct.toFixed(2)}%)`
                  : `Headwind (+${liveRegime.dxy.chgPct.toFixed(2)}%)`}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug font-mono tabular-nums">
            Gold {Number.isFinite(liveRegime.gold.chgPct) ? `${liveRegime.gold.chgPct >= 0 ? '+' : ''}${liveRegime.gold.chgPct.toFixed(2)}%` : '—'}
            {' · '}
            BTC {Number.isFinite(liveRegime.btc.chgPct) ? `${liveRegime.btc.chgPct >= 0 ? '+' : ''}${liveRegime.btc.chgPct.toFixed(2)}%` : '—'}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            US 10Y Yield &amp; Crude Inflation Impulse
          </div>
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(liveRegime.tnx.price) ? `${liveRegime.tnx.price.toFixed(2)}%` : '—'}
              <span className="text-xs font-semibold text-slate-400 ml-1.5">
                {Number.isFinite(liveRegime.crude.price) ? `WTI $${liveRegime.crude.price.toFixed(1)}` : ''}
              </span>
            </span>
            {Number.isFinite(liveRegime.tnx.chgPct) && (
              <span
                className={`text-xs font-bold ${
                  liveRegime.tnx.chgPct <= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {liveRegime.tnx.chgPct <= 0
                  ? `Yield ↓ (${liveRegime.tnx.chgPct.toFixed(2)}%)`
                  : `Yield ↑ (+${liveRegime.tnx.chgPct.toFixed(2)}%)`}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            Crude {Number.isFinite(liveRegime.crude.chgPct) ? `${liveRegime.crude.chgPct >= 0 ? '+' : ''}${liveRegime.crude.chgPct.toFixed(2)}%` : '—'} · Oil spikes lift living-cost inflation &amp; yields (inverse to Gold &amp; Crypto).
          </p>
        </div>

        <div className="p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {targetDisplayName} · {targetIsUsdAsset ? 'USD vs Effective INR' : 'Live Spot'}
          </div>
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(liveRegime.tgt.price)
                ? targetIsUsdInr
                  ? `₹${liveRegime.tgt.price.toFixed(2)}`
                  : fp(liveRegime.tgt.price)
                : '—'}
            </span>
            {Number.isFinite(liveRegime.tgt.chgPct) && (
              <span
                className={`text-xs font-bold ${
                  (targetIsUsdInr ? -liveRegime.tgt.chgPct : liveRegime.tgt.chgPct) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {targetIsUsdInr
                  ? `${-liveRegime.tgt.chgPct >= 0 ? 'INR +' : 'INR '}${(-liveRegime.tgt.chgPct).toFixed(2)}%`
                  : `${liveRegime.tgt.chgPct >= 0 ? '+' : ''}${liveRegime.tgt.chgPct.toFixed(2)}%`}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug font-mono tabular-nums">
            {targetIsUsdAsset && liveRegime.tgtInrAdj1d != null
              ? `INR-adjusted 1D: ${liveRegime.tgtInrAdj1d >= 0 ? '+' : ''}${liveRegime.tgtInrAdj1d.toFixed(2)}%`
              : targetCumUsd != null
                ? `${windowDays}D return: ${targetCumUsd >= 0 ? '+' : ''}${targetCumUsd.toFixed(2)}%`
                : 'Computing historical return…'}
          </p>
        </div>
      </div>

      {/* 2. Normalized Overlay Chart */}
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Normalized Performance Overlay ({windowDays}D % Return)
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Compare {targetDisplayName} directly against US Dollar (DXY), INR Strength, Gold &amp; Nasdaq from the same starting day (0%).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
            {targetIsUsdAsset && (
              <button
                type="button"
                onClick={() => setVisibleLines((v) => ({ ...v, targetInr: !v.targetInr }))}
                className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                  visibleLines.targetInr
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-[var(--line)] text-slate-500'
                }`}
              >
                INR-Adj Return
              </button>
            )}
            <button
              type="button"
              onClick={() => setVisibleLines((v) => ({ ...v, tnx: !v.tnx }))}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                visibleLines.tnx
                  ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-cyan-400'
                  : 'border-[var(--line)] text-slate-500'
              }`}
            >
              US 10Y Yield
            </button>
            <button
              type="button"
              onClick={() => setVisibleLines((v) => ({ ...v, dxy: !v.dxy }))}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                visibleLines.dxy
                  ? 'border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-400'
                  : 'border-[var(--line)] text-slate-500'
              }`}
            >
              US Dollar (DXY)
            </button>
            <button
              type="button"
              onClick={() => setVisibleLines((v) => ({ ...v, inr: !v.inr }))}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                visibleLines.inr
                  ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                  : 'border-[var(--line)] text-slate-500'
              }`}
            >
              INR Strength
            </button>
            <button
              type="button"
              onClick={() => setVisibleLines((v) => ({ ...v, gold: !v.gold }))}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                visibleLines.gold
                  ? 'border-yellow-500/60 bg-yellow-500/10 text-yellow-700 dark:text-yellow-400'
                  : 'border-[var(--line)] text-slate-500'
              }`}
            >
              Gold
            </button>
            <button
              type="button"
              onClick={() => setVisibleLines((v) => ({ ...v, ndx: !v.ndx }))}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                visibleLines.ndx
                  ? 'border-violet-500/60 bg-violet-500/10 text-violet-700 dark:text-violet-400'
                  : 'border-[var(--line)] text-slate-500'
              }`}
            >
              Nasdaq 100
            </button>
          </div>
        </div>

        {/* Live End / Hover Values Readout */}
        {alignedData && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {(() => {
              const idx = hoverIdx != null && hoverIdx < alignedData.dates.length ? hoverIdx : alignedData.dates.length - 1;
              const dateLabel = alignedData.dates[idx] || '';
              const tVal = alignedData.curves.target[idx];
              const tInrVal = alignedData.curves.targetInr[idx];
              const tnxVal = alignedData.curves.tnx[idx];
              const dxyVal = alignedData.curves.dxy[idx];
              const inrVal = alignedData.curves.inr[idx];
              const goldVal = alignedData.curves.gold[idx];
              const ndxVal = alignedData.curves.ndx[idx];
              const fmtP = (v?: number) => (v != null && Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` : '—');
              return (
                <>
                  <span className="text-slate-400">{dateLabel}</span>
                  <span className="font-semibold text-blue-600 dark:text-blue-400">
                    {targetIsUsdInr ? 'INR Strength' : targetDisplayName}: {fmtP(tVal)}
                  </span>
                  {visibleLines.targetInr && targetIsUsdAsset && tInrVal != null && (
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      INR-Adj: {fmtP(tInrVal)}
                    </span>
                  )}
                  {visibleLines.tnx && target.sym !== '^TNX' && (
                    <span className="text-cyan-600 dark:text-cyan-400">US 10Y: {fmtP(tnxVal)}</span>
                  )}
                  {visibleLines.dxy && target.sym !== 'DX-Y.NYB' && (
                    <span className="text-rose-600 dark:text-rose-400">DXY: {fmtP(dxyVal)}</span>
                  )}
                  {visibleLines.inr && !targetIsUsdInr && (
                    <span className="text-amber-600 dark:text-amber-400">INR Strength: {fmtP(inrVal)}</span>
                  )}
                  {visibleLines.gold && target.sym !== 'GC=F' && (
                    <span className="text-yellow-600 dark:text-yellow-400">Gold: {fmtP(goldVal)}</span>
                  )}
                  {visibleLines.ndx && target.sym !== '^NDX' && (
                    <span className="text-violet-600 dark:text-violet-400">NDX: {fmtP(ndxVal)}</span>
                  )}
                </>
              );
            })()}
          </div>
        )}

        <div className="relative w-full h-64 sm:h-72">
          <canvas
            ref={canvasRef}
            onMouseMove={(e) => {
              if (!alignedData) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const padL = 52;
              const padR = 16;
              const pw = Math.max(80, rect.width - padL - padR);
              const rel = (e.clientX - rect.left - padL) / pw;
              const i = Math.round(rel * (alignedData.dates.length - 1));
              setHoverIdx(Math.max(0, Math.min(alignedData.dates.length - 1, i)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
            className="w-full h-full block cursor-crosshair"
          />
          {loading && !alignedData && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              Loading inter-market candles…
            </div>
          )}
          {error && !alignedData && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-rose-500">
              {error}
            </div>
          )}
        </div>

        {targetIsUsdAsset && targetCumUsd != null && targetCumInr != null && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Currency impact over {windowDays}D: {targetDisplayName} moved{' '}
            <strong className="font-mono text-slate-800 dark:text-slate-200">
              {targetCumUsd >= 0 ? '+' : ''}{targetCumUsd.toFixed(2)}%
            </strong>{' '}
            in USD and{' '}
            <strong className="font-mono text-emerald-600 dark:text-emerald-400">
              {targetCumInr >= 0 ? '+' : ''}{targetCumInr.toFixed(2)}%
            </strong>{' '}
            in INR terms (a {(targetCumInr - targetCumUsd) >= 0 ? '+' : ''}{(targetCumInr - targetCumUsd).toFixed(2)}% FX difference from Rupee moves).
          </p>
        )}
      </div>

      {/* 2B. Internal Macro Causal Chain: Crude / War -> Inflation & Living Cost -> US 10Y Bond Yield -> Gold/Crypto & INR */}
      <div className="td-card overflow-hidden">
        <div className="p-4 border-b border-[var(--line)] space-y-1">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Internal Macro Chain · War / Crude → Living Cost Inflation → US 10Y Yield → Gold, Crypto &amp; INR
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live verification of how supply shocks &amp; crude oil transmit through inflation expectations and bond yields into Gold, Crypto, and Rupee purchasing power.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-[var(--line)]">
          {causalChain.map((step, sIdx) => (
            <div key={step.id} className="p-3.5 flex flex-col justify-between gap-2 relative">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1 text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                  <span className="truncate">{step.stage}</span>
                  {sIdx < causalChain.length - 1 && (
                    <ArrowRight className="w-3 h-3 text-slate-400 hidden md:inline shrink-0" />
                  )}
                </div>

                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  {step.sym && step.src ? (
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(step.sym!, step.src!)}
                      className="text-xs font-bold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer text-left"
                    >
                      {step.driverLabel}
                    </button>
                  ) : (
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {step.driverLabel}
                    </span>
                  )}
                  <span
                    className={`text-xs font-bold ${
                      step.tone === 'positive'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : step.tone === 'negative'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500'
                    }`}
                  >
                    {step.liveMoveLabel}
                  </span>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {step.mechanism}
                </p>
              </div>

              <div className="pt-2 border-t border-[var(--line)] flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums">
                <span className="text-slate-500 dark:text-slate-400 truncate" title={step.relationTag}>
                  {step.relationTag}
                </span>
                <span
                  className={`font-semibold shrink-0 ${
                    step.linkStatus === 'Holding'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : step.linkStatus === 'Diverging'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400'
                  }`}
                >
                  {Number.isFinite(step.correlation) ? `r ${step.correlation >= 0 ? '+' : ''}${step.correlation.toFixed(2)}` : step.linkStatus}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Macro Driver Matrix & Live Price-Change Explainer */}
      <div className="td-card overflow-hidden">
        <div className="p-4 border-b border-[var(--line)] space-y-1">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Why {targetDisplayName} Moves · Driver Sensitivity &amp; Correlation ({windowDays}D)
          </h2>
          {driverNarrative && (
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {driverNarrative}
            </p>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">Macro Driver (India Lens)</th>
                <th className="py-2.5 px-3 text-right">Today (India Lens)</th>
                <th className="py-2.5 px-3 text-right">{windowDays}D Move</th>
                <th className="py-2.5 px-3 text-right">Corr (r)</th>
                <th className="py-2.5 px-3 text-right">Sensitivity (Beta)</th>
                <th className="py-2.5 px-3 text-right">Rule Hit %</th>
                <th className="py-2.5 px-4 text-right">Today Check</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {driverStats.map(({ driver, raw1d, persp1d, windowRetPct, stats, impliedImpactPct, liveStatus }) => {
                const corr = stats.correlation;
                const corrCls = !Number.isFinite(corr)
                  ? 'text-slate-400'
                  : corr >= 0.35
                    ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                    : corr <= -0.35
                      ? 'text-rose-600 dark:text-rose-400 font-bold'
                      : 'text-slate-700 dark:text-slate-300';

                return (
                  <tr
                    key={driver.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 max-w-[290px]">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(driver.sym, driver.src)}
                          className="font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer text-left"
                        >
                          {driver.label}
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                        {driver.expectedRule}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {Number.isFinite(raw1d) ? (
                        <div>
                          <div
                            className={`font-semibold ${
                              persp1d.sentiment === 'positive'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : persp1d.sentiment === 'negative'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {driver.invertForIndia
                              ? `${persp1d.effectivePct >= 0 ? '▲ +' : '▼ '}${persp1d.effectivePct.toFixed(2)}%`
                              : `${raw1d >= 0 ? '+' : ''}${raw1d.toFixed(2)}%`}
                          </div>
                          {driver.invertForIndia && (
                            <div className="text-[10px] text-slate-400">
                              raw {raw1d >= 0 ? '+' : ''}{raw1d.toFixed(2)}%
                            </div>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {Number.isFinite(windowRetPct) ? (
                        <span
                          className={
                            windowRetPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-rose-600 dark:text-rose-400 font-semibold'
                          }
                        >
                          {windowRetPct >= 0 ? '+' : ''}{windowRetPct.toFixed(2)}%
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>

                    <td className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${corrCls}`}>
                      {Number.isFinite(corr) ? `${corr >= 0 ? '+' : ''}${corr.toFixed(2)}` : '—'}
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {Number.isFinite(stats.beta)
                        ? `${stats.beta >= 0 ? '+' : ''}${stats.beta.toFixed(2)}x`
                        : '—'}
                    </td>

                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {Number.isFinite(stats.hitRatePct) ? `${stats.hitRatePct.toFixed(0)}%` : '—'}
                    </td>

                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="font-mono text-[11px] font-semibold">
                        <span
                          className={
                            liveStatus === 'Aligned'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : liveStatus === 'Diverging'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400'
                          }
                        >
                          {liveStatus}
                        </span>
                      </div>
                      {Number.isFinite(impliedImpactPct) && (
                        <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                          est {impliedImpactPct >= 0 ? '+' : ''}{impliedImpactPct.toFixed(2)}%
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
