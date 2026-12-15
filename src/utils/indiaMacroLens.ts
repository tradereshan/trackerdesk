import { indiaDayKey } from './format';

export type IndiaPerspectiveSentiment = 'positive' | 'negative' | 'neutral';

export interface IndiaPerspectiveEval {
  /** Whether the symbol's meaning is inverted or specially interpreted from an Indian / risk-asset perspective */
  isInvertedForIndia: boolean;
  /** Short human-readable label for display if adjusted (e.g. 'INR/USD', 'DXY') */
  perspectiveLabel?: string;
  /** Signed percentage from India / Rupee / asset-tailwind perspective */
  effectivePct: number;
  /** Sentiment direction (-1, 0, +1) from India perspective */
  sentiment: IndiaPerspectiveSentiment;
  /** Concise macro impact tag shown inline when meaningful (e.g. 'INR ▼', 'Crypto/Gold ▲') */
  impactTag?: string;
  /** Rich explanation for tooltip & cards */
  explanation: string;
}

/**
 * Interprets a ticker symbol's price % move from an Indian investor & inter-market macro perspective:
 * - USD/INR (or EUR/INR, GBP/INR): Pair going UP means INR is WEAKER -> negative/down for India.
 * - DXY / USD-base majors (USD/JPY, USD/CHF, USD/CAD): USD going UP -> stronger dollar headwind for INR, Gold, Crypto.
 *   USD going DOWN -> weaker dollar tailwind for Gold, Crypto & INR.
 * - Crude / Brent / NatGas: Crude going UP -> higher India import bill & CAD pressure (headwind for INR & domestic margins).
 *   Crude going DOWN -> disinflationary tailwind for India.
 */
