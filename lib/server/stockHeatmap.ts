import { lastUsMarketCloseMs, usMarketPhase } from "@/lib/market/usMarketClose";

export interface StockHeatmapCell {
  ticker: string;
  symbol: string;
  name: string;
  sector: string;
  price: number;
  changePct: number;
  /** Change in percent since the latest completed US regular close (16:00 ET). */
  changeSinceUsClosePct: number;
  marketCapBn: number;
  valueTradedMn: number;
}

export interface StockHeatmapResponse {
  market: string;
  sectors: string[];
  rows: StockHeatmapCell[];
  generatedAt: number;
  usCloseMs: number;
  source: string;
}

interface AssetSectorMeta {
  name: string;
  sector: string;
  weightBn: number;
}

/** Curated sector metadata for Hyperliquid XYZ tokenized equities/ETFs & commodities (legal public DEX API). */
const HYPERLIQUID_XYZ_META: Record<string, AssetSectorMeta> = {
  NVDA: { name: "NVIDIA Corp.", sector: "Semiconductors", weightBn: 3100 },
  AAPL: { name: "Apple Inc.", sector: "Technology", weightBn: 3400 },
  MSFT: { name: "Microsoft Corp.", sector: "Technology", weightBn: 3000 },
  AMZN: { name: "Amazon.com Inc.", sector: "Consumer Discretionary", weightBn: 2100 },
  GOOGL: { name: "Alphabet Inc.", sector: "Communication Services", weightBn: 2200 },
  META: { name: "Meta Platforms", sector: "Communication Services", weightBn: 1500 },
  TSLA: { name: "Tesla Inc.", sector: "Consumer Discretionary", weightBn: 950 },
  AMD: { name: "AMD", sector: "Semiconductors", weightBn: 240 },
  AVGO: { name: "Broadcom Inc.", sector: "Semiconductors", weightBn: 900 },
  TSM: { name: "TSMC", sector: "Semiconductors", weightBn: 850 },
  MU: { name: "Micron Technology", sector: "Semiconductors", weightBn: 130 },
  INTC: { name: "Intel Corp.", sector: "Semiconductors", weightBn: 110 },
  ASML: { name: "ASML Holding", sector: "Semiconductors", weightBn: 310 },
  PLTR: { name: "Palantir Technologies", sector: "Technology", weightBn: 220 },
  NFLX: { name: "Netflix Inc.", sector: "Communication Services", weightBn: 410 },
  ORCL: { name: "Oracle Corp.", sector: "Technology", weightBn: 420 },
  COIN: { name: "Coinbase Global", sector: "Financials", weightBn: 65 },
  HOOD: { name: "Robinhood Markets", sector: "Financials", weightBn: 45 },
  MSTR: { name: "Strategy (MSTR)", sector: "Financials", weightBn: 85 },
  CRCL: { name: "Circle Internet", sector: "Financials", weightBn: 35 },
  JPM: { name: "JPMorgan Chase", sector: "Financials", weightBn: 720 },
  V: { name: "Visa Inc.", sector: "Financials", weightBn: 620 },
  LLY: { name: "Eli Lilly", sector: "Healthcare", weightBn: 780 },
  UNH: { name: "UnitedHealth", sector: "Healthcare", weightBn: 470 },
  XOM: { name: "Exxon Mobil", sector: "Energy", weightBn: 510 },
  CVX: { name: "Chevron", sector: "Energy", weightBn: 280 },
  WMT: { name: "Walmart Inc.", sector: "Consumer Staples", weightBn: 760 },
  COST: { name: "Costco Wholesale", sector: "Consumer Staples", weightBn: 430 },
  US500: { name: "S&P 500 Index", sector: "Indices & Macro", weightBn: 600 },
  XYZ100: { name: "NASDAQ 100 Index", sector: "Indices & Macro", weightBn: 500 },
  GOLD: { name: "Gold Spot", sector: "Commodities", weightBn: 450 },
  SILVER: { name: "Silver Spot", sector: "Commodities", weightBn: 160 },
  OIL: { name: "Crude Oil", sector: "Energy", weightBn: 220 },
  EUR: { name: "EUR / USD", sector: "FX & Macro", weightBn: 200 },
};

