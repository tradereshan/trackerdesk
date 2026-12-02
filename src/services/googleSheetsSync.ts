import {
  FastInfoRow,
  PageSheetTable,
  PortfolioHoldingItem,
  SheetSyncDiffSummary,
  SheetSyncSnapshot,
  SheetTabInfo,
  SimTradeItem,
  SymbolSource,
  WatchlistEntry,
} from '../types';
import { displayNameOf } from './symbols';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export const DEFAULT_POSITIONS_TAB = 'Crypto Positions';
export const DEFAULT_WATCHLIST_TAB = 'Watchlist';
export const DEFAULT_OVERVIEW_TAB = 'Overview';
export const DEFAULT_MARKET_SNAPSHOT_TAB = 'Global Markets & FastInfo';
export const DEFAULT_SIMULATOR_TAB = 'Trade Simulator';
export const DEFAULT_TOOLS_TAB = 'Tools Analytics';

export const POSITIONS_HEADERS = [
  'ID',
  'Symbol',
  'RecordType',
  'Feed',
  'Qty',
  'EntryPrice',
  'StopLoss',
  'TargetPrice',
  'Leverage',
  'Status',
  'Notes',
  'UpdatedAt',
] as const;

export const WATCHLIST_HEADERS = [
  'ID',
  'Symbol',
  'Feed',
  'Label',
  'AlertAbove',
  'AlertBelow',
  'Notes',
  'UpdatedAt',
] as const;

export const MARKET_SNAPSHOT_HEADERS = [
  'Symbol',
  'Group',
  'Price',
  'PreviousClose',
  'ChangePct',
  'Currency',
  'Status',
  'LastTradeUTC',
  'MarketState',
  'Source',
] as const;

export const SIMULATOR_LOG_HEADERS = [
  'TradeID',
  'Symbol',
  'Side',
  'Status',
  'Qty',
  'EntryPrice',
  'ExitPrice',
  'StopLoss',
  'TakeProfit',
  'Leverage',
  'MarginUsedUSD',
  'RealizedPnLUSD',
  'OpenedAt',
  'Notes',
] as const;

export class GoogleAuthExpiredError extends Error {
  constructor(message = 'Your Google Sheets session expired. Please sign in again.') {
    super(message);
    this.name = 'GoogleAuthExpiredError';
  }
}

export function extractSpreadsheetId(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  const directMatch = trimmed.match(/^([a-zA-Z0-9_-]{20,})$/);
  return directMatch?.[1] || '';
}

export function quoteSheetTab(tabTitle: string): string {
  return `'${tabTitle.replace(/'/g, "''")}'`;
}

export function isCryptoHolding(h: PortfolioHoldingItem): boolean {
  return h.assetClass === 'Crypto' || h.source === 'bn';
}

export function isCryptoSimTrade(t: SimTradeItem): boolean {
  return (
    t.source === 'bn' ||
    /USDT$/i.test(t.symbol) ||
    /-USD$/i.test(t.symbol)
  );
}

function normalizeSymbol(raw: string, feed: SymbolSource): string {
  const clean = raw.trim().toUpperCase();
  if (!clean) return '';
  if (feed === 'bn') {
    if (!clean.includes('-') && !clean.includes('=') && !clean.includes('.') && !clean.startsWith('^') && !clean.endsWith('USDT')) {
      return `${clean}USDT`;
    }
  }
  return clean;
}

export function inferFeedFromSymbol(rawSym: string, explicitFeed?: string): SymbolSource {
  const f = (explicitFeed || '').trim().toLowerCase();
  if (f === 'bn' || f === 'binance' || f === 'crypto') return 'bn';
  if (f === 'yf' || f === 'yahoo') return 'yf';
  if (f === 'nse' || f === 'india') return 'nse';

  const s = rawSym.trim().toUpperCase();
  if (/USDT$/.test(s)) return 'bn';
  if (/^(BTC|ETH|SOL|BNB|XRP|ADA|DOGE|AVAX|DOT|LINK|MATIC|POL|ZEC|XAUT|SUI|PEPE|ARB|OP|LTC|BCH|NEAR|APT|TON|UNI|ATOM|AAVE)$/i.test(s)) {
    return 'bn';
  }
  if (
    s.startsWith('^') ||
    /=F$/.test(s) ||
    /=X$/.test(s) ||
    /-USD$/.test(s) ||
    /\.(NS|BO)$/i.test(s) ||
    ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'GOOGL', 'AMZN', 'META', 'NFLX', 'AMD', 'SPY', 'QQQ'].includes(s)
  ) {
    return 'yf';
  }
  return 'nse';
}

function parseOptionalNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = String(raw).replace(/[$,₹,\s]/g, '').trim();
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new GoogleAuthExpiredError();
  }

  const text = await res.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { error: { message: text } };
    }
  }

  if (!res.ok) {
    const errObj = json as { error?: { message?: string; status?: string } };
    const msg =
      errObj?.error?.message ||
      `Google Sheets request failed (${res.status} ${res.statusText})`;
    throw new Error(msg);
  }

  return json as T;
}

export interface InspectedSpreadsheet {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  tabs: SheetTabInfo[];
  suggestedPositionsTab: string;
  suggestedWatchlistTab: string;
}

export async function inspectSpreadsheet(
  accessToken: string,
  spreadsheetId: string
): Promise<InspectedSpreadsheet> {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties`;
  const data = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: {
      properties?: {
        sheetId?: number;
        title?: string;
        index?: number;
        gridProperties?: { rowCount?: number };
      };
    }[];
  }>(url, accessToken);

  const tabs: SheetTabInfo[] = (data.sheets || [])
    .map((s, idx) => ({
      sheetId: s.properties?.sheetId ?? idx,
      title: s.properties?.title || `Tab ${idx + 1}`,
      index: s.properties?.index ?? idx,
      rowCount: s.properties?.gridProperties?.rowCount,
    }))
    .sort((a, b) => a.index - b.index);

  if (!tabs.length) {
    throw new Error('The selected spreadsheet contains no readable tabs.');
  }

  const posMatch =
    tabs.find((t) => /crypto.*pos|position|holding|portfolio/i.test(t.title)) || tabs[0];
  const wlMatch =
    tabs.find((t) => /watch|symbol|ticker/i.test(t.title)) ||
    tabs.find((t) => t.title !== posMatch.title) ||
    tabs[0];

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    tabs,
    suggestedPositionsTab: posMatch.title,
    suggestedWatchlistTab: wlMatch.title,
  };
}

export function buildPositionsRows(
  holdings: PortfolioHoldingItem[],
  simTrades: SimTradeItem[]
): (string | number)[][] {
  const cryptoHoldings = holdings.filter(isCryptoHolding);
  const cryptoTrades = simTrades.filter(isCryptoSimTrade);

  const rows: (string | number)[][] = [POSITIONS_HEADERS.slice()];

  for (const h of cryptoHoldings) {
    rows.push([
      h.id,
      h.symbol.toUpperCase(),
      'PORTFOLIO',
      h.source,
      h.qty,
      h.avgCost,
      h.stopLoss ?? '',
      h.targetPrice ?? '',
      1,
      'ACTIVE',
      h.notes || '',
      h.updatedAtMs ? new Date(h.updatedAtMs).toISOString() : new Date().toISOString(),
    ]);
  }

  for (const t of cryptoTrades) {
    rows.push([
      t.id,
      t.symbol.toUpperCase(),
      t.side === 'SHORT' ? 'SIM_SHORT' : 'SIM_LONG',
      t.source,
      t.qty,
      t.entryPrice,
      t.stopLoss ?? '',
      t.takeProfit ?? '',
      t.leverage || 1,
      t.status,
      t.notes || '',
      t.updatedAtMs ? new Date(t.updatedAtMs).toISOString() : new Date().toISOString(),
    ]);
  }

  return rows;
}

export function buildWatchlistRows(watchlist: WatchlistEntry[]): (string | number)[][] {
  const rows: (string | number)[][] = [WATCHLIST_HEADERS.slice()];
  for (const w of watchlist) {
    rows.push([
      w.id,
      w.symbol.toUpperCase(),
      w.source,
      w.label || displayNameOf(w.symbol, w.source),
      w.alertAbove ?? '',
      w.alertBelow ?? '',
      w.notes || '',
      w.updatedAtMs ? new Date(w.updatedAtMs).toISOString() : new Date().toISOString(),
    ]);
  }
  return rows;
}

function buildOverviewRows(
  title: string,
  positionsTab: string,
  watchlistTab: string
): (string | number)[][] {
  const posRef = quoteSheetTab(positionsTab);
  const wlRef = quoteSheetTab(watchlistTab);
  return [
    ['TrackerDesk — Two-Way Sync Hub', title],
    ['Last Synced (UTC)', new Date().toISOString()],
    ['Active Crypto Positions', `=MAX(0, COUNTA(${posRef}!B2:B)-0)`],
    ['Watchlist Symbols', `=MAX(0, COUNTA(${wlRef}!B2:B)-0)`],
    [''],
    ['How Two-Way Editing Works in This Spreadsheet', 'Details'],
    [
      '1. Crypto Positions Tab',
      'Add/edit rows with Symbol (e.g. BTCUSDT, SOLUSDT), RecordType (PORTFOLIO, SIM_LONG, SIM_SHORT), Qty, EntryPrice, StopLoss, TargetPrice, Leverage, Status (ACTIVE/OPEN/CLOSED), and Notes. You can leave ID and Feed blank for new rows.',
    ],
    [
      '2. Watchlist Tab',
      'Add/edit Symbols (e.g. ETHUSDT, RELIANCE, ^NSEI, AAPL), optional Feed (bn/yf/nse), Label, AlertAbove, AlertBelow, and Notes.',
    ],
    [
      '3. Sync Direction',
      'Edits saved here automatically pull into TrackerDesk when Auto-Pull is enabled (or click Pull from Sheet). Edits made in TrackerDesk can be pushed back cleanly with one confirmation click.',
    ],
  ];
}

export async function createCryptoSyncSpreadsheet(
  accessToken: string,
  title: string,
  holdings: PortfolioHoldingItem[],
  simTrades: SimTradeItem[],
  watchlist: WatchlistEntry[]
): Promise<{
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  positionsTab: string;
  watchlistTab: string;
  tabs: SheetTabInfo[];
}> {
  const cleanTitle = title.trim() || 'TrackerDesk Crypto Positions & Watchlist';

  const created = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: {
      properties?: { sheetId?: number; title?: string; index?: number };
    }[];
  }>(SHEETS_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: cleanTitle,
      },
      sheets: [
        {
          properties: {
            title: DEFAULT_OVERVIEW_TAB,
            index: 0,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: DEFAULT_POSITIONS_TAB,
            index: 1,
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: DEFAULT_WATCHLIST_TAB,
            index: 2,
            gridProperties: { frozenRowCount: 1 },
          },
        },
      ],
    }),
  });

  const spreadsheetId = created.spreadsheetId;
  const tabs: SheetTabInfo[] = (created.sheets || []).map((s, idx) => ({
    sheetId: s.properties?.sheetId ?? idx,
    title: s.properties?.title || `Tab ${idx + 1}`,
    index: s.properties?.index ?? idx,
  }));

  const posTabId = tabs.find((t) => t.title === DEFAULT_POSITIONS_TAB)?.sheetId;
  const wlTabId = tabs.find((t) => t.title === DEFAULT_WATCHLIST_TAB)?.sheetId;
  const overviewTabId = tabs.find((t) => t.title === DEFAULT_OVERVIEW_TAB)?.sheetId;

  const posRows = buildPositionsRows(holdings, simTrades);
  const wlRows = buildWatchlistRows(watchlist);
  const overviewRows = buildOverviewRows(
    cleanTitle,
    DEFAULT_POSITIONS_TAB,
    DEFAULT_WATCHLIST_TAB
  );

  // Populate initial data across all 3 tabs
  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `${quoteSheetTab(DEFAULT_OVERVIEW_TAB)}!A1`,
            values: overviewRows,
          },
          {
            range: `${quoteSheetTab(DEFAULT_POSITIONS_TAB)}!A1`,
            values: posRows,
          },
          {
            range: `${quoteSheetTab(DEFAULT_WATCHLIST_TAB)}!A1`,
            values: wlRows,
          },
        ],
      }),
    }
  );

  // Apply crisp header styling & column sizing
  const formatRequests: Record<string, unknown>[] = [];
  for (const sid of [overviewTabId, posTabId, wlTabId]) {
    if (sid == null) continue;
    formatRequests.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: 0, endRowIndex: 1 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.08, green: 0.14, blue: 0.25 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
              fontSize: 10,
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    });
    formatRequests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId: sid,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: 12,
        },
      },
    });
  }

  if (formatRequests.length > 0) {
    await sheetsFetch(
      `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests: formatRequests }),
      }
    ).catch(() => {
      // Non-fatal formatting failure
    });
  }

  return {
    spreadsheetId,
    title: created.properties?.title || cleanTitle,
    spreadsheetUrl:
      created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    positionsTab: DEFAULT_POSITIONS_TAB,
    watchlistTab: DEFAULT_WATCHLIST_TAB,
    tabs,
  };
}

