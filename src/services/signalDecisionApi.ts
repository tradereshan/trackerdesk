import type { ForecastHorizon, QuantPriceForecast } from '../utils/priceForecast';
import {
  ChoiceDecisionOutput,
  NoulDecisionOutput,
  ScoreDecisionOutput,
  SignalDecisionContextInput,
  SignalDecisionFactorInput,
  SignalDecisionIndicatorInput,
  SignalDecisionPayload,
  SignalDecisionPlanInput,
  evaluateLocalSignalDecision,
} from '../utils/signalDecisionEngine';

export type {
  ChoiceDecisionOutput,
  NoulDecisionOutput,
  ScoreDecisionOutput,
  SignalDecisionContextInput,
  SignalDecisionFactorInput,
  SignalDecisionIndicatorInput,
  SignalDecisionPayload,
  SignalDecisionPlanInput,
};

export type SignalDecisionRequest = SignalDecisionContextInput;
export type SignalDecisionResponse = SignalDecisionPayload;

export class SignalDecisionRequestError extends Error {
  status: number;
  retryAfterSec?: number;

  constructor(message: string, status: number, retryAfterSec?: number) {
    super(message);
    this.name = 'SignalDecisionRequestError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

export function buildSignalDecisionInput(params: {
  symbol: string;
  tf: string;
  horizon: ForecastHorizon;
  currentPrice: number;
  forecast: QuantPriceForecast;
}): SignalDecisionRequest {
  const { symbol, tf, horizon, currentPrice, forecast } = params;
  return {
    symbol: symbol.toUpperCase(),
    tf,
    horizon,
    horizonLabel: forecast.horizonLabel,
    currentPrice,
    regime: forecast.situation.regime,
    bias: forecast.bias,
    confidencePct: forecast.confidencePct,
    compositeScore: forecast.compositeScore,
    summary: forecast.summary,
    bullTarget: forecast.bullCaseTarget,
    bearTarget: forecast.bearCaseTarget,
    expectedMovePct: forecast.predictedChangePct,
    ictZone: forecast.situation.ictZone,
    ictRangePct: forecast.situation.ictRangePct,
    htfAligned: forecast.htfAlignment?.alignedWithLtf,
    htfBias: forecast.htfAlignment?.trendBias,
    divergenceKind: forecast.divergence?.kind,
    volatilityState: forecast.situation.volatilityState,
    validation: forecast.validation
      ? {
          checkpointsTested: forecast.validation.checkpointsTested,
          directionalHitRatePct: forecast.validation.directionalHitRatePct,
          recentCorrect: forecast.validation.recentCorrect,
          avgErrorPct: forecast.validation.meanAbsErrorPct,
        }
      : null,
    factors: forecast.factors.slice(0, 20).map((f) => ({
      name: f.name,
      category: f.category,
      score: f.score,
      weight: f.weightPct,
      signal: f.signal,
      detail: f.detail,
    })),
    indicators: forecast.indicatorSummary.items.slice(0, 24).map((ind) => ({
      name: ind.name,
      group: ind.group,
      value: ind.valueText,
      signal: ind.signal,
    })),
    plans: forecast.plans.slice(0, 4).map((p) => ({
      tag: p.tag,
      title: p.title,
      bias: p.bias,
      probabilityPct: p.probabilityPct,
      entryZone: p.entryZone,
      stopLoss: p.stopLoss,
      target1: p.target1,
      target2: p.target2,
      rrText: p.rrText,
    })),
  };
}

/**
 * Instant, zero-key client-side quantitative signal decision evaluation.
 */
export function evaluateSignalDecisionLocal(params: {
  symbol: string;
  tf: string;
  horizon: ForecastHorizon;
  currentPrice: number;
  forecast: QuantPriceForecast;
}): SignalDecisionResponse {
  return evaluateLocalSignalDecision(buildSignalDecisionInput(params));
}
