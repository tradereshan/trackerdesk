import { OpportunityCandidate } from '../utils/opportunityFinder';
import { CoinMovementPrediction } from '../utils/networkLiquidation';
import { DetailedDerivativesSnapshot } from './networkDerivativesApi';

export interface AiSearchCatalyst {
  title: string;
  impact: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  timeframe: string;
  summary: string;
}

export interface AiSearchRiskEvent {
  event: string;
  timing: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  impactNote: string;
}

export interface AiRefinedCase {
  title: string;
  side: 'LONG' | 'SHORT';
  timeframe: string;
  triggerCondition: string;
  catalystLink: string;
  entryPrice: number;
  entryZoneText: string;
  stopLoss: number;
  target1: number;
  target2: number;
  winProbPct: number;
  rationale: string;
}

export interface AiGroundingSource {
  title: string;
  uri: string;
}

export interface AiCryptoResearchData {
  symbol: string;
  assetName: string;
  marketSentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'MIXED';
  confidencePct: number;
  headline: string;
  fundamentalBrief: string;
  quantAlignmentNote: string;
  catalysts: AiSearchCatalyst[];
  riskEvents: AiSearchRiskEvent[];
  aiCases: AiRefinedCase[];
  bullCasePoints: string[];
  bearCasePoints: string[];
}

export interface AiCryptoWebResearchResponse {
  ok: true;
  model: string;
  symbol: string;
  cached: boolean;
  fetchedAt: number;
  research: AiCryptoResearchData;
  groundingSources: AiGroundingSource[];
  webSearchQueries: string[];
}

export interface AiQuantContextPayload {
  displayName?: string;
  markPrice?: number;
  change24hPct?: number;
  openInterestUsd?: number;
  oiChange4hPct?: number | null;
  fundingRatePct?: number;
  takerRatio?: number | null;
  quantBias?: string;
  compositeScore?: number;
  winProbPct?: number;
  longLiqNearUsd?: number;
  shortLiqNearUsd?: number;
  primaryMagnetPrice?: number | null;
  mtfSummary?: string;
  topCasesSummary?: string;
}

export class AiResearchRequestError extends Error {
  status: number;
  retryAfterSec?: number;
  constructor(message: string, status = 500, retryAfterSec?: number) {
    super(message);
    this.name = 'AiResearchRequestError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

const CLIENT_AI_CACHE_TTL_MS = 10 * 60 * 1000;
const CLIENT_AI_CACHE = new Map<string, { at: number; data: AiCryptoWebResearchResponse }>();
const CLIENT_AI_INFLIGHT = new Map<string, Promise<AiCryptoWebResearchResponse>>();

function normalizeNum(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const cleaned = Number(raw.replace(/[$,%\s,]/g, ''));
    if (Number.isFinite(cleaned)) return cleaned;
  }
  return 0;
}

function normalizeSafeUri(uri: unknown): string | null {
  if (typeof uri !== 'string') return null;
  try {
    const u = new URL(uri.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    return null;
  }
  return null;
}

function normalizeResearchPayload(
  rawResp: Record<string, unknown>,
  fallbackSymbol: string
): AiCryptoWebResearchResponse {
  const rawRes =
    rawResp.research && typeof rawResp.research === 'object'
      ? (rawResp.research as Record<string, unknown>)
      : {};

  const sentRaw = String(rawRes.marketSentiment || 'MIXED').toUpperCase();
  const marketSentiment: AiCryptoResearchData['marketSentiment'] =
    sentRaw === 'BULLISH' || sentRaw === 'BEARISH' || sentRaw === 'NEUTRAL' || sentRaw === 'MIXED'
      ? sentRaw
      : 'MIXED';

  const catalysts: AiSearchCatalyst[] = Array.isArray(rawRes.catalysts)
    ? rawRes.catalysts
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => {
          const imp = String(c.impact || 'NEUTRAL').toUpperCase();
          return {
            title: String(c.title || 'Market Catalyst'),
            impact: (imp === 'BULLISH' || imp === 'BEARISH' ? imp : 'NEUTRAL') as AiSearchCatalyst['impact'],
            timeframe: String(c.timeframe || 'Recent'),
            summary: String(c.summary || ''),
          };
        })
        .filter((c) => c.summary.trim().length > 0 || c.title.trim().length > 0)
    : [];

  const riskEvents: AiSearchRiskEvent[] = Array.isArray(rawRes.riskEvents)
    ? rawRes.riskEvents
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => {
          const sev = String(r.severity || 'MEDIUM').toUpperCase();
          return {
            event: String(r.event || 'Scheduled Event'),
            timing: String(r.timing || 'Upcoming'),
            severity: (sev === 'HIGH' || sev === 'LOW' ? sev : 'MEDIUM') as AiSearchRiskEvent['severity'],
            impactNote: String(r.impactNote || ''),
          };
        })
    : [];