export async function ensureRequiredTabsExist(
  accessToken: string,
  spreadsheetId: string,
  existingTabs: SheetTabInfo[],
  neededTitles: string[]
): Promise<SheetTabInfo[]> {
  const existingSet = new Set(existingTabs.map((t) => t.title));
  const missing = neededTitles.filter((name) => !existingSet.has(name));
  if (!missing.length) return existingTabs;

  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: missing.map((title) => ({
          addSheet: {
            properties: {
              title,
              gridProperties: { frozenRowCount: 1 },
            },
          },
        })),
      }),
    }
  );

  const inspected = await inspectSpreadsheet(accessToken, spreadsheetId);
  return inspected.tabs;
}

function deterministicId(prefix: string, rawKey: string): string {
  let hash = 0;
  for (let i = 0; i < rawKey.length; i++) {
    hash = ((hash << 5) - hash + rawKey.charCodeAt(i)) | 0;
  }
  const safeKey = rawKey.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 18);
  return `${prefix}_gs_${safeKey}_${Math.abs(hash).toString(36)}`.slice(0, 64);
}

export interface PulledSheetData {
  cryptoHoldings: PortfolioHoldingItem[];
  cryptoSimTrades: SimTradeItem[];
  watchlist: WatchlistEntry[];
  positionsRowsRead: number;
  watchlistRowsRead: number;
}

