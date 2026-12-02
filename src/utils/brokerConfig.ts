import { BrokerAssetRate, BrokerProfile } from '../types';
import { readStorageJson, readStorageString, writeStorageJson, writeStorageString } from './format';

const BROKERS_STORAGE_KEY = 'trackerdesk-brokers-v1';
const ACTIVE_BROKER_KEY = 'trackerdesk-active-broker-v1';
export const BROKERS_UPDATED_EVENT = 'td-brokers-updated';

export const BROKER_ASSET_DEFAULTS: Record<
  string,
  { price: number; change: number; category: 'crypto' | 'metal' | 'crude' }
> = {
  XAUTUSDT: { price: 2700, change: 5, category: 'metal' },
  BTCUSDT: { price: 90000, change: 100, category: 'crypto' },
  ZECUSDT: { price: 50, change: 1, category: 'crypto' },
  SOLUSDT: { price: 200, change: 1, category: 'crypto' },
  CLUSDT: { price: 70, change: 1, category: 'crude' },
};

export function inferBrokerAssetCategory(sym: string): 'crypto' | 'metal' | 'crude' {
  const s = sym.toUpperCase();
  if (/XAUT|PAXG|GOLD|XAU|XAG|SILVER|GC=F|SI=F|COPPER|PLAT|PALL/.test(s)) return 'metal';
  if (/CL|CRUDE|WTI|BRENT|BZ=F|NG=F|NATGAS|OIL/.test(s)) return 'crude';
  return 'crypto';
}

export function defaultMarginFormula(marginDivisor: number): string {
  const safeDiv = marginDivisor > 0 ? marginDivisor : 1;
  return safeDiv === 1 ? 'price * qty' : `price * qty / ${safeDiv}`;
}

export function defaultReturnFormula(pointsPerDollarAt001: number): string {
  const safePts = pointsPerDollarAt001 > 0 ? pointsPerDollarAt001 : 1;
  return safePts === 1 ? 'change * (qty / 0.01)' : `change * (qty / 0.01) / ${safePts}`;
}

export interface FormulaEvalResult {
  ok: true;
  value: number;
}

export interface FormulaEvalError {
  ok: false;
  error: string;
}

/**
 * Safe recursive-descent arithmetic parser for broker margin & return formulas.
 * Supports: +, -, *, /, unary +/-, parentheses (), decimal numbers,
 * and variables: price (p, px), qty (q, lot, lots), change (chg, diff, move, delta, pts, pt).
 */
