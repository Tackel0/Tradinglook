import type {
  AnalystConsensus,
  AnalystRatingAction,
  FundamentalSnapshot,
  InsiderFilingSummary,
} from "@/lib/screener/opportunities";

export interface FinvizParsedSnapshot {
  forwardPe: number | null;
  pegRatio: number | null;
  evToEbitda: number | null;
  priceToFcf: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  roePct: number | null;
  revenueGrowthPct: number | null;
  analystTarget: number | null;
  shortFloatPct: number | null;
  marketCapBn: number | null;
  sector: string | null;
  recomScore: number | null;
  recentActions: AnalystRatingAction[];
}

export interface YahooEquityInsights {
  partial: Partial<FundamentalSnapshot>;
  trailingPe: number | null;
  analystConsensus: AnalystConsensus | null;
  earningsSurprisePct?: number | null;
  earningsBeatStreak?: number;
}

export function clearPublicEquityCaches(): void {
  // No scraper caches retained — OpenInsider, Finviz and Yahoo Finance scraping were removed.
}

/**
 * Pure parser stub retained for type compatibility.
 * OpenInsider HTML scraping has been removed in favor of official SEC EDGAR Form 4 XML filings.
 */
export function parseOpenInsiderHtml(_html: string, _ticker: string): InsiderFilingSummary[] {
  return [];
}

/**
 * Pure parser stub retained for type compatibility.
 * Finviz HTML scraping has been removed in favor of official SEC EDGAR XBRL companyfacts.
 */
export function parseFinvizHtml(_html: string): FinvizParsedSnapshot | null {
  return null;
}

/**
 * Pure parser stub retained for type compatibility.
 * Unlicensed `yahoo-finance2` quoteSummary scraping has been removed.
 */
export function parseYahooQuoteSummary(_raw: unknown): YahooEquityInsights | null {
  return null;
}

/**
 * OpenInsider scraping removed — US insider filings are served exclusively via official
 * SEC EDGAR Form 4 XML (`lib/server/secForm4.ts`).
 */
export async function fetchOpenInsiderBuys(
  _ticker: string,
  _fetcher: typeof fetch = fetch,
  _now = Date.now(),
): Promise<InsiderFilingSummary[]> {
  return [];
}

/**
 * Finviz HTML scraping removed — US fundamentals are served exclusively via official
 * SEC EDGAR XBRL (`lib/server/fundamentals.ts`).
 */
export async function fetchFinvizSnapshot(
  _ticker: string,
  _fetcher: typeof fetch = fetch,
  _now = Date.now(),
): Promise<FinvizParsedSnapshot | null> {
  return null;
}

/**
 * Unlicensed `yahoo-finance2` quoteSummary scraping removed.
 */
export async function fetchYahooFinanceInsights(
  _ticker: string,
  _now = Date.now(),
): Promise<YahooEquityInsights | null> {
  return null;
}
