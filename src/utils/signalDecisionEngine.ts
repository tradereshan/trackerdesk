export interface SignalDecisionFactorInput {
  name: string;
  category: string;
  score: number;
  weight: number;
  signal: string;
  detail: string;
}

export interface SignalDecisionIndicatorInput {
  name: string;
  group: string;
  value: string;
  signal: string;
}

export interface SignalDecisionPlanInput {
  tag: string;
  title: string;
  bias: string;
  probabilityPct: number;
  entryZone: string;
  stopLoss: number;
  target1: number;
  target2: number;
  rrText: string;
}

export interface SignalDecisionContextInput {
  symbol: string;
  tf: string;
  horizon: string;
  horizonLabel: string;
  currentPrice: number;
  regime: string;
  bias: string;
  confidencePct: number;
  compositeScore: number;
  summary?: string;
  bullTarget?: number;
  bearTarget?: number;
  expectedMovePct?: number;
  ictZone?: string;
  ictRangePct?: number;
  htfAligned?: boolean;
  htfBias?: string;
  divergenceKind?: string;
  volatilityState?: string;
  validation?: {
    checkpointsTested: number;
    directionalHitRatePct: number;
    recentCorrect: number;
    avgErrorPct?: number;
  } | null;
  factors?: SignalDecisionFactorInput[];
  indicators?: SignalDecisionIndicatorInput[];
  plans?: SignalDecisionPlanInput[];
  force?: boolean;
}

export interface NoulDecisionOutput {
  probability: number;
  confidence: number;
}

export interface ChoiceDecisionOutput {
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface ScoreDecisionOutput {
  score: number;
  maxScore: number;
  normalized: number;
  confidence: number;
  topLevel: string;
  topLevelProb: number;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
}

export interface SignalDecisionPayload {
  ok: true;
  model: string;
  engine: 'local-quant' | 'gemini-decision-2';
  symbol: string;
  tf: string;
  horizon: string;
  cached: boolean;
  evaluatedAt: number;
  outputTokens: number;
  reasons: string[];
  decisions: {
    takeSignal: NoulDecisionOutput;
    directionalSupport: NoulDecisionOutput;
    recommendedAction: ChoiceDecisionOutput;
    positionSizing: ChoiceDecisionOutput;
    setupQuality: ScoreDecisionOutput;
    fakeoutRisk: ScoreDecisionOutput;
  };
}

export const SETUP_QUALITY_CRITERIA = [
  'Poor: heavily conflicting signals across engines, weak historical accuracy, or unfavorable risk-to-reward.',
  'Below Average: isolated signal lacking confirmation with notable opposing momentum or flow.',
  'Moderate: partial multi-engine agreement with mixed regime signals; requires confirmation.',
  'Strong: broad alignment across trend, momentum, flow, and structure with favorable risk-to-reward.',
  'Institutional: overwhelming confluence across nearly all engines, clean structure, and strong historical hit rate.',
];

export const FAKEOUT_RISK_CRITERIA = [
  'Low: clean directional alignment, supportive structure, and reliable recent hit rate.',
  'Moderate: minor factor divergence or neutral historical hit rate suggesting normal volatility.',
  'Elevated: stretched move, conflicting volume/orderflow, choppy regime, or weak recent accuracy.',
  'High: severe divergence between indicators and bias, high trap/whipsaw risk.',
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function sigmoid(z: number): number {
  const c = clamp(z, -12, 12);
  return 1 / (1 + Math.exp(-c));
}

function softmax(logits: Record<string, number>, temperature = 1.6): Record<string, number> {
  const entries = Object.entries(logits);
  const maxVal = Math.max(...entries.map(([, v]) => v));
  const exps = entries.map(([k, v]) => [k, Math.exp(clamp((v - maxVal) / temperature, -12, 0))] as const);
  const sum = exps.reduce((acc, [, e]) => acc + e, 0) || 1;
  const out: Record<string, number> = {};
  for (const [k, e] of exps) {
    out[k] = Number((e / sum).toFixed(4));
  }
  return out;
}

function topChoice(probs: Record<string, number>): { choice: string; confidence: number } {
  const sorted = Object.entries(probs).sort(([, a], [, b]) => b - a);
  return {
    choice: sorted[0]?.[0] ?? 'hold_flat',
    confidence: sorted[0]?.[1] ?? 0,
  };
}

function buildOrdinalScore(
  mean: number,
  spread: number,
  criteria: string[]
): ScoreDecisionOutput {
  const maxScore = criteria.length - 1;
  const clampedMean = clamp(mean, 0, maxScore);
  const sigma = Math.max(0.38, spread);
  const raw: number[] = [];
  let sum = 0;
  for (let i = 0; i <= maxScore; i++) {
    const d = (i - clampedMean) / sigma;
    const w = Math.exp(-0.5 * d * d);
    raw.push(w);
    sum += w;
  }
  const probabilities: Record<string, number> = {};
  const legend: Record<string, string> = {};
  let expected = 0;
  let topKey = '0';
  let topProb = -1;
  for (let i = 0; i <= maxScore; i++) {
    const p = Number((raw[i] / (sum || 1)).toFixed(4));
    const key = String(i);
    probabilities[key] = p;
    legend[key] = criteria[i];
    expected += i * p;
    if (p > topProb) {
      topProb = p;
      topKey = key;
    }
  }
  const score = Number(expected.toFixed(3));
  return {
    score,
    maxScore,
    normalized: maxScore > 0 ? clamp(score / maxScore, 0, 1) : 0,
    confidence: Math.max(0, topProb),
    topLevel: legend[topKey] ?? '',
    topLevelProb: Math.max(0, topProb),
    legend,
    probabilities,
  };
}

function parseRrValue(rrText: string | undefined, plan: SignalDecisionPlanInput | undefined, price: number): number {
  if (rrText) {
    const m = rrText.match(/1\s*[:/]\s*([0-9]+(?:\.[0-9]+)?)/);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed > 0) return clamp(parsed, 0.2, 8);
    }
  }
  if (plan && price > 0 && Number.isFinite(plan.stopLoss) && Number.isFinite(plan.target1)) {
    const risk = Math.abs(price - plan.stopLoss);
    const reward = Math.abs(plan.target1 - price);
    if (risk > 0 && reward > 0) return clamp(reward / risk, 0.2, 8);
  }
  return 1.3;
}