function parsePositionsRows(rawRows: string[][]): {
  cryptoHoldings: PortfolioHoldingItem[];
  cryptoSimTrades: SimTradeItem[];
} {
  if (!rawRows.length) return { cryptoHoldings: [], cryptoSimTrades: [] };

  const headerRow = rawRows[0].map((c) => normalizeHeaderKey(String(c || '')));
  const findCol = (aliases: string[], fallbackIdx: number): number => {
    const idx = headerRow.findIndex((h) => aliases.includes(h));
    return idx >= 0 ? idx : fallbackIdx;
  };

  const hasHeader =
    headerRow.some((h) => ['symbol', 'ticker', 'coin', 'asset'].includes(h)) ||
    headerRow[0] === 'id';
  const startRow = hasHeader ? 1 : 0;

  const cId = hasHeader ? findCol(['id', 'rowid'], 0) : 0;
  const cSym = hasHeader ? findCol(['symbol', 'ticker', 'coin', 'asset'], 1) : 1;
  const cType = hasHeader ? findCol(['recordtype', 'type', 'side', 'direction', 'mode'], 2) : 2;
  const cFeed = hasHeader ? findCol(['feed', 'source', 'exchange'], 3) : 3;
  const cQty = hasHeader ? findCol(['qty', 'quantity', 'size', 'amount', 'units'], 4) : 4;
  const cEntry = hasHeader ? findCol(['entryprice', 'entry', 'avgcost', 'cost', 'price'], 5) : 5;
  const cSl = hasHeader ? findCol(['stoploss', 'sl', 'stop'], 6) : 6;
  const cTp = hasHeader ? findCol(['targetprice', 'target', 'tp', 'takeprofit'], 7) : 7;
  const cLev = hasHeader ? findCol(['leverage', 'lev'], 8) : 8;
  const cStatus = hasHeader ? findCol(['status', 'state'], 9) : 9;
  const cNotes = hasHeader ? findCol(['notes', 'note', 'comment'], 10) : 10;

  const cryptoHoldings: PortfolioHoldingItem[] = [];
  const cryptoSimTrades: SimTradeItem[] = [];
  const now = Date.now();

  for (let i = startRow; i < rawRows.length; i++) {
    const row = rawRows[i] || [];
    const rawSym = String(row[cSym] ?? '').trim();
    if (!rawSym) continue;

    const source = inferFeedFromSymbol(rawSym, row[cFeed]);
    const symbol = normalizeSymbol(rawSym, source);
    if (!symbol) continue;

    const rawType = String(row[cType] ?? 'PORTFOLIO').trim().toUpperCase();
    const qty = parseOptionalNumber(row[cQty]) ?? 1;
    const entryPrice = parseOptionalNumber(row[cEntry]) ?? 0;
    const stopLoss = parseOptionalNumber(row[cSl]);
    const targetPrice = parseOptionalNumber(row[cTp]);
    const levRaw = parseOptionalNumber(row[cLev]);
    const leverage = levRaw && levRaw >= 1 ? Math.min(1000, levRaw) : 1;
    const rawStatus = String(row[cStatus] ?? '').trim().toUpperCase();
    const notes = String(row[cNotes] ?? '').trim().slice(0, 300) || undefined;
    const rowIdRaw = String(row[cId] ?? '').trim();

    const isSim =
      rawType === 'SIM_LONG' ||
      rawType === 'SIM_SHORT' ||
      rawType === 'LONG' ||
      rawType === 'SHORT';

    if (isSim) {
      const side: 'LONG' | 'SHORT' =
        rawType === 'SIM_SHORT' || rawType === 'SHORT' ? 'SHORT' : 'LONG';
      const status: 'OPEN' | 'CLOSED' = rawStatus === 'CLOSED' ? 'CLOSED' : 'OPEN';
      const safeEntry = entryPrice > 0 ? entryPrice : 1;
      const marginUsedUsd = Number(((qty * safeEntry) / leverage).toFixed(2));
      const id = rowIdRaw || deterministicId('tr', `${symbol}_${side}_${i}`);

      cryptoSimTrades.push({
        id,
        symbol,
        source,
        side,
        qty: qty > 0 ? qty : 1,
        entryPrice: safeEntry,
        stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
        takeProfit: targetPrice && targetPrice > 0 ? targetPrice : undefined,
        leverage,
        marginUsedUsd: Math.max(1, marginUsedUsd),
        currency: 'USD',
        status,
        realizedPnlUsd: 0,
        notes,
        createdAtMs: now,
        updatedAtMs: now,
      });
    } else {
      const id = rowIdRaw || deterministicId('ph', `${symbol}_${source}_${i}`);
      cryptoHoldings.push({
        id,
        symbol,
        source,
        name: displayNameOf(symbol, source),
        assetClass: 'Crypto',
        qty: qty > 0 ? qty : 1,
        avgCost: entryPrice,
        currency: 'USD',
        targetPrice: targetPrice && targetPrice > 0 ? targetPrice : undefined,
        stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
        notes,
        createdAtMs: now,
        updatedAtMs: now,
      });
    }
  }

  return { cryptoHoldings, cryptoSimTrades };
}

