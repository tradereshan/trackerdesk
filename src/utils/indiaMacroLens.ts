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

  // 5. Direct assets (Equities, Crypto, Gold, Silver, EUR/USD, GBP/USD, AUD/USD)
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