/**
 * Deterministic, zero-key quantitative decision engine that converts live
 * multi-engine market signals into calibrated probabilities & rubric scores.
 */
export function evaluateLocalSignalDecision(
  input: SignalDecisionContextInput
): SignalDecisionPayload {
  const composite = Number.isFinite(input.compositeScore) ? clamp(input.compositeScore, -100, 100) : 0;
  const absComp = Math.abs(composite);
  const biasRaw = String(input.bias || 'NEUTRAL').toUpperCase();
  const isBull = biasRaw === 'BULLISH' || (biasRaw !== 'BEARISH' && composite > 8);
  const isBear = biasRaw === 'BEARISH' || (biasRaw !== 'BULLISH' && composite < -8);
  const dirSign = isBull ? 1 : isBear ? -1 : 0;

  const factors = Array.isArray(input.factors) ? input.factors : [];
  const indicators = Array.isArray(input.indicators) ? input.indicators : [];
  const plans = Array.isArray(input.plans) ? input.plans : [];

  // Factor alignment & category confluence
  const totalFactors = Math.max(1, factors.length);
  let bullFactors = 0;
  let bearFactors = 0;
  let neutralFactors = 0;
  const catBuckets = new Map<string, number[]>();

  for (const f of factors) {
    const s = Number.isFinite(f.score) ? f.score : 0;
    if (s > 10) bullFactors++;
    else if (s < -10) bearFactors++;
    else neutralFactors++;
    const cat = String(f.category || 'other').toLowerCase();
    const list = catBuckets.get(cat) ?? [];
    list.push(s);
    catBuckets.set(cat, list);
  }

  let alignedFactors = 0;
  let opposingFactors = 0;
  if (dirSign > 0) {
    alignedFactors = bullFactors;
    opposingFactors = bearFactors;
  } else if (dirSign < 0) {
    alignedFactors = bearFactors;
    opposingFactors = bullFactors;
  }

  const alignedRatio = factors.length > 0 ? alignedFactors / totalFactors : absComp / 100;
  const opposingRatio = factors.length > 0 ? opposingFactors / totalFactors : Math.max(0, 0.5 - absComp / 160);
  const activeRatio = factors.length > 0 ? (bullFactors + bearFactors) / totalFactors : 0.5;
  const conflictRatio =
    activeRatio > 0.05 ? Math.min(1, (Math.min(bullFactors, bearFactors) * 2) / (bullFactors + bearFactors)) : 0.5;

  // Category agreement (trend, pattern, flow, structure)
  const catEntries = Array.from(catBuckets.entries());
  const catMeans = catEntries.map(([, vals]) => vals.reduce((a, b) => a + b, 0) / vals.length);
  const catCount = catMeans.length || 4;
  let alignedCats = 0;
  let opposingCats = 0;
  for (const m of catMeans) {
    if (dirSign !== 0 && m * dirSign >= 8) alignedCats++;
    else if (dirSign !== 0 && m * dirSign <= -8) opposingCats++;
  }
  const catAgreementRatio = catCount > 0 ? alignedCats / catCount : alignedRatio;

  // Indicator consensus
  let indBuy = 0;
  let indSell = 0;
  for (const ind of indicators) {
    const sig = String(ind.signal || '').toUpperCase();
    if (sig === 'BUY' || sig === 'BULLISH') indBuy++;
    else if (sig === 'SELL' || sig === 'BEARISH') indSell++;
  }
  const indTotal = Math.max(1, indicators.length);
  const indAlignedRatio =
    indicators.length > 0
      ? dirSign > 0
        ? indBuy / indTotal
        : dirSign < 0
          ? indSell / indTotal
          : 0.5 - Math.abs(indBuy - indSell) / (indTotal * 2)
      : alignedRatio;
  const indOpposingRatio =
    indicators.length > 0
      ? dirSign > 0
        ? indSell / indTotal
        : dirSign < 0
          ? indBuy / indTotal
          : 0
      : opposingRatio;

  // Historical walk-forward validation
  const hasVal = Boolean(input.validation && input.validation.checkpointsTested >= 5);
  const hitRatePct = hasVal ? clamp(input.validation!.directionalHitRatePct, 0, 100) : 52;
  const hitEdge = (hitRatePct - 50) / 25; // -2 .. +2, centered at 0 for 50%

  // Regime analysis
  const regime = String(input.regime || '').toLowerCase();
  const isTrending = regime.includes('trending');
  const isChop = regime.includes('range') || regime.includes('chop');
  const isSqueeze = regime.includes('squeeze');
  const isBreakout = regime.includes('breakout');

  // ICT overextension check
  const ictZone = String(input.ictZone || '').toLowerCase();
  const isExtendedForEntry =
    (isBull && ictZone.includes('premium')) || (isBear && ictZone.includes('discount'));
  const isDeeplyExtended =
    (isBull && ictZone.includes('deep premium')) || (isBear && ictZone.includes('deep discount'));
  const isValueZone =
    (isBull && ictZone.includes('discount')) || (isBear && ictZone.includes('premium'));

  // Divergence conflict
  const divKind = String(input.divergenceKind || '').toLowerCase();
  const hasOpposingDiv =
    (isBull && divKind.includes('regular bearish')) || (isBear && divKind.includes('regular bullish'));
  const hasSupportingDiv =
    (isBull && (divKind.includes('regular bullish') || divKind.includes('hidden bullish'))) ||
    (isBear && (divKind.includes('regular bearish') || divKind.includes('hidden bearish')));

  // Primary plan R:R
  const primaryPlan =
    plans.find((p) => (isBull && p.bias === 'LONG') || (isBear && p.bias === 'SHORT')) ?? plans[0];
  const rr = parseRrValue(primaryPlan?.rrText, primaryPlan, input.currentPrice);
  const rrBonus = clamp((rr - 1.5) * 0.45, -0.5, 0.75);

  // HTF alignment
  const htfAdj =
    typeof input.htfAligned === 'boolean' ? (input.htfAligned ? 0.35 : -0.45) : 0;

  // Model confidence normalization
  const confNorm = clamp(((input.confidencePct || 50) - 50) / 35, -0.8, 1.2);

  // 1) Take Signal Gate (noul)
  const takeLogit =
    -0.85 +
    (absComp / 22) * 0.75 +
    (alignedRatio - opposingRatio) * 1.45 +
    (catAgreementRatio - 0.5) * 1.15 +
    (indAlignedRatio - indOpposingRatio) * 0.8 +
    hitEdge * 0.85 +
    confNorm * 0.5 +
    rrBonus +
    htfAdj +
    (isTrending ? 0.45 : isChop ? -0.85 : isBreakout ? 0.15 : isSqueeze ? -0.15 : 0) +
    (hasOpposingDiv ? -0.65 : hasSupportingDiv ? 0.3 : 0) +
    (isDeeplyExtended ? -0.55 : isExtendedForEntry ? -0.2 : isValueZone ? 0.25 : 0) +
    (dirSign === 0 ? -1.4 : 0);

  const takeProb = Number(clamp(sigmoid(takeLogit * 0.52), 0.06, 0.92).toFixed(4));
  const takeSignal: NoulDecisionOutput = {
    probability: takeProb,
    confidence: Number(Math.max(takeProb, 1 - takeProb).toFixed(4)),
  };

  // 2) Directional Support (noul)
  const dirSupportLogit =
    dirSign === 0
      ? -0.9 + (neutralFactors / totalFactors) * 0.6 - Math.abs(indBuy - indSell) / indTotal
      : -0.55 +
        (alignedRatio - opposingRatio) * 2.1 +
        (catAgreementRatio - 0.4) * 1.5 +
        (indAlignedRatio - indOpposingRatio) * 1.25 +
        htfAdj * 0.9 +
        (hasOpposingDiv ? -0.55 : hasSupportingDiv ? 0.3 : 0) +
        (absComp / 50) * 0.45;

  const dirProb = Number(clamp(sigmoid(dirSupportLogit * 0.52), 0.06, 0.94).toFixed(4));
  const directionalSupport: NoulDecisionOutput = {
    probability: dirProb,
    confidence: Number(Math.max(dirProb, 1 - dirProb).toFixed(4)),
  };

  // 3) Setup Quality Score (0..4)
  const qualityMean =
    1.15 +
    takeProb * 1.55 +
    dirProb * 0.85 +
    clamp(hitEdge * 0.45, -0.5, 0.6) +
    clamp((rr - 1.5) * 0.25, -0.3, 0.45) +
    (isTrending ? 0.25 : isChop ? -0.45 : 0) +
    (hasOpposingDiv ? -0.35 : 0);
  const qualitySpread = 0.58 + conflictRatio * 0.28 + (hasVal ? 0 : 0.14);
  const setupQuality = buildOrdinalScore(qualityMean, qualitySpread, SETUP_QUALITY_CRITERIA);

  // 4) Fakeout Risk Score (0..3)
  const fakeoutMean =
    0.6 +
    conflictRatio * 1.15 +
    (isChop ? 0.72 : isBreakout || isSqueeze ? 0.28 : isTrending ? -0.22 : 0) +
    (hasOpposingDiv ? 0.62 : 0) +
    (isDeeplyExtended ? 0.55 : isExtendedForEntry ? 0.25 : isValueZone ? -0.18 : 0) +
    (input.htfAligned === false ? 0.42 : input.htfAligned === true ? -0.18 : 0) +
    (hasVal ? clamp((52 - hitRatePct) / 28, -0.4, 0.75) : 0.15) -
    (alignedRatio > 0.65 && opposingRatio < 0.15 ? 0.25 : 0);
  const fakeoutSpread = 0.52 + (hasVal ? 0 : 0.12);
  const fakeoutRisk = buildOrdinalScore(fakeoutMean, fakeoutSpread, FAKEOUT_RISK_CRITERIA);

  // 5) Recommended Action (choice)
  const executeReadiness =
    (takeProb - 0.5) * 3.6 +
    (dirProb - 0.5) * 2.1 +
    (setupQuality.normalized - 0.5) * 2.2 -
    (fakeoutRisk.normalized - 0.4) * 2.3 +
    (isValueZone ? 0.45 : isDeeplyExtended ? -1.1 : isExtendedForEntry ? -0.45 : 0);

  const actionLogits: Record<string, number> = {
    execute_long: isBull ? 0.25 + executeReadiness + (absComp - 25) / 38 : -3.4 + (isBear ? -0.8 : 0),
    execute_short: isBear ? 0.25 + executeReadiness + (absComp - 25) / 38 : -3.4 + (isBull ? -0.8 : 0),
    scale_in:
      dirSign !== 0
        ? 0.2 +
          (absComp >= 18 ? 0.55 : -0.6) +
          (dirProb - 0.45) * 1.4 -
          Math.abs(fakeoutRisk.normalized - 0.42) * 1.3 +
          (isExtendedForEntry ? -0.25 : 0.2)
        : -1.6,
    wait_pullback:
      dirSign !== 0
        ? 0.15 +
          (absComp >= 15 ? 0.65 : -0.5) +
          (isDeeplyExtended ? 1.5 : isExtendedForEntry ? 0.95 : -0.3) +
          (fakeoutRisk.normalized > 0.45 ? 0.45 : 0) +
          (rr < 1.6 ? 0.4 : 0)
        : -1.1,
    hold_flat:
      0.55 +
      (0.55 - takeProb) * 3.4 +
      (isChop ? 1.05 : 0) +
      (fakeoutRisk.normalized - 0.45) * 2.1 +
      (dirSign === 0 ? 1.85 : 0) -
      (absComp > 45 ? 0.6 : 0),
  };
  const actionProbs = softmax(actionLogits);
  const actionTop = topChoice(actionProbs);

  // 6) Position Sizing (choice)
  const isHoldTop = actionTop.choice === 'hold_flat';
  const sizingLogits: Record<string, number> = {
    full_size:
      -0.8 +
      (takeProb - 0.6) * 3.8 +
      (setupQuality.normalized - 0.65) * 3.1 -
      (fakeoutRisk.normalized - 0.3) * 2.6 +
      (isHoldTop ? -1.4 : 0),
    half_size:
      0.35 +
      (takeProb - 0.48) * 1.8 +
      (setupQuality.normalized - 0.48) * 1.2 -
      Math.abs(fakeoutRisk.normalized - 0.38) * 1.2 +
      (isHoldTop ? -0.7 : 0),
    probe_small:
      0.45 +
      (0.62 - Math.abs(takeProb - 0.48) * 2.2) +
      (fakeoutRisk.normalized > 0.48 && takeProb > 0.35 ? 0.5 : 0) +
      (actionTop.choice === 'scale_in' || actionTop.choice === 'wait_pullback' ? 0.65 : 0),
    skip_no_trade:
      0.1 +
      (0.52 - takeProb) * 3.6 +
      (fakeoutRisk.normalized - 0.5) * 2.6 +
      (isHoldTop ? 1.35 : 0) +
      (dirSign === 0 ? 1.1 : 0),
  };
  const sizingProbs = softmax(sizingLogits);
  const sizingTop = topChoice(sizingProbs);

  // Explainable, data-backed summary drivers
  const reasons: string[] = [];
  if (factors.length > 0) {
    reasons.push(
      `${alignedFactors}/${factors.length} engines and ${alignedCats}/${catCount} categories align ${
        isBull ? 'bullish' : isBear ? 'bearish' : 'neutral'
      }${opposingFactors > 0 ? ` (${opposingFactors} opposing)` : ''}`
    );
  }
  if (hasVal) {
    reasons.push(
      `Walk-forward hit rate ${Math.round(hitRatePct)}% across ${input.validation!.checkpointsTested} checkpoints`
    );
  }
  if (isChop) {
    reasons.push('Range / Chop regime increases whipsaw risk and penalizes breakout entries');
  } else if (isDeeplyExtended) {
    reasons.push(`Price is in ${input.ictZone || 'extended zone'} — waiting for pullback improves R:R`);
  } else if (isValueZone && dirSign !== 0) {
    reasons.push(`Price sits in favorable ${input.ictZone || 'value zone'} for ${isBull ? 'long' : 'short'} entries`);
  }
  if (hasOpposingDiv) {
    reasons.push(`Opposing ${input.divergenceKind} raises fakeout probability`);
  } else if (input.htfAligned === false) {
    reasons.push(`Higher-timeframe (${input.htfBias || 'HTF'}) is not aligned with this signal`);
  } else if (input.htfAligned === true) {
    reasons.push(`Higher-timeframe trend confirms the ${isBull ? 'bullish' : 'bearish'} bias`);
  }

  return {
    ok: true,
    model: 'local-quant-v1',
    engine: 'local-quant',
    symbol: String(input.symbol || '').toUpperCase(),
    tf: String(input.tf || '1h'),
    horizon: String(input.horizon || 'swing'),
    cached: false,
    evaluatedAt: Date.now(),
    outputTokens: 0,
    reasons: reasons.slice(0, 4),
    decisions: {
      takeSignal,
      directionalSupport,
      recommendedAction: {
        choice: actionTop.choice,
        confidence: actionTop.confidence,
        probabilities: actionProbs,
      },
      positionSizing: {
        choice: sizingTop.choice,
        confidence: sizingTop.confidence,
        probabilities: sizingProbs,
      },
      setupQuality,
      fakeoutRisk,
    },
  };
}