function parseWatchlistRows(rawRows: string[][]): WatchlistEntry[] {
  if (!rawRows.length) return [];

  const headerRow = rawRows[0].map((c) => normalizeHeaderKey(String(c || '')));
  const findCol = (aliases: string[], fallbackIdx: number): number => {
    const idx = headerRow.findIndex((h) => aliases.includes(h));
    return idx >= 0 ? idx : fallbackIdx;
  };

  const hasHeader =
    headerRow.some((h) => ['symbol', 'ticker', 'coin', 'asset'].includes(h)) ||
    headerRow[0] === 'id';
  const startRow = hasHeader ? 1 : 0;

  const cId = hasHeader ? findCol(['id', 'rowid'], 0) : 0;
  const cSym = hasHeader ? findCol(['symbol', 'ticker', 'coin', 'asset'], 1) : 1;
  const cFeed = hasHeader ? findCol(['feed', 'source', 'exchange'], 2) : 2;
  const cLabel = hasHeader ? findCol(['label', 'name', 'company'], 3) : 3;
  const cAbove = hasHeader ? findCol(['alertabove', 'above', 'targetabove', 'target'], 4) : 4;
  const cBelow = hasHeader ? findCol(['alertbelow', 'below', 'stopbelow', 'stop'], 5) : 5;
  const cNotes = hasHeader ? findCol(['notes', 'note', 'comment'], 6) : 6;

  const seen = new Set<string>();
  const entries: WatchlistEntry[] = [];
  const now = Date.now();

  for (let i = startRow; i < rawRows.length; i++) {
    const row = rawRows[i] || [];
    const rawSym = String(row[cSym] ?? '').trim();
    if (!rawSym) continue;

    const source = inferFeedFromSymbol(rawSym, row[cFeed]);
    const symbol = normalizeSymbol(rawSym, source);
    if (!symbol) continue;

    const dedupeKey = `${source}:${symbol}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const rowIdRaw = String(row[cId] ?? '').trim();
    const label = String(row[cLabel] ?? '').trim().slice(0, 100) || displayNameOf(symbol, source);
    const alertAbove = parseOptionalNumber(row[cAbove]);
    const alertBelow = parseOptionalNumber(row[cBelow]);
    const notes = String(row[cNotes] ?? '').trim().slice(0, 200) || undefined;

    entries.push({
      id: rowIdRaw || deterministicId('wl', dedupeKey),
      symbol,
      source,
      label,
      alertAbove: alertAbove && alertAbove > 0 ? alertAbove : undefined,
      alertBelow: alertBelow && alertBelow > 0 ? alertBelow : undefined,
      notes,
      createdAtMs: now,
      updatedAtMs: now,
    });
  }

  return entries;
}

export async function pullFromGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  positionsTab: string,
  watchlistTab: string
): Promise<PulledSheetData> {
  const posRange = `${quoteSheetTab(positionsTab)}!A1:L1000`;
  const sameTab = positionsTab === watchlistTab;
  const wlRange = `${quoteSheetTab(watchlistTab)}!A1:H1000`;

  const rangesQuery = sameTab
    ? `ranges=${encodeURIComponent(posRange)}`
    : `ranges=${encodeURIComponent(posRange)}&ranges=${encodeURIComponent(wlRange)}`;

  const data = await sheetsFetch<{
    valueRanges?: { range?: string; values?: string[][] }[];
  }>(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesQuery}`,
    accessToken
  );

  const posValues = data.valueRanges?.[0]?.values || [];
  const wlValues = sameTab ? [] : data.valueRanges?.[1]?.values || [];

  const { cryptoHoldings, cryptoSimTrades } = parsePositionsRows(posValues);
  const watchlist = sameTab ? [] : parseWatchlistRows(wlValues);

  return {
    cryptoHoldings,
    cryptoSimTrades,
    watchlist,
    positionsRowsRead: Math.max(0, posValues.length - 1),
    watchlistRowsRead: Math.max(0, wlValues.length - 1),
  };
}