  const aiCases: AiRefinedCase[] = Array.isArray(rawRes.aiCases)
    ? rawRes.aiCases
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => {
          const sideRaw = String(c.side || 'LONG').toUpperCase();
          const side: 'LONG' | 'SHORT' = sideRaw === 'SHORT' ? 'SHORT' : 'LONG';
          const entryPrice = normalizeNum(c.entryPrice);
          const stopLoss = normalizeNum(c.stopLoss);
          const target1 = normalizeNum(c.target1);
          const target2 = normalizeNum(c.target2);
          return {
            title: String(c.title || `AI ${side} Scenario`),
            side,
            timeframe: String(c.timeframe || '1h'),
            triggerCondition: String(c.triggerCondition || ''),
            catalystLink: String(c.catalystLink || ''),
            entryPrice,
            entryZoneText: String(c.entryZoneText || (entryPrice > 0 ? String(entryPrice) : '—')),
            stopLoss,
            target1,
            target2,
            winProbPct: Math.min(90, Math.max(30, Math.round(normalizeNum(c.winProbPct) || 60))),
            rationale: String(c.rationale || ''),
          };
        })
        .filter((c) => c.title.trim().length > 0)
    : [];

  const groundingSources: AiGroundingSource[] = Array.isArray(rawResp.groundingSources)
    ? rawResp.groundingSources
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => {
          const safe = normalizeSafeUri(s.uri);
          if (!safe) return null;
          return {
            title: String(s.title || safe),
            uri: safe,
          };
        })
        .filter((x): x is AiGroundingSource => x !== null)
    : [];

  const webSearchQueries = Array.isArray(rawResp.webSearchQueries)
    ? rawResp.webSearchQueries.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
    : [];

  return {
    ok: true,
    model: String(rawResp.model || 'gemini-4-hydrogen'),
    symbol: String(rawResp.symbol || fallbackSymbol).toUpperCase(),
    cached: Boolean(rawResp.cached),
    fetchedAt: typeof rawResp.fetchedAt === 'number' ? rawResp.fetchedAt : Date.now(),
    research: {
      symbol: String(rawRes.symbol || fallbackSymbol).toUpperCase(),
      assetName: String(rawRes.assetName || fallbackSymbol),
      marketSentiment,
      confidencePct: Math.min(95, Math.max(25, Math.round(normalizeNum(rawRes.confidencePct) || 62))),
      headline: String(rawRes.headline || 'Live Web & Derivatives Synthesis'),
      fundamentalBrief: String(rawRes.fundamentalBrief || ''),
      quantAlignmentNote: String(rawRes.quantAlignmentNote || ''),
      catalysts,
      riskEvents,
      aiCases,
      bullCasePoints: Array.isArray(rawRes.bullCasePoints)
        ? rawRes.bullCasePoints.map((x) => String(x)).filter(Boolean)
        : [],
      bearCasePoints: Array.isArray(rawRes.bearCasePoints)
        ? rawRes.bearCasePoints.map((x) => String(x)).filter(Boolean)
        : [],
    },
    groundingSources,
    webSearchQueries,
  };
}

export function getCachedAiCryptoResearch(symbol: string): AiCryptoWebResearchResponse | null {
  const key = symbol.trim().toUpperCase();
  const entry = CLIENT_AI_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > CLIENT_AI_CACHE_TTL_MS) {
    CLIENT_AI_CACHE.delete(key);
    return null;
  }
  return entry.data;
}

export function getAllCachedAiCryptoResearch(): Record<string, AiCryptoWebResearchResponse> {
  const out: Record<string, AiCryptoWebResearchResponse> = {};
  const now = Date.now();
  for (const [key, entry] of CLIENT_AI_CACHE.entries()) {
    if (now - entry.at <= CLIENT_AI_CACHE_TTL_MS) {
      out[key] = entry.data;
    }
  }
  return out;
}