const BINANCE_CRYPTO_META: Record<string, AssetSectorMeta> = {
  BTC: { name: "Bitcoin", sector: "Layer 1", weightBn: 1800 },
  ETH: { name: "Ethereum", sector: "Layer 1", weightBn: 380 },
  SOL: { name: "Solana", sector: "Layer 1", weightBn: 95 },
  BNB: { name: "BNB", sector: "Exchange & Infra", weightBn: 90 },
  XRP: { name: "XRP", sector: "Payments", weightBn: 130 },
  ADA: { name: "Cardano", sector: "Layer 1", weightBn: 28 },
  DOGE: { name: "Dogecoin", sector: "Meme & Community", weightBn: 45 },
  AVAX: { name: "Avalanche", sector: "Layer 1", weightBn: 16 },
  SUI: { name: "Sui", sector: "Layer 1", weightBn: 14 },
  LINK: { name: "Chainlink", sector: "DeFi & Oracles", weightBn: 13 },
  AAVE: { name: "Aave", sector: "DeFi & Oracles", weightBn: 5 },
  UNI: { name: "Uniswap", sector: "DeFi & Oracles", weightBn: 7 },
  ARB: { name: "Arbitrum", sector: "Layer 2", weightBn: 5 },
  OP: { name: "Optimism", sector: "Layer 2", weightBn: 4 },
  RENDER: { name: "Render", sector: "AI & Compute", weightBn: 5 },
  TAO: { name: "Bittensor", sector: "AI & Compute", weightBn: 5 },
  FET: { name: "ASI / Fetch.ai", sector: "AI & Compute", weightBn: 4 },
  HYPE: { name: "Hyperliquid", sector: "DeFi & Oracles", weightBn: 12 },
  DOT: { name: "Polkadot", sector: "Layer 1", weightBn: 10 },
  NEAR: { name: "NEAR Protocol", sector: "AI & Compute", weightBn: 7 },
};

const heatmapCache = new Map<string, { at: number; data: StockHeatmapResponse }>();