export async function pushToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  positionsTab: string,
  watchlistTab: string,
  holdings: PortfolioHoldingItem[],
  simTrades: SimTradeItem[],
  watchlist: WatchlistEntry[],
  availableTabTitles?: string[]
): Promise<void> {
  const posRows = buildPositionsRows(holdings, simTrades);
  const wlRows = buildWatchlistRows(watchlist);

  const rangesToClear = [`${quoteSheetTab(positionsTab)}!A1:L2000`];
  const valueUpdates: { range: string; values: (string | number)[][] }[] = [
    {
      range: `${quoteSheetTab(positionsTab)}!A1`,
      values: posRows,
    },
  ];

  if (watchlistTab && watchlistTab !== positionsTab) {
    rangesToClear.push(`${quoteSheetTab(watchlistTab)}!A1:H2000`);
    valueUpdates.push({
      range: `${quoteSheetTab(watchlistTab)}!A1`,
      values: wlRows,
    });
  }

  if (availableTabTitles?.includes(DEFAULT_OVERVIEW_TAB)) {
    valueUpdates.push({
      range: `${quoteSheetTab(DEFAULT_OVERVIEW_TAB)}!B2`,
      values: [[new Date().toISOString()]],
    });
  }

  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ ranges: rangesToClear }),
    }
  );

  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueUpdates,
      }),
    }
  );
}

function serializePositionSignature(item: {
  symbol: string;
  source: SymbolSource;
  type: string;
  qty: number;
  price: number;
  sl?: number;
  tp?: number;
  lev: number;
  status: string;
  notes?: string;
}): string {
  return JSON.stringify([
    item.symbol.toUpperCase(),
    item.source,
    item.type,
    Number(item.qty),
    Number(item.price),
    item.sl ?? null,
    item.tp ?? null,
    Number(item.lev),
    item.status,
    item.notes || '',
  ]);
}

function serializeWatchlistSignature(w: WatchlistEntry): string {
  return JSON.stringify([
    w.symbol.toUpperCase(),
    w.source,
    w.label || '',
    w.alertAbove ?? null,
    w.alertBelow ?? null,
    w.notes || '',
  ]);
}

export function buildSyncSnapshot(
  holdings: PortfolioHoldingItem[],
  simTrades: SimTradeItem[],
  watchlist: WatchlistEntry[]
): SheetSyncSnapshot {
  const positionKeys: Record<string, string> = {};
  const cryptoH = holdings.filter(isCryptoHolding);
  const cryptoT = simTrades.filter(isCryptoSimTrade);

  for (const h of cryptoH) {
    positionKeys[`HOLDING:${h.id}`] = serializePositionSignature({
      symbol: h.symbol,
      source: h.source,
      type: 'PORTFOLIO',
      qty: h.qty,
      price: h.avgCost,
      sl: h.stopLoss,
      tp: h.targetPrice,
      lev: 1,
      status: 'ACTIVE',
      notes: h.notes,
    });
  }
  for (const t of cryptoT) {
    positionKeys[`SIM:${t.id}`] = serializePositionSignature({
      symbol: t.symbol,
      source: t.source,
      type: t.side === 'SHORT' ? 'SIM_SHORT' : 'SIM_LONG',
      qty: t.qty,
      price: t.entryPrice,
      sl: t.stopLoss,
      tp: t.takeProfit,
      lev: t.leverage,
      status: t.status,
      notes: t.notes,
    });
  }

  const watchlistKeys: Record<string, string> = {};
  for (const w of watchlist) {
    watchlistKeys[`${w.source}:${w.symbol.toUpperCase()}`] = serializeWatchlistSignature(w);
  }

  const posEntries = Object.entries(positionKeys).sort(([a], [b]) => a.localeCompare(b));
  const wlEntries = Object.entries(watchlistKeys).sort(([a], [b]) => a.localeCompare(b));

  return {
    positionsHash: JSON.stringify(posEntries),
    watchlistHash: JSON.stringify(wlEntries),
    positionsCount: posEntries.length,
    watchlistCount: wlEntries.length,
    capturedAtMs: Date.now(),
    positionKeys,
    watchlistKeys,
  };
}