export function evaluateBrokerFormula(
  formula: string,
  vars: { price?: number; qty?: number; change?: number }
): FormulaEvalResult | FormulaEvalError {
  const src = String(formula || '').trim();
  if (!src) return { ok: false, error: 'Formula is empty' };

  type Tok =
    | { type: 'num'; v: number }
    | { type: 'id'; v: string }
    | { type: 'op'; v: '+' | '-' | '*' | '/' | '(' | ')' };

  const tokens: Tok[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '(' || ch === ')') {
      tokens.push({ type: 'op', v: ch });
      i += 1;
      continue;
    }
    if (ch === '×') {
      tokens.push({ type: 'op', v: '*' });
      i += 1;
      continue;
    }
    if (ch === '÷') {
      tokens.push({ type: 'op', v: '/' });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let dots = 0;
      while (j < src.length && /[0-9.]/.test(src[j])) {
        if (src[j] === '.') dots += 1;
        j += 1;
      }
      if (dots > 1) return { ok: false, error: `Invalid number "${src.slice(i, j)}"` };
      const num = Number(src.slice(i, j));
      if (!Number.isFinite(num)) return { ok: false, error: `Invalid number "${src.slice(i, j)}"` };
      tokens.push({ type: 'num', v: num });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j += 1;
      tokens.push({ type: 'id', v: src.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    return { ok: false, error: `Unexpected character "${ch}"` };
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const resolveVar = (name: string): number | null => {
    if (name === 'price' || name === 'p' || name === 'px') {
      return Number.isFinite(vars.price) ? (vars.price as number) : 0;
    }
    if (name === 'qty' || name === 'q' || name === 'lot' || name === 'lots') {
      return Number.isFinite(vars.qty) ? (vars.qty as number) : 0.01;
    }
    if (
      name === 'change' ||
      name === 'chg' ||
      name === 'diff' ||
      name === 'move' ||
      name === 'delta' ||
      name === 'pts' ||
      name === 'pt'
    ) {
      return Number.isFinite(vars.change) ? (vars.change as number) : 1;
    }
    return null;
  };

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek()!.v === '+' || peek()!.v === '-')) {
      const op = consume().v;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek()!.v === '*' || peek()!.v === '/')) {
      const op = consume().v;
      const right = parseUnary();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    const t = peek();
    if (t?.type === 'op' && (t.v === '+' || t.v === '-')) {
      consume();
      const val = parseUnary();
      return t.v === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (!t) throw new Error('Unexpected end of formula');
    if (t.type === 'num') {
      consume();
      return t.v;
    }
    if (t.type === 'id') {
      consume();
      const resolved = resolveVar(t.v);
      if (resolved === null) {
        throw new Error(`Unknown variable "${t.v}". Use price, qty, change.`);
      }
      return resolved;
    }
    if (t.type === 'op' && t.v === '(') {
      consume();
      const val = parseExpr();
      const close = peek();
      if (!close || close.type !== 'op' || close.v !== ')') {
        throw new Error('Missing closing parenthesis ")"');
      }
      consume();
      return val;
    }
    throw new Error(`Unexpected token "${String(t.v)}"`);
  };

  try {
    const value = parseExpr();
    if (pos < tokens.length) {
      return { ok: false, error: `Unexpected token near "${String(tokens[pos].v)}"` };
    }
    if (!Number.isFinite(value)) {
      return { ok: false, error: 'Formula evaluated to non-finite number' };
    }
    return { ok: true, value };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid formula syntax',
    };
  }
}

const DANA_CORE_RATES: Record<string, BrokerAssetRate> = {
  XAUTUSDT: {
    symbol: 'XAUTUSDT',
    label: 'XAUT (MiniGold)',
    pointsPerDollarAt001: 5, // $1 return in $5 price change at 0.01 lot
    marginDivisor: 25, // margin = price * qty / 25
    marginFormula: 'price * qty / 25',
    returnFormula: 'change * (qty / 0.01) / 5',
  },
  BTCUSDT: {
    symbol: 'BTCUSDT',
    label: 'BTC',
    pointsPerDollarAt001: 100, // $1 return on $100 point change at 0.01 lot
    marginDivisor: 250, // margin = price * qty / 250
    marginFormula: 'price * qty / 250',
    returnFormula: 'change * (qty / 0.01) / 100',
  },
  ZECUSDT: {
    symbol: 'ZECUSDT',
    label: 'ZEC',
    pointsPerDollarAt001: 1, // return equals price change at 0.01 lot
    marginDivisor: 1, // margin = price * qty
    marginFormula: 'price * qty',
    returnFormula: 'change * (qty / 0.01)',
  },
  SOLUSDT: {
    symbol: 'SOLUSDT',
    label: 'SOL',
    pointsPerDollarAt001: 1, // return equals price change at 0.01 lot
    marginDivisor: 0.5, // margin = price * qty / 0.5
    marginFormula: 'price * qty / 0.5',
    returnFormula: 'change * (qty / 0.01)',
  },
  CLUSDT: {
    symbol: 'CLUSDT',
    label: 'CRUDE (WTI)',
    pointsPerDollarAt001: 1, // equal to SOL: return equals price change at 0.01 lot
    marginDivisor: 0.5, // margin = price * qty / 0.5
    marginFormula: 'price * qty / 0.5',
    returnFormula: 'change * (qty / 0.01)',
  },
};