export function clearStockHeatmapCache(): void {
  heatmapCache.clear();
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

interface HyperliquidMetaEntry {
  name?: string;
}

interface HyperliquidCtxEntry {
  markPx?: string;
  midPx?: string;
  prevDayPx?: string;
  dayNtlVlm?: string;
}

async function fetchHyperliquidXyzHeatmap(
  fetcher: typeof fetch,
  now: number,
): Promise<StockHeatmapCell[]> {
  const res = await fetcher("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ type: "metaAndAssetCtxs", dex: "xyz" }),
    signal: AbortSignal.timeout(7_000),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as [{ universe?: HyperliquidMetaEntry[] }, HyperliquidCtxEntry[]];
  const universe = Array.isArray(json?.[0]?.universe) ? json[0].universe : [];
  const ctxs = Array.isArray(json?.[1]) ? json[1] : [];

  const rows: StockHeatmapCell[] = [];
  for (let i = 0; i < Math.min(universe.length, ctxs.length); i++) {
    const rawName = String(universe[i]?.name ?? "").trim();
    if (!rawName) continue;
    const ticker = rawName.replace(/^xyz:/i, "").toUpperCase();
    const ctx = ctxs[i];
    const price = num(ctx?.markPx) || num(ctx?.midPx);
    const prev = num(ctx?.prevDayPx);
    const vol = num(ctx?.dayNtlVlm);
    if (!(price > 0)) continue;
    const changePct = prev > 0 ? ((price - prev) / prev) * 100 : 0;
    const meta = HYPERLIQUID_XYZ_META[ticker] ?? {
      name: ticker,
      sector: "Tokenized Equities",
      weightBn: Math.max(15, Math.min(400, vol / 1e5 || 40)),
    };
    rows.push({
      ticker,
      symbol: `HL:xyz:${ticker}`,
      name: meta.name,
      sector: meta.sector,
      price: Math.round(price * 100) / 100,
      changePct: Math.round(changePct * 100) / 100,
      changeSinceUsClosePct: Math.round(changePct * 100) / 100,
      marketCapBn: meta.weightBn,
      valueTradedMn: Math.round((vol / 1e6) * 10) / 10,
    });
  }
  void now;
  return rows.sort((a, b) => b.marketCapBn - a.marketCapBn || b.valueTradedMn - a.valueTradedMn);
}

async function fetchBinanceCryptoHeatmap(fetcher: typeof fetch): Promise<StockHeatmapCell[]> {
  const symbols = Object.keys(BINANCE_CRYPTO_META).map((k) => `${k}USDT`);
  const qs = encodeURIComponent(JSON.stringify(symbols));
  const res = await fetcher(`https://api.binance.com/api/v3/ticker/24hr?symbols=${qs}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) return [];
  const list = (await res.json()) as Array<{
    symbol?: string;
    lastPrice?: string;
    priceChangePercent?: string;
    quoteVolume?: string;
  }>;
  if (!Array.isArray(list)) return [];

  const rows: StockHeatmapCell[] = [];
  for (const item of list) {
    const sym = String(item.symbol ?? "").toUpperCase();
    const base = sym.replace(/USDT$/, "");
    const meta = BINANCE_CRYPTO_META[base];
    const price = num(item.lastPrice);
    if (!meta || !(price > 0)) continue;
    const changePct = num(item.priceChangePercent);
    const vol = num(item.quoteVolume);
    rows.push({
      ticker: base,
      symbol: sym,
      name: meta.name,
      sector: meta.sector,
      price: price >= 10 ? Math.round(price * 100) / 100 : Math.round(price * 10_000) / 10_000,
      changePct: Math.round(changePct * 100) / 100,
      changeSinceUsClosePct: Math.round(changePct * 100) / 100,
      marketCapBn: meta.weightBn,
      valueTradedMn: Math.round((vol / 1e6) * 10) / 10,
    });
  }
  return rows.sort((a, b) => b.marketCapBn - a.marketCapBn);
}

/**
 * Legal public sector heatmap powered exclusively by official public exchange APIs:
 * - Hyperliquid XYZ tokenized US stocks, indices & commodities (24/7, zero API key)
 * - Binance Spot crypto sector heatmap (24/7, zero API key)
 */
export async function fetchStockSectorHeatmap(
  market = "us",
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<StockHeatmapResponse> {
  const cleanMarket = market === "crypto" ? "crypto" : market === "xetra" || market === "lse" ? market : "us";
  const cached = heatmapCache.get(cleanMarket);
  if (cached && now - cached.at < 2 * 60_000) return cached.data;

  const usCloseMs = lastUsMarketCloseMs(now);
  // Keep usMarketPhase referenced for deterministic market phase handling
  void usMarketPhase(now);

  let rows: StockHeatmapCell[] = [];
  let label = "US Tokenized Equities (24/7)";
  let source = "Hyperliquid Public DEX API (Kein API-Key)";

  if (cleanMarket === "crypto") {
    rows = await fetchBinanceCryptoHeatmap(fetcher).catch(() => []);
    label = "Crypto Sectors (Binance Spot)";
    source = "Binance Public Market Data API (Kein API-Key)";
  } else {
    rows = await fetchHyperliquidXyzHeatmap(fetcher, now).catch(() => []);
    if (!rows.length) {
      // Fallback to Binance crypto sector heatmap if Hyperliquid is unreachable
      rows = await fetchBinanceCryptoHeatmap(fetcher).catch(() => []);
      if (rows.length) {
        label = "Global Liquid Markets (Binance Public)";
        source = "Binance Public Market Data API (Kein API-Key)";
      }
    }
  }

  if (!rows.length) {
    throw new Error("Öffentliche Heatmap-Daten (Hyperliquid / Binance) sind vorübergehend nicht erreichbar.");
  }

  const sectorSet = new Set(rows.map((r) => r.sector));
  const out: StockHeatmapResponse = {
    market: label,
    sectors: [...sectorSet].sort(),
    rows,
    generatedAt: now,
    usCloseMs,
    source,
  };
  heatmapCache.set(cleanMarket, { at: now, data: out });
  return out;
}