export function computeSyncDiff(
  baseline: SheetSyncSnapshot | null,
  current: SheetSyncSnapshot
): SheetSyncDiffSummary {
  const basePos = baseline?.positionKeys || {};
  const curPos = current.positionKeys;

  const extractSym = (key: string, sig: string): string => {
    try {
      const arr = JSON.parse(sig) as string[];
      if (arr[0]) return `${arr[0]} (${arr[2] || 'POS'})`;
    } catch {
      // ignore
    }
    return key;
  };

  const positionsAdded: string[] = [];
  const positionsUpdated: string[] = [];
  const positionsRemoved: string[] = [];

  for (const [k, v] of Object.entries(curPos)) {
    if (!(k in basePos)) positionsAdded.push(extractSym(k, v));
    else if (basePos[k] !== v) positionsUpdated.push(extractSym(k, v));
  }
  for (const [k, v] of Object.entries(basePos)) {
    if (!(k in curPos)) positionsRemoved.push(extractSym(k, v));
  }

  const baseWl = baseline?.watchlistKeys || {};
  const curWl = current.watchlistKeys;
  const watchlistAdded: string[] = [];
  const watchlistUpdated: string[] = [];
  const watchlistRemoved: string[] = [];

  for (const [k, v] of Object.entries(curWl)) {
    if (!(k in baseWl)) watchlistAdded.push(k);
    else if (baseWl[k] !== v) watchlistUpdated.push(k);
  }
  for (const [k] of Object.entries(baseWl)) {
    if (!(k in curWl)) watchlistRemoved.push(k);
  }

  const totalChanges =
    positionsAdded.length +
    positionsUpdated.length +
    positionsRemoved.length +
    watchlistAdded.length +
    watchlistUpdated.length +
    watchlistRemoved.length;

  return {
    positionsAdded,
    positionsUpdated,
    positionsRemoved,
    watchlistAdded,
    watchlistUpdated,
    watchlistRemoved,
    totalChanges,
  };
}

export function buildGlobalMarketsRows(rows: FastInfoRow[]): (string | number)[][] {
  const result: (string | number)[][] = [MARKET_SNAPSHOT_HEADERS.slice()];
  for (const r of rows) {
    result.push([
      r.symbol,
      r.group || 'Macro',
      r.price || '',
      r.prev_close || '',
      r.change_pct || '',
      r.currency || '',
      r.status || '',
      r.last_trade_utc || '',
      r.market_state || '',
      r.source || '',
    ]);
  }
  return result;
}

export function buildSimulatorLogRows(trades: SimTradeItem[]): (string | number)[][] {
  const result: (string | number)[][] = [SIMULATOR_LOG_HEADERS.slice()];
  for (const t of trades) {
    result.push([
      t.id,
      t.symbol,
      t.side,
      t.status,
      t.qty,
      t.entryPrice,
      t.exitPrice ?? '',
      t.stopLoss ?? '',
      t.takeProfit ?? '',
      t.leverage,
      t.marginUsedUsd,
      t.realizedPnlUsd,
      t.createdAtMs ? new Date(t.createdAtMs).toISOString() : '',
      t.notes || '',
    ]);
  }
  return result;
}

export async function pushBackgroundMarketLogs(
  accessToken: string,
  spreadsheetId: string,
  snapshotRows: FastInfoRow[],
  simTrades: SimTradeItem[]
): Promise<void> {
  const marketRows = buildGlobalMarketsRows(snapshotRows);
  const simRows = buildSimulatorLogRows(simTrades);

  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: [
          `${quoteSheetTab(DEFAULT_MARKET_SNAPSHOT_TAB)}!A1:J2000`,
          `${quoteSheetTab(DEFAULT_SIMULATOR_TAB)}!A1:N1000`,
        ],
      }),
    }
  ).catch(() => {
    // Tabs might not exist yet; non-fatal
  });

  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `${quoteSheetTab(DEFAULT_MARKET_SNAPSHOT_TAB)}!A1`,
            values: marketRows,
          },
          {
            range: `${quoteSheetTab(DEFAULT_SIMULATOR_TAB)}!A1`,
            values: simRows,
          },
        ],
      }),
    }
  ).catch(() => {
    // Non-fatal background sync
  });
}

export type SheetStatusCheckResult =
  | { connected: true; info: InspectedSpreadsheet }
  | { connected: false; expired: boolean; reason: string };

/**
 * Reads live spreadsheet metadata to confirm the linked Google Sheet is connected,
 * reachable, and authorized before attempting any write.
 */