export function evaluateIndiaPerspective(
  symbolOrCode: string,
  rawChgPct: number,
  enabled = true
): IndiaPerspectiveEval {
  const chg = Number.isFinite(rawChgPct) ? rawChgPct : 0;
  const s = String(symbolOrCode || '').toUpperCase().trim();

  if (!enabled) {
    const sent: IndiaPerspectiveSentiment =
      chg > 0.01 ? 'positive' : chg < -0.01 ? 'negative' : 'neutral';
    return {
      isInvertedForIndia: false,
      effectivePct: chg,
      sentiment: sent,
      explanation: `Standard price change: ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`,
    };
  }

  // 1. Direct INR quote pairs (USD/INR, EUR/INR, GBP/INR)
  if (
    s.includes('USDINR') ||
    s.includes('USD/INR') ||
    s.includes('EURINR') ||
    s.includes('EUR/INR') ||
    s.includes('GBPINR') ||
    s.includes('GBP/INR')
  ) {
    const inv = -chg;
    const baseCcy = s.includes('EUR') ? 'EUR' : s.includes('GBP') ? 'GBP' : 'USD';
    const sent: IndiaPerspectiveSentiment =
      inv > 0.01 ? 'positive' : inv < -0.01 ? 'negative' : 'neutral';
    return {
      isInvertedForIndia: true,
      perspectiveLabel: `INR vs ${baseCcy}`,
      effectivePct: inv,
      sentiment: sent,
      impactTag: inv > 0.03 ? 'INR ▲' : inv < -0.03 ? 'INR ▼' : 'INR',
      explanation:
        chg > 0.01
          ? `${baseCcy}/INR rose +${chg.toFixed(2)}% -> Rupee weakened by ${chg.toFixed(2)}% (India lens: Negative ↓)`
          : chg < -0.01
            ? `${baseCcy}/INR fell ${chg.toFixed(2)}% -> Rupee strengthened by ${Math.abs(chg).toFixed(2)}% (India lens: Positive ↑)`
            : `Rupee flat against ${baseCcy}`,
    };
  }

  // 2. US Dollar Index (DXY)
  if (s === 'DXY' || s === 'TVC:DXY' || s === 'DX-Y.NYB') {
    const inv = -chg;
    const sent: IndiaPerspectiveSentiment =
      inv > 0.02 ? 'positive' : inv < -0.02 ? 'negative' : 'neutral';
    return {
      isInvertedForIndia: true,
      perspectiveLabel: 'USD Impact',
      effectivePct: inv,
      sentiment: sent,
      impactTag: inv > 0.05 ? 'Gold/Crypto ▲' : inv < -0.05 ? 'Gold/Crypto ▼' : undefined,
      explanation:
        chg > 0.02
          ? `Dollar (DXY) up +${chg.toFixed(2)}% -> Strong USD headwind for Gold, Crypto & INR`
          : chg < -0.02
            ? `Dollar (DXY) down ${chg.toFixed(2)}% -> Weak USD tailwind for Gold, Crypto & INR`
            : 'US Dollar Index flat (neutral macro cue)',
    };
  }

  // 3. USD-quoted G10 pairs where USD is base (USD/JPY, USD/CHF, USD/CAD)
  if (
    s.includes('USD/JPY') ||
    s.includes('USDJPY') ||
    s.includes('USD/CHF') ||
    s.includes('USDCHF') ||
    s.includes('USD/CAD') ||
    s.includes('USDCAD')
  ) {
    const inv = -chg;
    const sent: IndiaPerspectiveSentiment =
      inv > 0.02 ? 'positive' : inv < -0.02 ? 'negative' : 'neutral';
    return {
      isInvertedForIndia: true,
      effectivePct: inv,
      sentiment: sent,
      impactTag: inv > 0.08 ? 'USD ▼' : inv < -0.08 ? 'USD ▲' : undefined,
      explanation:
        chg > 0.02
          ? `${s} rose +${chg.toFixed(2)}% (USD strengthening vs FX -> Risk/Gold headwind)`
          : chg < -0.02
            ? `${s} fell ${chg.toFixed(2)}% (USD weakening vs FX -> Risk/Gold tailwind)`
            : `${s} flat`,
    };
  }

  // 4. India Energy Imports (Crude Oil, Brent, Natural Gas)
  if (
    s === 'CRUDE' ||
    s === 'BRENT' ||
    s === 'NATGAS' ||
    s === 'CL=F' ||
    s === 'BZ=F' ||
    s === 'NG=F' ||
    s === 'CLUSDT' ||
    s.includes('CL1!') ||
    s.includes('BZ1!') ||
    s.includes('NG1!')
  ) {
    const inv = -chg;
    const sent: IndiaPerspectiveSentiment =
      inv > 0.1 ? 'positive' : inv < -0.1 ? 'negative' : 'neutral';
    return {
      isInvertedForIndia: true,
      effectivePct: inv,
      sentiment: sent,
      impactTag: inv > 0.25 ? 'Import +▲' : inv < -0.25 ? 'Import -▼' : undefined,
      explanation:
        chg > 0.1
          ? `${s} rose +${chg.toFixed(2)}% -> Raises India import bill & inflation pressure (India lens: Headwind)`
          : chg < -0.1
            ? `${s} fell ${chg.toFixed(2)}% -> Eases India import cost & inflation pressure (India lens: Tailwind)`
            : `${s} flat for India import balance`,
    };
  }

  // 5. US Treasury Bond Yields (^TNX, US10Y, ^FVX, ^TYX)
  // Higher bond yields increase opportunity cost & global borrowing stress (inverse headwind for Gold, Crypto & EM equities)
  if (
    s === '^TNX' ||
    s === 'US10Y' ||
    s === 'TVC:US10Y' ||
    s === '^TYX' ||
    s === '^FVX' ||
    s === 'US30Y' ||
    s === 'US05Y'
  ) {
    const inv = -chg;
    const sent: IndiaPerspectiveSentiment =
      inv > 0.15 ? 'positive' : inv < -0.15 ? 'negative' : 'neutral';
    return {
      isInvertedForIndia: true,
      perspectiveLabel: 'Yield Impact',
      effectivePct: inv,
      sentiment: sent,
      impactTag: inv > 0.25 ? 'Gold/Crypto ▲' : inv < -0.25 ? 'Gold/Crypto ▼' : undefined,
      explanation:
        chg > 0.15
          ? `US Bond Yield rose +${chg.toFixed(2)}% -> Higher rates hurt Gold, Crypto & EM flows (Inverse Headwind)`
          : chg < -0.15
            ? `US Bond Yield fell ${chg.toFixed(2)}% -> Lower yields relieve pressure on Gold, Crypto & EM assets (Tailwind)`
            : 'US Bond Yield steady (neutral macro cue)',
    };
  }

  // 6. Direct assets (Equities, Crypto, Gold, Silver, EUR/USD, GBP/USD, AUD/USD)
  const sent: IndiaPerspectiveSentiment =
    chg > 0.01 ? 'positive' : chg < -0.01 ? 'negative' : 'neutral';
  return {
    isInvertedForIndia: false,
    effectivePct: chg,
    sentiment: sent,
    explanation: `1D change: ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`,
  };
}