export async function fetchAiCryptoWebResearch(
  symbol: string,
  quantContext: AiQuantContextPayload,
  force = false
): Promise<AiCryptoWebResearchResponse> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!force) {
    const cached = getCachedAiCryptoResearch(cleanSym);
    if (cached) return { ...cached, cached: true };
  }

  const existing = CLIENT_AI_INFLIGHT.get(cleanSym);
  if (existing && !force) return existing;

  const task = (async () => {
    const res = await fetch('/api/gemini/crypto-research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: cleanSym,
        force,
        quantContext,
      }),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || json.ok === false) {
      const msg =
        typeof json.error === 'string' && json.error.trim()
          ? json.error.trim()
          : `AI search failed (HTTP ${res.status})`;
      const retryAfter =
        typeof json.retryAfterSec === 'number' ? json.retryAfterSec : undefined;
      throw new AiResearchRequestError(msg, res.status, retryAfter);
    }

    const normalized = normalizeResearchPayload(json, cleanSym);
    CLIENT_AI_CACHE.set(cleanSym, { at: Date.now(), data: normalized });
    return normalized;
  })().finally(() => {
    CLIENT_AI_INFLIGHT.delete(cleanSym);
  });

  CLIENT_AI_INFLIGHT.set(cleanSym, task);
  return task;
}

export function buildQuantContextFromOpportunity(opp: OpportunityCandidate): AiQuantContextPayload {
  const pred = opp.individualPrediction;
  const mtfSummary = (['15m', '1h', '4h', '1d'] as const)
    .map((t) => {
      const c = opp.tfCells[t];
      return c ? `${t}:${c.bias}(${c.compositeScore})` : null;
    })
    .filter(Boolean)
    .join(', ');

  const topCasesSummary = opp.cases
    .slice(0, 3)
    .map((c) => `${c.shortTitle}:${c.side}@${c.entryPrice}(SL:${c.stopLoss},T1:${c.target1},${c.winProbPct}%)`)
    .join(' | ');

  return {
    displayName: opp.displayName,
    markPrice: opp.markPrice,
    change24hPct: opp.priceChange24hPct,
    openInterestUsd: opp.openInterestUsd,
    oiChange4hPct: opp.oiChange4hPct,
    fundingRatePct: opp.fundingRatePct,
    takerRatio: opp.takerBuySellRatio,
    quantBias: pred?.overallBias || opp.tradeSide,
    compositeScore: pred?.compositeScore ?? opp.opportunityScore,
    winProbPct: opp.winProbPct,
    longLiqNearUsd: pred?.longLiqNear4PctUsd ?? opp.longLiqAt3PctUsd,
    shortLiqNearUsd: pred?.shortLiqNear4PctUsd ?? opp.shortLiqAt3PctUsd,
    primaryMagnetPrice: pred?.primaryMagnetPrice ?? null,
    mtfSummary,
    topCasesSummary,
  };
}

export function buildQuantContextFromIndividual(params: {
  symbol: string;
  displayName?: string;
  markPrice: number;
  change24hPct?: number;
  deriv: DetailedDerivativesSnapshot | null;
  prediction: CoinMovementPrediction | null;
  mtfRows: { tf: string; comp: number | null; verdict: string }[];
  takerRatio?: number | null;
}): AiQuantContextPayload {
  const { displayName, markPrice, change24hPct, deriv, prediction, mtfRows, takerRatio } = params;
  const mtfSummary = mtfRows
    .filter((r) => r.comp != null)
    .map((r) => `${r.tf}:${r.verdict}(${r.comp})`)
    .join(', ');

  const topCasesSummary = prediction
    ? `Bull>${prediction.bullScenario.targets[0]} (Inv ${prediction.bullScenario.invalidation}) | Bear<${prediction.bearScenario.targets[0]} (Inv ${prediction.bearScenario.invalidation})`
    : undefined;

  return {
    displayName,
    markPrice,
    change24hPct,
    openInterestUsd: deriv?.openInterestUsd || 0,
    oiChange4hPct: deriv?.oiChange4hPct ?? null,
    fundingRatePct: deriv ? deriv.fundingRate * 100 : undefined,
    takerRatio: takerRatio ?? null,
    quantBias: prediction?.overallBias,
    compositeScore: prediction?.compositeScore,
    winProbPct: prediction?.confidencePct,
    longLiqNearUsd: prediction?.longLiqNear4PctUsd,
    shortLiqNearUsd: prediction?.shortLiqNear4PctUsd,
    primaryMagnetPrice: prediction?.primaryMagnetPrice ?? null,
    mtfSummary,
    topCasesSummary,
  };
}