const cloneRates = (rates: Record<string, BrokerAssetRate>): Record<string, BrokerAssetRate> => {
  const out: Record<string, BrokerAssetRate> = {};
  for (const [k, v] of Object.entries(rates)) {
    out[k] = { ...v };
  }
  return out;
};

export const BUILTIN_BROKERS: BrokerProfile[] = [
  {
    id: 'dana',
    name: 'Dana',
    isBuiltin: true,
    defaultLotSize: 0.01,
    defaultSlCapUsd: 3,
    feePer001LotUsd: 0,
    roundTurnPct: 0,
    swapDailyPer001Usd: 0,
    assetRates: cloneRates(DANA_CORE_RATES),
    categoryDefaults: {
      crypto: {
        pointsPerDollarAt001: 100,
        marginDivisor: 100,
        marginFormula: 'price * qty / 100',
        returnFormula: 'change * (qty / 0.01) / 100',
      },
      metal: {
        pointsPerDollarAt001: 5,
        marginDivisor: 25,
        marginFormula: 'price * qty / 25',
        returnFormula: 'change * (qty / 0.01) / 5',
      },
      crude: {
        pointsPerDollarAt001: 1,
        marginDivisor: 0.5,
        marginFormula: 'price * qty / 0.5',
        returnFormula: 'change * (qty / 0.01)',
      },
    },
  },
  {
    id: 'shark',
    name: 'Shark',
    isBuiltin: true,
    defaultLotSize: 0.01,
    defaultSlCapUsd: 3,
    feePer001LotUsd: 0.1,
    roundTurnPct: 0.04,
    swapDailyPer001Usd: 0.05,
    assetRates: cloneRates(DANA_CORE_RATES),
    categoryDefaults: {
      crypto: {
        pointsPerDollarAt001: 100,
        marginDivisor: 100,
        marginFormula: 'price * qty / 100',
        returnFormula: 'change * (qty / 0.01) / 100',
      },
      metal: {
        pointsPerDollarAt001: 5,
        marginDivisor: 25,
        marginFormula: 'price * qty / 25',
        returnFormula: 'change * (qty / 0.01) / 5',
      },
      crude: {
        pointsPerDollarAt001: 1,
        marginDivisor: 0.5,
        marginFormula: 'price * qty / 0.5',
        returnFormula: 'change * (qty / 0.01)',
      },
    },
  },
];

export function cloneBrokerProfile(b: BrokerProfile): BrokerProfile {
  return {
    ...b,
    assetRates: cloneRates(b.assetRates),
    categoryDefaults: {
      crypto: { ...b.categoryDefaults.crypto },
      metal: { ...b.categoryDefaults.metal },
      crude: { ...b.categoryDefaults.crude },
    },
  };
}

export function getDefaultBrokerById(id: string): BrokerProfile {
  const found = BUILTIN_BROKERS.find((b) => b.id === id) || BUILTIN_BROKERS[0];
  return cloneBrokerProfile(found);
}