/**
 * Computes effective INR return when an Indian investor holds a USD-denominated asset (Crypto, Gold, US Stocks):
 * INR Return = (1 + assetReturnUsd) * (1 + usdInrReturn) - 1
 */
export function computeInrAdjustedReturnPct(
  assetReturnUsdPct: number | null,
  usdInrChangePct: number | null
): number | null {
  if (
    assetReturnUsdPct == null ||
    usdInrChangePct == null ||
    !Number.isFinite(assetReturnUsdPct) ||
    !Number.isFinite(usdInrChangePct)
  ) {
    return null;
  }
  const rAsset = assetReturnUsdPct / 100;
  const rFx = usdInrChangePct / 100;
  return ((1 + rAsset) * (1 + rFx) - 1) * 100;
}

export interface PairStats {
  correlation: number;
  beta: number;
  hitRatePct: number;
  sampleCount: number;
}

/**
 * Computes Pearson correlation, OLS beta (cov(target, driver) / var(driver)),
 * and directional agreement rate (expectedSign === +1 same-direction, -1 inverse-direction).
 */
export function computeReturnRelationship(
  targetReturns: number[],
  driverReturns: number[],
  expectedSign: 1 | -1
): PairStats {
  const n = Math.min(targetReturns.length, driverReturns.length);
  if (n < 5) {
    return { correlation: NaN, beta: NaN, hitRatePct: NaN, sampleCount: n };
  }

  let sumT = 0;
  let sumD = 0;
  for (let i = 0; i < n; i++) {
    sumT += targetReturns[i];
    sumD += driverReturns[i];
  }
  const meanT = sumT / n;
  const meanD = sumD / n;

  let cov = 0;
  let varT = 0;
  let varD = 0;
  let hits = 0;
  let nonFlat = 0;

  for (let i = 0; i < n; i++) {
    const dt = targetReturns[i] - meanT;
    const dd = driverReturns[i] - meanD;
    cov += dt * dd;
    varT += dt * dt;
    varD += dd * dd;

    if (Math.abs(targetReturns[i]) > 1e-6 && Math.abs(driverReturns[i]) > 1e-6) {
      nonFlat++;
      const same = targetReturns[i] * driverReturns[i] > 0;
      if ((expectedSign === 1 && same) || (expectedSign === -1 && !same)) {
        hits++;
      }
    }
  }

  const denom = Math.sqrt(varT * varD);
  const correlation = denom > 0 ? cov / denom : 0;
  const beta = varD > 0 ? cov / varD : 0;
  const hitRatePct = nonFlat > 0 ? (hits / nonFlat) * 100 : 50;

  return {
    correlation,
    beta,
    hitRatePct,
    sampleCount: n,
  };
}

export interface MacroChainStep {
  id: string;
  stage: string;
  driverLabel: string;
  mechanism: string;
  relationTag: string;
  liveMoveLabel: string;
  tone: 'positive' | 'negative' | 'neutral';
  correlation: number;
  linkStatus: 'Holding' | 'Diverging' | 'Flat';
  sym?: string;
  src?: 'bn' | 'yf' | 'nse';
}

function buildDailyReturnMap(bars: { t: number; c: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].c;
    const cur = bars[i].c;
    if (prev > 0 && cur > 0) {
      m.set(indiaDayKey(bars[i].t), ((cur - prev) / prev) * 100);
    }
  }
  return m;
}

function pairCorrFromMaps(
  aMap: Map<string, number>,
  bMap: Map<string, number>,
  expectedSign: 1 | -1
): number {
  const aArr: number[] = [];
  const bArr: number[] = [];
  for (const [ds, av] of aMap.entries()) {
    const bv = bMap.get(ds);
    if (bv != null && Number.isFinite(av) && Number.isFinite(bv)) {
      aArr.push(av);
      bArr.push(bv);
    }
  }
  return computeReturnRelationship(bArr, aArr, expectedSign).correlation;
}

/**
 * Evaluates the internal causal transmission chain:
 * 1. Crude Oil (war/supply shock) -> Inflation & India Cost of Living
 * 2. Inflation expectations -> US 10Y Bond Yield (^TNX)
 * 3. US 10Y Yield (inverse) -> Gold & Crypto
 * 4. US 10Y Yield / DXY -> Rupee & Imported Liquidity
 */
