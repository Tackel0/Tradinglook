import {
  computeOptionsAnalytics,
  impliedVolatilityFromPrice,
  resolveOptionsTarget,
  yearsToExpiry,
  type OptionsAnalytics,
  type RawOptionContract,
} from "@/lib/market/optionsAnalytics";
import { coalesceInFlight, setBoundedCache } from "./cache";
import { HttpError } from "./security";

const CACHE_TTL_MS = 90_000;
const STALE_ON_ERROR_MS = 15 * 60_000;
const chainCache = new Map<string, { at: number; data: OptionsAnalytics }>();
const inflightChains = new Map<string, Promise<OptionsAnalytics>>();

export interface OptionsByokCredentials {
  alpacaKey?: string;
  alpacaSecret?: string;
}

export function clearOptionsChainCache(): void {
  chainCache.clear();
  inflightChains.clear();
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DERIBIT_MONTHS: Record<string, string> = {
  JAN: "01",
  FEB: "02",
  MAR: "03",
  APR: "04",
  MAY: "05",
  JUN: "06",
  JUL: "07",
  AUG: "08",
  SEP: "09",
  OCT: "10",
  NOV: "11",
  DEC: "12",
};

function num(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const clean = v.replace(/[$,%\s]/g, "").replace(/,/g, "");
    if (!clean || clean === "--" || clean === "N/A") return 0;
    const n = Number(clean);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** Parses Deribit instrument names like `BTC-26MAR27-40000-C` or `ETH-4DEC26-3200-P`. */
export function parseDeribitInstrument(name: string): {
  currency: string;
  expiration: string;
  strike: number;
  optionType: "call" | "put";
} | null {
  const m = /^([A-Z]+)-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/.exec(name);
  if (!m) return null;
  const month = DERIBIT_MONTHS[m[3]];
  if (!month) return null;
  const day = m[2].padStart(2, "0");
  const year = `20${m[4]}`;
  const strike = Number(m[5]);
  if (!(strike > 0)) return null;
  return {
    currency: m[1],
    expiration: `${year}-${month}-${day}`,
    strike,
    optionType: m[6] === "C" ? "call" : "put",
  };
}

/** Parses OCC option contract symbols like `NVDA260619C00150000` or `SPY260417P00550000`. */
export function parseOccOptionSymbol(symbol: string): {
  underlying: string;
  expiration: string;
  optionType: "call" | "put";
  strike: number;
} | null {
  const m = /^([A-Z]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(symbol.trim().toUpperCase());
  if (!m) return null;
  const strike = Number(m[6]) / 1000;
  if (!(strike > 0)) return null;
  return {
    underlying: m[1],
    expiration: `20${m[2]}-${m[3]}-${m[4]}`,
    optionType: m[5] === "C" ? "call" : "put",
    strike,
  };
}

interface DeribitBookRow {
  instrument_name?: string;
  open_interest?: number;
  volume?: number;
  mark_iv?: number;
  bid_price?: number | null;
  ask_price?: number | null;
  mark_price?: number | null;
  last?: number | null;
  underlying_price?: number | null;
}

async function fetchDeribitOptions(
  currency: string,
  display: string,
  expiryParam: string,
  signal: AbortSignal,
  fetcher: typeof fetch,
  now: number,
): Promise<OptionsAnalytics> {
  const url = `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${encodeURIComponent(currency)}&kind=option`;
  const res = await fetcher(url, {
    headers: { accept: "application/json", "user-agent": "AffenTerminal/1.0" },
    cache: "no-store",
    signal,
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new HttpError(502, `Deribit antwortete mit HTTP ${res.status}.`);
  }
  const json = (await res.json()) as { result?: DeribitBookRow[] };
  const rows = Array.isArray(json?.result) ? json.result : [];
  if (!rows.length) throw new HttpError(404, `Keine Optionskette für ${display} gefunden.`);

  const allContracts: RawOptionContract[] = [];
  const expirySet = new Set<string>();
  const spotSamples: number[] = [];

  for (const row of rows) {
    if (!row.instrument_name) continue;
    const parsed = parseDeribitInstrument(row.instrument_name);
    if (!parsed) continue;
    if (typeof row.underlying_price === "number" && row.underlying_price > 0) {
      spotSamples.push(row.underlying_price);
    }
    expirySet.add(parsed.expiration);
    const ivDec = num(row.mark_iv) / 100;
    allContracts.push({
      contractSymbol: row.instrument_name,
      optionType: parsed.optionType,
      strike: parsed.strike,
      expiration: parsed.expiration,
      openInterest: num(row.open_interest),
      volume: num(row.volume),
      impliedVolatility: ivDec,
      bid: num(row.bid_price),
      ask: num(row.ask_price),
      lastPrice: num(row.mark_price) || num(row.last),
    });
  }

  const availableExpirations = [...expirySet].sort();
  if (!availableExpirations.length) {
    throw new HttpError(404, `Keine aktiven Verfallstermine für ${display} gefunden.`);
  }

  const nearestExp = availableExpirations[0];
  const nearestSpotRows = rows
    .filter((r) => r.instrument_name && parseDeribitInstrument(r.instrument_name)?.expiration === nearestExp)
    .map((r) => r.underlying_price)
    .filter((p): p is number => typeof p === "number" && p > 0);
  const spotSource = nearestSpotRows.length ? nearestSpotRows : spotSamples;
  spotSource.sort((a, b) => a - b);
  const spot = spotSource[Math.floor(spotSource.length / 2)] ?? 0;
  if (!(spot > 0)) throw new HttpError(502, `Spot-Kurs für ${display} fehlt.`);

  let includedExpirations: string[];
  let selectedExpiration = expiryParam;
  if (ISO_DATE.test(expiryParam) && expirySet.has(expiryParam)) {
    includedExpirations = [expiryParam];
  } else if (expiryParam === "nearest") {
    includedExpirations = [availableExpirations[0]];
    selectedExpiration = availableExpirations[0];
  } else {
    includedExpirations = availableExpirations.slice(0, Math.min(3, availableExpirations.length));
    selectedExpiration = "near";
  }

  const includedSet = new Set(includedExpirations);
  const filtered = allContracts.filter((c) => includedSet.has(c.expiration));

  return computeOptionsAnalytics({
    ticker: currency,
    display,
    assetClass: "crypto",
    source: "Deribit Public (Kein API-Key)",
    spot,
    multiplier: 1,
    contracts: filtered,
    selectedExpiration,
    includedExpirations,
    availableExpirations: availableExpirations.slice(0, 14),
    asOf: now,
  });
}

interface AlpacaOptionSnapshot {
  latestQuote?: { bp?: number; ap?: number; bs?: number; as?: number };
  latestTrade?: { p?: number; s?: number };
  impliedVolatility?: number;
  greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number };
}

/**
 * Official Alpaca Markets Options Snapshots API (BYOK: user's own Alpaca API key & secret).
 */
async function fetchAlpacaEquityOptions(
  ticker: string,
  display: string,
  expiryParam: string,
  creds: { key: string; secret: string },
  signal: AbortSignal,
  fetcher: typeof fetch,
  now: number,
): Promise<OptionsAnalytics> {
  const cleanTicker = ticker.replace(/^\^/, "").toUpperCase();
  const headers = {
    "APCA-API-KEY-ID": creds.key,
    "APCA-API-SECRET-KEY": creds.secret,
    Accept: "application/json",
  };

  // Fetch underlying latest trade and options snapshots in parallel
  const minExpiryDate = new Date(now).toISOString().slice(0, 10);
  const maxExpiryDate = new Date(now + 60 * 86_400_000).toISOString().slice(0, 10);
  const snapQs = new URLSearchParams({
    feed: "indicative",
    limit: "500",
    expiration_date_gte: ISO_DATE.test(expiryParam) ? expiryParam : minExpiryDate,
    expiration_date_lte: ISO_DATE.test(expiryParam) ? expiryParam : maxExpiryDate,
  });

  const [tradeRes, snapRes] = await Promise.all([
    fetcher(`https://data.alpaca.markets/v2/stocks/${encodeURIComponent(cleanTicker)}/trades/latest?feed=iex`, {
      headers,
      cache: "no-store",
      signal,
    }),
    fetcher(`https://data.alpaca.markets/v1beta1/options/snapshots/${encodeURIComponent(cleanTicker)}?${snapQs}`, {
      headers,
      cache: "no-store",
      signal,
    }),
  ]);

  if (snapRes.status === 401 || snapRes.status === 403) {
    await snapRes.body?.cancel().catch(() => {});
    throw new HttpError(
      snapRes.status,
      "Alpaca API-Key abgelehnt oder fehlende Options-Daten-Berechtigung. Prüfe deinen Key unter Verbindungen → Alpaca US.",
    );
  }
  if (!snapRes.ok) {
    await snapRes.body?.cancel().catch(() => {});
    throw new HttpError(502, `Alpaca Options API antwortete mit HTTP ${snapRes.status}.`);
  }

  const snapJson = (await snapRes.json()) as { snapshots?: Record<string, AlpacaOptionSnapshot> };
  const snapshots = snapJson?.snapshots ?? {};
  const entries = Object.entries(snapshots);
  if (!entries.length) {
    throw new HttpError(404, `Keine Alpaca-Optionskette für ${display} gefunden.`);
  }

  let spot = 0;
  if (tradeRes.ok) {
    const tradeJson = (await tradeRes.json().catch(() => null)) as { trade?: { p?: number } } | null;
    spot = num(tradeJson?.trade?.p);
  }

  const allContracts: RawOptionContract[] = [];
  const expirySet = new Set<string>();
  const strikeSamples: number[] = [];

  for (const [contractSymbol, snap] of entries) {
    const parsed = parseOccOptionSymbol(contractSymbol);
    if (!parsed) continue;
    expirySet.add(parsed.expiration);
    strikeSamples.push(parsed.strike);

    const bid = num(snap.latestQuote?.bp);
    const ask = num(snap.latestQuote?.ap);
    const lastPrice = num(snap.latestTrade?.p) || (bid > 0 && ask >= bid ? (bid + ask) / 2 : ask || bid);
    const quoteSize = num(snap.latestQuote?.bs) + num(snap.latestQuote?.as);
    const tradeVol = num(snap.latestTrade?.s);
    const ivRaw = num(snap.impliedVolatility);
    const mid = bid > 0 && ask >= bid ? (bid + ask) / 2 : lastPrice;
    const iv =
      ivRaw > 0 && ivRaw < 5
        ? ivRaw
        : spot > 0 && mid > 0
          ? (impliedVolatilityFromPrice({
              marketPrice: mid,
              spot,
              strike: parsed.strike,
              timeYears: yearsToExpiry(parsed.expiration, now),
              type: parsed.optionType,
            }) ?? 0.3)
          : 0.3;

    allContracts.push({
      contractSymbol,
      optionType: parsed.optionType,
      strike: parsed.strike,
      expiration: parsed.expiration,
      // Alpaca indicative snapshots report quote depth & trade size; use quote depth proxy when OI is omitted
      openInterest: Math.max(quoteSize, tradeVol, 1),
      volume: tradeVol,
      impliedVolatility: iv,
      bid,
      ask,
      lastPrice,
    });
  }

  if (!(spot > 0) && strikeSamples.length) {
    strikeSamples.sort((a, b) => a - b);
    spot = strikeSamples[Math.floor(strikeSamples.length / 2)] ?? 0;
  }
  if (!(spot > 0)) {
    throw new HttpError(502, `Spot-Kurs für ${display} über Alpaca nicht verfügbar.`);
  }

  const availableExpirations = [...expirySet].sort();
  if (!availableExpirations.length) {
    throw new HttpError(404, `Keine Verfallstermine für ${display} gefunden.`);
  }

  let includedExpirations: string[];
  let selectedExpiration = expiryParam;
  if (ISO_DATE.test(expiryParam) && expirySet.has(expiryParam)) {
    includedExpirations = [expiryParam];
  } else if (expiryParam === "nearest") {
    includedExpirations = [availableExpirations[0]];
    selectedExpiration = availableExpirations[0];
  } else {
    includedExpirations = availableExpirations.slice(0, Math.min(3, availableExpirations.length));
    selectedExpiration = "near";
  }

  const includedSet = new Set(includedExpirations);
  return computeOptionsAnalytics({
    ticker: cleanTicker,
    display,
    assetClass: "equity",
    source: "Alpaca Options API (BYOK)",
    spot,
    multiplier: 100,
    contracts: allContracts.filter((c) => includedSet.has(c.expiration)),
    selectedExpiration,
    includedExpirations,
    availableExpirations: availableExpirations.slice(0, 14),
    asOf: now,
  });
}

export async function optionsChainRequest(
  symbol: string,
  expiry = "near",
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
  byok?: OptionsByokCredentials,
): Promise<OptionsAnalytics> {
  const target = resolveOptionsTarget(symbol);
  if (!target) {
    throw new HttpError(
      400,
      "Optionsketten werden für Krypto (BTC, ETH, SOL via Deribit Public — ohne API-Key) sowie für US-Aktien/ETFs (via Alpaca BYOK) unterstützt.",
    );
  }

  const normalizedExpiry =
    expiry === "nearest" || ISO_DATE.test(expiry) ? expiry : "near";

  if (target.assetClass !== "crypto") {
    const alpacaKey = byok?.alpacaKey?.trim() || "";
    const alpacaSecret = byok?.alpacaSecret?.trim() || "";
    if (!alpacaKey || !alpacaSecret) {
      throw new HttpError(
        401,
        "Für US-Aktien- & ETF-Optionsketten verbinde deinen kostenlosen Alpaca API-Key unter Verbindungen → Alpaca US. Krypto-Optionen (BTC, ETH, SOL) funktionieren sofort ohne API-Key über Deribit Public.",
      );
    }
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(14_000)])
      : AbortSignal.timeout(14_000);
    return fetchAlpacaEquityOptions(
      target.ticker,
      target.display,
      normalizedExpiry,
      { key: alpacaKey, secret: alpacaSecret },
      deadline,
      fetcher,
      now,
    );
  }

  const cacheKey = `${target.assetClass}:${target.ticker}:${normalizedExpiry}`;
  const cached = chainCache.get(cacheKey);
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return cached.data;
  }

  const loadUpstream = async (): Promise<OptionsAnalytics> => {
    const deadline = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(14_000)])
      : AbortSignal.timeout(14_000);

    const data = await fetchDeribitOptions(
      target.ticker,
      target.display,
      normalizedExpiry,
      deadline,
      fetcher,
      now,
    );
    setBoundedCache(chainCache, cacheKey, { at: now, data }, 120);
    return data;
  };

  try {
    return await coalesceInFlight(inflightChains, cacheKey, loadUpstream);
  } catch (error) {
    if (cached && now - cached.at < STALE_ON_ERROR_MS) {
      return cached.data;
    }
    throw error;
  }
}