function mergeBrokerWithDefaults(raw: Partial<BrokerProfile>, fallback: BrokerProfile): BrokerProfile {
  const assetRates: Record<string, BrokerAssetRate> = cloneRates(fallback.assetRates);
  if (raw.assetRates && typeof raw.assetRates === 'object') {
    for (const [k, v] of Object.entries(raw.assetRates)) {
      if (!v || typeof v !== 'object') continue;
      const sym = String(v.symbol || k).toUpperCase();
      const pts = Number(v.pointsPerDollarAt001);
      const div = Number(v.marginDivisor);
      const safePts = Number.isFinite(pts) && pts > 0 ? pts : 1;
      const safeDiv = Number.isFinite(div) && div > 0 ? div : 1;
      const marginFormula =
        typeof v.marginFormula === 'string' && v.marginFormula.trim()
          ? v.marginFormula.trim()
          : defaultMarginFormula(safeDiv);
      const returnFormula =
        typeof v.returnFormula === 'string' && v.returnFormula.trim()
          ? v.returnFormula.trim()
          : defaultReturnFormula(safePts);

      assetRates[sym] = {
        symbol: sym,
        label: typeof v.label === 'string' && v.label ? v.label : sym.replace(/USDT$/, ''),
        pointsPerDollarAt001: safePts,
        marginDivisor: safeDiv,
        marginFormula,
        returnFormula,
      };
    }
  }

  const mergeCat = (cat: 'crypto' | 'metal' | 'crude') => {
    const rawCat = raw.categoryDefaults?.[cat];
    const fbCat = fallback.categoryDefaults[cat];
    const pts = Number(rawCat?.pointsPerDollarAt001) > 0 ? Number(rawCat?.pointsPerDollarAt001) : fbCat.pointsPerDollarAt001;
    const div = Number(rawCat?.marginDivisor) > 0 ? Number(rawCat?.marginDivisor) : fbCat.marginDivisor;
    return {
      pointsPerDollarAt001: pts,
      marginDivisor: div,
      marginFormula:
        typeof rawCat?.marginFormula === 'string' && rawCat.marginFormula.trim()
          ? rawCat.marginFormula.trim()
          : defaultMarginFormula(div),
      returnFormula:
        typeof rawCat?.returnFormula === 'string' && rawCat.returnFormula.trim()
          ? rawCat.returnFormula.trim()
          : defaultReturnFormula(pts),
    };
  };

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : fallback.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : fallback.name,
    isBuiltin: Boolean(raw.isBuiltin ?? fallback.isBuiltin),
    defaultLotSize:
      Number.isFinite(Number(raw.defaultLotSize)) && Number(raw.defaultLotSize) > 0
        ? Number(raw.defaultLotSize)
        : fallback.defaultLotSize,
    defaultSlCapUsd:
      Number.isFinite(Number(raw.defaultSlCapUsd)) && Number(raw.defaultSlCapUsd) > 0
        ? Number(raw.defaultSlCapUsd)
        : fallback.defaultSlCapUsd,
    feePer001LotUsd:
      Number.isFinite(Number(raw.feePer001LotUsd)) && Number(raw.feePer001LotUsd) >= 0
        ? Number(raw.feePer001LotUsd)
        : fallback.feePer001LotUsd,
    roundTurnPct:
      Number.isFinite(Number(raw.roundTurnPct)) && Number(raw.roundTurnPct) >= 0
        ? Number(raw.roundTurnPct)
        : fallback.roundTurnPct,
    swapDailyPer001Usd:
      Number.isFinite(Number(raw.swapDailyPer001Usd)) && Number(raw.swapDailyPer001Usd) >= 0
        ? Number(raw.swapDailyPer001Usd)
        : fallback.swapDailyPer001Usd,
    assetRates,
    categoryDefaults: {
      crypto: mergeCat('crypto'),
      metal: mergeCat('metal'),
      crude: mergeCat('crude'),
    },
  };
}

export function readBrokerProfiles(): BrokerProfile[] {
  const defaults = BUILTIN_BROKERS.map((b) => getDefaultBrokerById(b.id));
  const raw = readStorageJson<Partial<BrokerProfile>[] | null>(BROKERS_STORAGE_KEY, null);
  if (!Array.isArray(raw) || !raw.length) return defaults;

  const result: BrokerProfile[] = [];
  const seen = new Set<string>();

  // Ensure Dana and Shark always exist with any user overrides preserved
  for (const def of defaults) {
    const saved = raw.find((x) => x && x.id === def.id);
    result.push(saved ? mergeBrokerWithDefaults(saved, def) : def);
    seen.add(def.id);
  }
  // Preserve any user-created custom brokers
  for (const x of raw) {
    if (!x || typeof x.id !== 'string' || seen.has(x.id)) continue;
    seen.add(x.id);
    result.push(mergeBrokerWithDefaults(x, defaults[0]));
  }
  return result;
}