export function computeMacroCausalChain(params: {
  crudeChgPct: number;
  tnxChgPct: number;
  dxyChgPct: number;
  usdInrChgPct: number;
  goldChgPct: number;
  btcChgPct: number;
  crudePrice: number;
  tnxYieldPct: number;
  crudeBars?: { t: number; c: number }[];
  tnxBars?: { t: number; c: number }[];
  dxyBars?: { t: number; c: number }[];
  goldBars?: { t: number; c: number }[];
  btcBars?: { t: number; c: number }[];
  usdInrBars?: { t: number; c: number }[];
}): MacroChainStep[] {
  const {
    crudeChgPct,
    tnxChgPct,
    dxyChgPct,
    usdInrChgPct,
    goldChgPct,
    btcChgPct,
    crudePrice,
    tnxYieldPct,
    crudeBars = [],
    tnxBars = [],
    dxyBars = [],
    goldBars = [],
    btcBars = [],
    usdInrBars = [],
  } = params;

  const crudeRet = buildDailyReturnMap(crudeBars);
  const tnxRet = buildDailyReturnMap(tnxBars);
  const dxyRet = buildDailyReturnMap(dxyBars);
  const goldRet = buildDailyReturnMap(goldBars);
  const btcRet = buildDailyReturnMap(btcBars);
  const inrRet = buildDailyReturnMap(usdInrBars);

  const fmtPct = (v: number) =>
    Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` : '—';

  const checkLink = (
    driverMove: number,
    effectMove: number,
    expectedSign: 1 | -1,
    minThresh = 0.08
  ): 'Holding' | 'Diverging' | 'Flat' => {
    if (!Number.isFinite(driverMove) || !Number.isFinite(effectMove)) return 'Flat';
    if (Math.abs(driverMove) < minThresh || Math.abs(effectMove) < minThresh) return 'Flat';
    const prod = driverMove * effectMove;
    if (expectedSign === 1) return prod > 0 ? 'Holding' : 'Diverging';
    return prod < 0 ? 'Holding' : 'Diverging';
  };

  // Step 1: War/Supply -> Crude -> Inflation & Cost of Living
  const crudeCorrTnx = pairCorrFromMaps(crudeRet, tnxRet, 1);
  const crudePersp = evaluateIndiaPerspective('CL=F', crudeChgPct, true);
  const step1: MacroChainStep = {
    id: 'crude-inflation',
    stage: '1. Energy & War Risk → Living Cost',
    driverLabel: Number.isFinite(crudePrice) ? `WTI $${crudePrice.toFixed(2)}` : 'WTI Crude',
    mechanism:
      crudeChgPct > 0.1
        ? 'Crude rising raises India fuel/freight bills, food-chain cost & imported inflation'
        : crudeChgPct < -0.1
          ? 'Crude softening cools India transport costs & CPI inflation expectations'
          : 'Stable crude keeps energy cost-of-living pass-through muted',
    relationTag: 'Crude ↑ → Inflation ↑',
    liveMoveLabel: fmtPct(crudeChgPct),
    tone: crudePersp.sentiment,
    correlation: crudeCorrTnx,
    linkStatus: checkLink(crudeChgPct, tnxChgPct, 1, 0.15),
    sym: 'CL=F',
    src: 'yf',
  };

  // Step 2: Inflation -> US 10Y Bond Yield (^TNX)
  const tnxPersp = evaluateIndiaPerspective('^TNX', tnxChgPct, true);
  const tnxCorrDxy = pairCorrFromMaps(tnxRet, dxyRet, 1);
  const step2: MacroChainStep = {
    id: 'inflation-yield',
    stage: '2. Inflation → US 10Y Yield',
    driverLabel: Number.isFinite(tnxYieldPct) ? `US 10Y ${tnxYieldPct.toFixed(2)}%` : 'US 10Y (^TNX)',
    mechanism:
      tnxChgPct > 0.15
        ? 'Sticky inflation pushes bond yields higher, tightening global discount rates'
        : tnxChgPct < -0.15
          ? 'Falling bond yields signal easing rate pressure & cheaper capital'
          : 'Bond market pricing steady Fed / inflation trajectory',
    relationTag: 'Inflation ↑ → Yield ↑',
    liveMoveLabel: fmtPct(tnxChgPct),
    tone: tnxPersp.sentiment,
    correlation: tnxCorrDxy,
    linkStatus: checkLink(tnxChgPct, dxyChgPct, 1, 0.08),
    sym: '^TNX',
    src: 'yf',
  };

  // Step 3: US 10Y Yield <-> Gold (Inverse)
  const tnxCorrGold = pairCorrFromMaps(tnxRet, goldRet, -1);
  const step3: MacroChainStep = {
    id: 'yield-gold',
    stage: '3. US 10Y Yield ⇄ Gold',
    driverLabel: 'Gold (COMEX)',
    mechanism:
      Number.isFinite(tnxChgPct) && Number.isFinite(goldChgPct)
        ? tnxChgPct * goldChgPct < 0
          ? 'Inverse link active: yields vs non-yielding Gold moving in opposite directions'
          : 'War/safe-haven demand keeping Gold bid even alongside yield swings'
        : 'Higher yields compete with non-yielding Gold bullion',
    relationTag: 'Yield ↑ → Gold ↓ (Inverse)',
    liveMoveLabel: fmtPct(goldChgPct),
    tone: goldChgPct > 0.05 ? 'positive' : goldChgPct < -0.05 ? 'negative' : 'neutral',
    correlation: tnxCorrGold,
    linkStatus: checkLink(tnxChgPct, goldChgPct, -1, 0.15),
    sym: 'GC=F',
    src: 'yf',
  };

  // Step 4: US 10Y Yield & DXY <-> Crypto (Inverse)
  const tnxCorrBtc = pairCorrFromMaps(tnxRet, btcRet, -1);
  const dxyCorrBtc = pairCorrFromMaps(dxyRet, btcRet, -1);
  const bestCryptoCorr = Number.isFinite(tnxCorrBtc) && Math.abs(tnxCorrBtc) >= Math.abs(dxyCorrBtc)
    ? tnxCorrBtc
    : dxyCorrBtc;
  const step4: MacroChainStep = {
    id: 'yield-crypto',
    stage: '4. Yields & USD ⇄ Crypto',
    driverLabel: 'Bitcoin (BTC)',
    mechanism:
      Number.isFinite(tnxChgPct) && Number.isFinite(btcChgPct)
        ? tnxChgPct < -0.15 && btcChgPct > 0
          ? 'Lower US yields & softer dollar loosening risk-on liquidity into BTC'
          : tnxChgPct > 0.15 && btcChgPct < 0
            ? 'Rising bond yields draining liquidity out of high-beta crypto assets'
            : 'Crypto trading on spot ETF/orderflow relative to US yield/DXY regime'
        : 'High yields & strong USD pull liquidity away from Crypto',
    relationTag: 'Yield/DXY ↑ → Crypto ↓',
    liveMoveLabel: fmtPct(btcChgPct),
    tone: btcChgPct > 0.05 ? 'positive' : btcChgPct < -0.05 ? 'negative' : 'neutral',
    correlation: bestCryptoCorr,
    linkStatus: checkLink(tnxChgPct, btcChgPct, -1, 0.2),
    sym: 'BTCUSDT',
    src: 'bn',
  };

  // Step 5: Crude & USD Impact on Rupee Strength
  const crudeCorrInr = pairCorrFromMaps(crudeRet, inrRet, 1);
  const inrEff = -usdInrChgPct;
  const step5: MacroChainStep = {
    id: 'india-inr',
    stage: '5. Combined Impact → Rupee (INR)',
    driverLabel: 'INR vs USD',
    mechanism:
      Number.isFinite(inrEff)
        ? inrEff < -0.02
          ? 'Crude/DXY pressure weakening Rupee ▼ (imported inflation up; USD assets worth more INR)'
          : inrEff > 0.02
            ? 'Rupee strengthening ▲ as external USD/oil pressure eases'
            : 'Rupee stable against US Dollar basket'
        : 'USD/INR tracks oil import bill and US rate differentials',
    relationTag: 'Crude/DXY ↑ → INR ▼',
    liveMoveLabel: Number.isFinite(inrEff) ? `${inrEff >= 0 ? '▲ +' : '▼ '}${inrEff.toFixed(2)}%` : '—',
    tone: inrEff > 0.01 ? 'positive' : inrEff < -0.01 ? 'negative' : 'neutral',
    correlation: Number.isFinite(crudeCorrInr) ? -crudeCorrInr : NaN,
    linkStatus: checkLink(crudeChgPct, -usdInrChgPct, -1, 0.1),
    sym: 'USDINR=X',
    src: 'yf',
  };

  return [step1, step2, step3, step4, step5];
}