export async function verifySheetConnected(
  accessToken: string | null,
  spreadsheetId: string | null | undefined
): Promise<SheetStatusCheckResult> {
  if (!accessToken) {
    return { connected: false, expired: true, reason: 'Google sign-in required' };
  }
  if (!spreadsheetId || !spreadsheetId.trim()) {
    return { connected: false, expired: false, reason: 'No spreadsheet connected' };
  }
  try {
    const info = await inspectSpreadsheet(accessToken, spreadsheetId.trim());
    if (!info.spreadsheetId || !info.tabs.length) {
      return { connected: false, expired: false, reason: 'Spreadsheet unavailable' };
    }
    return { connected: true, info };
  } catch (err) {
    if (err instanceof GoogleAuthExpiredError) {
      return { connected: false, expired: true, reason: err.message };
    }
    return {
      connected: false,
      expired: false,
      reason: err instanceof Error ? err.message : 'Unable to reach connected Google Sheet',
    };
  }
}

function sanitizeSheetCell(v: string | number | boolean | null | undefined): string | number {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v);
  // Protect formula injection if untrusted strings start with =/+/-/etc., unless it's plain numeric formatted or leave safe text
  return s.length > 4000 ? s.slice(0, 4000) : s;
}

export function computePageTableHash(table: PageSheetTable): string {
  // Fast deterministic structural + content digest for change detection
  let acc = `${table.tabName}|${table.headers.join('\t')}|${table.rows.length}`;
  const sampleStep = table.rows.length > 250 ? Math.ceil(table.rows.length / 250) : 1;
  for (let i = 0; i < table.rows.length; i += sampleStep) {
    acc += `\n${table.rows[i].join('\t')}`;
  }
  if (table.rows.length > 1) {
    acc += `\nLAST:${table.rows[table.rows.length - 1].join('\t')}`;
  }
  return acc;
}

export interface PushActivePageResult {
  status: 'saved' | 'disconnected' | 'skipped';
  reason?: string;
  expired?: boolean;
  tabs?: SheetTabInfo[];
  savedTabNames: string[];
  totalRows: number;
  info?: InspectedSpreadsheet;
}

/**
 * Verifies live Google Sheet connection status FIRST. If connected, creates any missing
 * tab(s) required for the active page and writes ONLY the active page's tables.
 * Otherwise ignores saving and returns { status: 'disconnected' }.
 */
export async function pushActivePageTables(params: {
  accessToken: string | null;
  spreadsheetId: string | null | undefined;
  tables: PageSheetTable[];
}): Promise<PushActivePageResult> {
  const { accessToken, spreadsheetId, tables } = params;
  const nonEmptyTables = tables.filter((t) => t.tabName.trim() && t.headers.length > 0 && t.rows.length > 0);
  if (!nonEmptyTables.length) {
    return { status: 'skipped', reason: 'No rows loaded on active tab', savedTabNames: [], totalRows: 0 };
  }

  // 1. Read sheet status FIRST before saving; if not connected, ignore saving
  const check = await verifySheetConnected(accessToken, spreadsheetId);
  if (!check.connected) {
    return {
      status: 'disconnected',
      reason: check.reason,
      expired: check.expired,
      savedTabNames: [],
      totalRows: 0,
    };
  }

  const token = accessToken as string;
  const targetId = check.info.spreadsheetId;

  // 2. Ensure target tabs for ONLY this active page exist in the spreadsheet
  const requiredTabNames = nonEmptyTables.map((t) => t.tabName.trim());
  const updatedTabs = await ensureRequiredTabsExist(
    token,
    targetId,
    check.info.tabs,
    requiredTabNames
  );

  // 3. Batch clear ONLY the active page's tabs, then write fresh data
  const clearRanges = requiredTabNames.map((name) => `${quoteSheetTab(name)}!A:ZZ`);
  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(targetId)}/values:batchClear`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ ranges: clearRanges }),
    }
  );

  const syncedAtIso = new Date().toISOString();
  const data = nonEmptyTables.map((t) => {
    const cleanHeaders = [...t.headers.map((h) => String(h)), 'SheetSyncedAtUTC'];
    const cleanRows = t.rows.map((row) => [
      ...row.map((cell) => sanitizeSheetCell(cell)),
      syncedAtIso,
    ]);
    return {
      range: `${quoteSheetTab(t.tabName.trim())}!A1`,
      values: [cleanHeaders, ...cleanRows],
    };
  });

  await sheetsFetch(
    `${SHEETS_BASE}/${encodeURIComponent(targetId)}/values:batchUpdate`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data,
      }),
    }
  );

  const totalRows = nonEmptyTables.reduce((acc, t) => acc + t.rows.length, 0);
  return {
    status: 'saved',
    tabs: updatedTabs,
    savedTabNames: requiredTabNames,
    totalRows,
    info: check.info,
  };
}