export function writeBrokerProfiles(profiles: BrokerProfile[]) {
  writeStorageJson(BROKERS_STORAGE_KEY, profiles);
  try {
    window.dispatchEvent(new Event(BROKERS_UPDATED_EVENT));
  } catch {
    // ignore dispatch errors
  }
}

export function readActiveBrokerId(): string {
  return readStorageString(ACTIVE_BROKER_KEY, 'dana') || 'dana';
}

export function writeActiveBrokerId(id: string) {
  writeStorageString(ACTIVE_BROKER_KEY, id);
  try {
    window.dispatchEvent(new Event(BROKERS_UPDATED_EVENT));
  } catch {
    // ignore dispatch errors
  }
}

export function resolveAssetContractRate(
  broker: BrokerProfile,
  symbol: string,
  category: 'crypto' | 'metal' | 'crude' = 'crypto'
): {
  pointsPerDollarAt001: number;
  marginDivisor: number;
  marginFormula: string;
  returnFormula: string;
} {
  const sym = symbol.toUpperCase();
  const formatOut = (r: {
    pointsPerDollarAt001: number;
    marginDivisor: number;
    marginFormula?: string;
    returnFormula?: string;
  }) => ({
    pointsPerDollarAt001: r.pointsPerDollarAt001,
    marginDivisor: r.marginDivisor,
    marginFormula: r.marginFormula?.trim() || defaultMarginFormula(r.marginDivisor),
    returnFormula: r.returnFormula?.trim() || defaultReturnFormula(r.pointsPerDollarAt001),
  });

  if (broker.assetRates[sym]) {
    return formatOut(broker.assetRates[sym]);
  }
  // Map Gold/Energy aliases cleanly to XAUT / CRUDE rules if not overridden explicitly
  if ((sym === 'PAXGUSDT' || sym === 'XAUUSDT' || sym === 'MINIGOLD') && broker.assetRates.XAUTUSDT) {
    return formatOut(broker.assetRates.XAUTUSDT);
  }
  if ((sym === 'NATGASUSDT' || sym === 'CRUDEUSDT' || sym === 'WTIUSDT') && broker.assetRates.CLUSDT) {
    return formatOut(broker.assetRates.CLUSDT);
  }

  const catDefault = broker.categoryDefaults[category] || broker.categoryDefaults.crypto;
  return formatOut(catDefault);
}

export interface ComputedPositionMetrics {
  pointsPerDollarAt001: number;
  marginDivisor: number;
  marginFormula: string;
  returnFormula: string;
  /** USD P&L per 1.00 price-point move at the requested lotSize */
  dollarPerPoint: number;
  /** Effective USD position value = entryPrice * dollarPerPoint */
  notionalUsd: number;
  /** Margin blocked = custom marginFormula or (entryPrice * lotSize) / marginDivisor */
  marginBlockedUsd: number;
  /** Estimated round-turn broker charges = fixed fee scaled by lot + variable % of notional */
  estChargesUsd: number;
}

export function computePositionMetrics(params: {
  broker: BrokerProfile;
  symbol: string;
  category?: 'crypto' | 'metal' | 'crude';
  entryPrice: number;
  lotSize: number;
}): ComputedPositionMetrics {
  const { broker, symbol, category = 'crypto', entryPrice, lotSize } = params;
  const safeLot = lotSize > 0 ? lotSize : 0.01;
  const safePrice = entryPrice > 0 ? entryPrice : 1;
  const resolved = resolveAssetContractRate(broker, symbol, category);

  const safePts = resolved.pointsPerDollarAt001 > 0 ? resolved.pointsPerDollarAt001 : 100;
  const safeDiv = resolved.marginDivisor > 0 ? resolved.marginDivisor : 1;
  const lotUnitsOf001 = safeLot / 0.01;

  // Evaluate custom return formula for a 1.00 point move at requested lotSize
  let dollarPerPoint = lotUnitsOf001 / safePts;
  let effectivePtsAt001 = safePts;
  const retEval1 = evaluateBrokerFormula(resolved.returnFormula, {
    price: safePrice,
    qty: safeLot,
    change: 1,
  });
  if (retEval1.ok && Number.isFinite(retEval1.value) && retEval1.value > 0) {
    dollarPerPoint = retEval1.value;
    const retAt001 = evaluateBrokerFormula(resolved.returnFormula, {
      price: safePrice,
      qty: 0.01,
      change: 1,
    });
    if (retAt001.ok && retAt001.value > 0) {
      effectivePtsAt001 = Number((1 / retAt001.value).toFixed(4));
    }
  }

  // Evaluate custom margin formula
  let marginBlockedUsd = (safePrice * safeLot) / safeDiv;
  let effectiveDiv = safeDiv;
  const mgnEval = evaluateBrokerFormula(resolved.marginFormula, {
    price: safePrice,
    qty: safeLot,
    change: 1,
  });
  if (mgnEval.ok && Number.isFinite(mgnEval.value) && mgnEval.value >= 0) {
    marginBlockedUsd = mgnEval.value;
    if (mgnEval.value > 0) {
      effectiveDiv = Number(((safePrice * safeLot) / mgnEval.value).toFixed(4));
    }
  }

  const notionalUsd = safePrice * dollarPerPoint;
  const fixedCharge = lotUnitsOf001 * Math.max(0, broker.feePer001LotUsd || 0);
  const pctCharge = notionalUsd * (Math.max(0, broker.roundTurnPct || 0) / 100);
  const estChargesUsd = fixedCharge + pctCharge;

  return {
    pointsPerDollarAt001: effectivePtsAt001,
    marginDivisor: effectiveDiv,
    marginFormula: resolved.marginFormula,
    returnFormula: resolved.returnFormula,
    dollarPerPoint,
    notionalUsd,
    marginBlockedUsd,
    estChargesUsd,
  };
}

export interface BrokerSimulationResult {
  marginBlockedUsd: number;
  grossReturnUsd: number;
  estChargesUsd: number;
  swapUsd: number;
  netReturnUsd: number;
  dollarPerPoint: number;
  roePct: number;
  marginFormula: string;
  returnFormula: string;
}

export function simulateBrokerTrade(params: {
  broker: BrokerProfile;
  symbol: string;
  category?: 'crypto' | 'metal' | 'crude';
  price: number;
  priceChange: number;
  lotSize: number;
  holdDays?: number;
}): BrokerSimulationResult {
  const { broker, symbol, category = 'crypto', price, priceChange, lotSize, holdDays = 0 } = params;
  const metrics = computePositionMetrics({
    broker,
    symbol,
    category,
    entryPrice: price,
    lotSize,
  });

  const safeLot = lotSize > 0 ? lotSize : 0.01;
  const safePrice = price > 0 ? price : 1;
  const retEval = evaluateBrokerFormula(metrics.returnFormula, {
    price: safePrice,
    qty: safeLot,
    change: priceChange,
  });

  const grossReturnUsd = retEval.ok ? retEval.value : priceChange * metrics.dollarPerPoint;
  const swapUsd =
    Math.max(0, holdDays) * (safeLot / 0.01) * Math.max(0, broker.swapDailyPer001Usd || 0);
  const netReturnUsd = grossReturnUsd - metrics.estChargesUsd - swapUsd;
  const roePct = metrics.marginBlockedUsd > 0 ? (netReturnUsd / metrics.marginBlockedUsd) * 100 : 0;

  return {
    marginBlockedUsd: metrics.marginBlockedUsd,
    grossReturnUsd,
    estChargesUsd: metrics.estChargesUsd,
    swapUsd,
    netReturnUsd,
    dollarPerPoint: metrics.dollarPerPoint,
    roePct,
    marginFormula: metrics.marginFormula,
    returnFormula: metrics.returnFormula,
  };
}
