import {
  FX_CURRENCIES,
  FX_CURRENCY_META,
  FX_TIMEFRAMES,
  alignFxUsdSeries,
  computeCurrencyStrengthSnapshots,
  computeFxCrossMatrix,
  type FxBarPoint,
  type FxCentralBankRow,
  type FxCurrency,
  type FxMacroDriver,
  type FxTerminalPayload,
  type FxTimeframe,
} from "@/lib/market/fxStrength";
import { parseFredCsv, type FredMacroPoint } from "./macroAndSentimentSources";
import { setBoundedCache } from "./cache";

interface TimeframeSpec {
  lookbackDays: number;
  cacheTtlMs: number;
}

const TIMEFRAME_SPECS: Record<FxTimeframe, TimeframeSpec> = {
  "5m": { lookbackDays: 60, cacheTtlMs: 300_000 },
  "15m": { lookbackDays: 60, cacheTtlMs: 300_000 },
  "30m": { lookbackDays: 90, cacheTtlMs: 300_000 },
  "1h": { lookbackDays: 120, cacheTtlMs: 300_000 },
  "4h": { lookbackDays: 180, cacheTtlMs: 300_000 },
  "1d": { lookbackDays: 280, cacheTtlMs: 600_000 },
  "1w": { lookbackDays: 730, cacheTtlMs: 900_000 },
  "1M": { lookbackDays: 1_800, cacheTtlMs: 1_200_000 },
};

interface CentralBankFredSpec {
  currency: FxCurrency;
  policyIds: readonly string[];
  bond10yId: string;
}

const CENTRAL_BANK_FRED_SPECS: readonly CentralBankFredSpec[] = [
  { currency: "USD", policyIds: ["DFEDTARU", "DFF"], bond10yId: "DGS10" },
  { currency: "EUR", policyIds: ["ECBDFR", "IRSTCI01EZM156N"], bond10yId: "IRLTLT01DEM156N" },
  { currency: "GBP", policyIds: ["IUDSOIA", "IRSTCI01GBM156N"], bond10yId: "IRLTLT01GBM156N" },
  { currency: "JPY", policyIds: ["IRSTCI01JPM156N"], bond10yId: "IRLTLT01JPM156N" },
  { currency: "CHF", policyIds: ["IRSTCI01CHM156N"], bond10yId: "IRLTLT01CHM156N" },
  { currency: "AUD", policyIds: ["IRSTCI01AUM156N"], bond10yId: "IRLTLT01AUM156N" },
  { currency: "NZD", policyIds: ["IRSTCI01NZM156N"], bond10yId: "IRLTLT01NZM156N" },
  { currency: "CAD", policyIds: ["IRSTCI01CAM156N"], bond10yId: "IRLTLT01CAM156N" },
];

const FRED_FX_DRIVERS: ReadonlyArray<{ id: string; fredId: string; symbol: string; label: string; unit: string }> = [
  { id: "dxy", fredId: "DTWEXBGS", symbol: "YF:DX-Y.NYB", label: "US-Dollar Broad Index", unit: "pts" },
  { id: "us10y", fredId: "DGS10", symbol: "YF:^TNX", label: "US 10Y Yield", unit: "%" },
  { id: "us5y", fredId: "DGS5", symbol: "YF:^FVX", label: "US 5Y Yield", unit: "%" },
  { id: "vix", fredId: "VIXCLS", symbol: "YF:^VIX", label: "VIX Volatilität", unit: "pts" },
];

interface CachedFundamentals {
  expiresAt: number;
  centralBanks: FxCentralBankRow[];
  macroDrivers: FxMacroDriver[];
  us10y2ySpread: number | null;
}

const fxPayloadCache = new Map<FxTimeframe, { expiresAt: number; payload: FxTerminalPayload }>();
let fundamentalsCache: CachedFundamentals | null = null;

export function clearFxDataCache(): void {
  fxPayloadCache.clear();
  fundamentalsCache = null;
}

export function isFxTimeframe(value: string): value is FxTimeframe {
  return (FX_TIMEFRAMES as readonly string[]).includes(value);
}

async function fetchFredSeries(
  id: string,
  fetcher: typeof fetch,
): Promise<FredMacroPoint | null> {
  try {
    const res = await fetcher(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}`, {
      headers: { "User-Agent": "AffenTerminal/1.0" },
      signal: AbortSignal.timeout(5_500),
    });
    if (!res.ok) return null;
    const text = await res.text();
    return parseFredCsv(text, id, id, "%");
  } catch {
    return null;
  }
}

async function fetchHyperliquidGoldDriver(fetcher: typeof fetch): Promise<FxMacroDriver | null> {
  try {
    const res = await fetcher("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ type: "metaAndAssetCtxs", dex: "xyz" }),
      signal: AbortSignal.timeout(4_500),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as [{ universe?: Array<{ name?: string }> }, Array<{ markPx?: string; prevDayPx?: string }>];
    const universe = json?.[0]?.universe ?? [];
    const ctxs = json?.[1] ?? [];
    const idx = universe.findIndex((u) => String(u.name ?? "").replace(/^xyz:/i, "").toUpperCase() === "GOLD");
    if (idx < 0 || !ctxs[idx]) return null;
    const price = Number(ctxs[idx].markPx);
    const prev = Number(ctxs[idx].prevDayPx);
    if (!(price > 0)) return null;
    const changePct = prev > 0 ? Number((((price - prev) / prev) * 100).toFixed(2)) : null;
    return {
      id: "gold",
      label: "Gold Spot (24/7)",
      symbol: "HL:xyz:GOLD",
      price: Number(price.toFixed(2)),
      changePct,
      unit: "$",
    };
  } catch {
    return null;
  }
}

async function fetchFxFundamentals(
  fetcher: typeof fetch,
  now: number,
): Promise<{
  centralBanks: FxCentralBankRow[];
  macroDrivers: FxMacroDriver[];
  us10y2ySpread: number | null;
}> {
  if (fundamentalsCache && fundamentalsCache.expiresAt > now) {
    return {
      centralBanks: fundamentalsCache.centralBanks,
      macroDrivers: fundamentalsCache.macroDrivers,
      us10y2ySpread: fundamentalsCache.us10y2ySpread,
    };
  }

  const uniqueFredIds = new Set<string>(["T10Y2Y", "DGS2"]);
  for (const spec of CENTRAL_BANK_FRED_SPECS) {
    for (const id of spec.policyIds) uniqueFredIds.add(id);
    uniqueFredIds.add(spec.bond10yId);
  }
  for (const drv of FRED_FX_DRIVERS) uniqueFredIds.add(drv.fredId);

  const fredIds = [...uniqueFredIds];

  const [fredSettled, goldDriver] = await Promise.all([
    Promise.allSettled(fredIds.map((id) => fetchFredSeries(id, fetcher).then((pt) => [id, pt] as const))),
    fetchHyperliquidGoldDriver(fetcher),
  ]);

  const fredMap = new Map<string, FredMacroPoint>();
  for (const item of fredSettled) {
    if (item.status === "fulfilled" && item.value[1]) {
      fredMap.set(item.value[0], item.value[1]);
    }
  }

  const macroDrivers: FxMacroDriver[] = [];
  for (const drv of FRED_FX_DRIVERS) {
    const pt = fredMap.get(drv.fredId);
    if (!pt || !(pt.value > 0)) continue;
    const changePct =
      pt.prevValue !== null && pt.prevValue > 0
        ? Number((((pt.value - pt.prevValue) / pt.prevValue) * 100).toFixed(2))
        : null;
    macroDrivers.push({
      id: drv.id,
      label: drv.label,
      symbol: drv.symbol,
      price: Number(pt.value.toFixed(2)),
      changePct,
      unit: drv.unit,
    });
  }
  if (goldDriver) macroDrivers.push(goldDriver);

  const liveUs10y = fredMap.get("DGS10")?.value ?? null;
  const us10y2yPoint = fredMap.get("T10Y2Y");
  const us2yPoint = fredMap.get("DGS2");
  const us10y2ySpread =
    us10y2yPoint?.value ??
    (liveUs10y !== null && us2yPoint ? Number((liveUs10y - us2yPoint.value).toFixed(2)) : null);

  const rawRows = CENTRAL_BANK_FRED_SPECS.map((spec) => {
    const meta = FX_CURRENCY_META[spec.currency];
    let policyPt: FredMacroPoint | null = null;
    for (const id of spec.policyIds) {
      const candidate = fredMap.get(id);
      if (candidate) {
        policyPt = candidate;
        break;
      }
    }
    const bondPt = fredMap.get(spec.bond10yId) ?? null;

    const policyRate = policyPt ? Number(policyPt.value.toFixed(2)) : null;
    const policyRatePrev =
      policyPt?.prevValue !== null && policyPt?.prevValue !== undefined ? Number(policyPt.prevValue.toFixed(2)) : null;
    const policyRateChangeBps =
      policyPt?.change !== null && policyPt?.change !== undefined ? Math.round(policyPt.change * 100) : null;

    const bond10y = bondPt ? Number(bondPt.value.toFixed(2)) : null;
    const bond10yPrev =
      bondPt?.prevValue !== null && bondPt?.prevValue !== undefined ? Number(bondPt.prevValue.toFixed(2)) : null;
    const bond10yChangeBps =
      bondPt?.change !== null && bondPt?.change !== undefined ? Math.round(bondPt.change * 100) : null;

    const stance: "hawkish" | "neutral" | "dovish" =
      policyRateChangeBps !== null && policyRateChangeBps >= 5
        ? "hawkish"
        : policyRateChangeBps !== null && policyRateChangeBps <= -5
          ? "dovish"
          : "neutral";

    return {
      currency: spec.currency,
      centralBank: meta.centralBank,
      centralBankFull: meta.centralBankFull,
      policyRate,
      policyRatePrev,
      policyRateChangeBps,
      policyRateDate: policyPt?.date ?? null,
      policyRateSource: policyPt ? `FRED (${policyPt.id})` : "FRED",
      bond10y,
      bond10yPrev,
      bond10yChangeBps,
      bond10yDate: bondPt?.date ?? null,
      stance,
      carryVsUsdBps: null as number | null,
      bondSpreadVsUsBps: null as number | null,
    };
  });

  const usdRow = rawRows.find((r) => r.currency === "USD");
  const usdRate = usdRow?.policyRate ?? null;
  const usdBond = usdRow?.bond10y ?? null;

  const centralBanks: FxCentralBankRow[] = rawRows.map((row) => ({
    ...row,
    carryVsUsdBps:
      row.policyRate !== null && usdRate !== null ? Math.round((row.policyRate - usdRate) * 100) : null,
    bondSpreadVsUsBps:
      row.bond10y !== null && usdBond !== null ? Math.round((row.bond10y - usdBond) * 100) : null,
  }));

  if (centralBanks.some((c) => c.policyRate !== null || c.bond10y !== null) || macroDrivers.length > 0) {
    fundamentalsCache = {
      expiresAt: now + 1_800_000,
      centralBanks,
      macroDrivers,
      us10y2ySpread,
    };
  }

  return { centralBanks, macroDrivers, us10y2ySpread };
}

/**
 * Fetches official ECB daily G8 FX reference series via Frankfurter (`api.frankfurter.dev`,
 * open-source MIT wrapper around official European Central Bank reference rates — zero API key).
 */
async function fetchFrankfurterG8Series(
  lookbackDays: number,
  fetcher: typeof fetch,
  now: number,
): Promise<Partial<Record<Exclude<FxCurrency, "USD">, FxBarPoint[]>>> {
  const nonUsd = FX_CURRENCIES.filter((c): c is Exclude<FxCurrency, "USD"> => c !== "USD");
  const endDate = new Date(now).toISOString().slice(0, 10);
  const startDate = new Date(now - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const url = `https://api.frankfurter.dev/v1/${startDate}..${endDate}?base=USD&symbols=${nonUsd.join(",")}`;
  const res = await fetcher(url, {
    headers: { Accept: "application/json", "User-Agent": "AffenTerminal/1.0" },
    signal: AbortSignal.timeout(7_500),
  });
  if (!res.ok) {
    throw new Error(`EZB / Frankfurter FX API antwortete mit HTTP ${res.status}.`);
  }
  const json = (await res.json()) as { rates?: Record<string, Record<string, number>> };
  const ratesByDate = json?.rates ?? {};
  const sortedDates = Object.keys(ratesByDate).sort();

  const seriesByCurrency: Partial<Record<Exclude<FxCurrency, "USD">, FxBarPoint[]>> = {};
  for (const cur of nonUsd) seriesByCurrency[cur] = [];

  for (const dateStr of sortedDates) {
    const time = Date.parse(`${dateStr}T16:00:00Z`);
    if (!Number.isFinite(time)) continue;
    const dayRates = ratesByDate[dateStr];
    if (!dayRates) continue;
    for (const cur of nonUsd) {
      const unitsPerUsd = dayRates[cur];
      if (typeof unitsPerUsd === "number" && Number.isFinite(unitsPerUsd) && unitsPerUsd > 0) {
        // Frankfurter with base=USD returns units of `cur` per 1 USD (e.g., JPY=152, EUR=0.92).
        // `alignFxUsdSeries` expects units of `cur` per 1 USD (matching USDXXX=X convention).
        seriesByCurrency[cur]!.push({ time, close: unitsPerUsd });
      }
    }
  }
  return seriesByCurrency;
}

export async function fetchFxTerminalData(
  timeframe: FxTimeframe = "1d",
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<FxTerminalPayload> {
  const cached = fxPayloadCache.get(timeframe);
  if (cached && cached.expiresAt > now) {
    return cached.payload;
  }

  const spec = TIMEFRAME_SPECS[timeframe];
  const [seriesByCurrency, fundamentals] = await Promise.all([
    fetchFrankfurterG8Series(spec.lookbackDays, fetcher, now),
    fetchFxFundamentals(fetcher, now),
  ]);

  const loadedCount = Object.values(seriesByCurrency).filter((bars) => (bars?.length ?? 0) >= 2).length;
  if (loadedCount < 3) {
    throw new Error("FX-Referenzdaten (EZB / Frankfurter) sind aktuell nicht erreichbar.");
  }

  const { times, usdRates } = alignFxUsdSeries(seriesByCurrency, 180);
  if (times.length < 2) {
    throw new Error("Zu wenige synchronisierte FX-Datenpunkte für die Währungsstärke.");
  }

  const impulseSnapshots = computeCurrencyStrengthSnapshots(times, usdRates, "impulse", 120);
  const trendSnapshots = computeCurrencyStrengthSnapshots(times, usdRates, "trend", 120);
  const latestStrength = impulseSnapshots[0]?.entries ?? [];
  const crosses = computeFxCrossMatrix({
    usdRates,
    latestStrength,
    centralBanks: fundamentals.centralBanks,
  });

  const payload: FxTerminalPayload = {
    timeframe,
    updatedAt: now,
    source: "EZB / Frankfurter FX-Referenzkurse (28 G8-Crosses) · FRED Zentralbanken & Bonds · Offiziell ohne API-Key",
    impulseSnapshots,
    trendSnapshots,
    crosses,
    centralBanks: fundamentals.centralBanks,
    macroDrivers: fundamentals.macroDrivers,
    us10y2ySpread: fundamentals.us10y2ySpread,
  };

  setBoundedCache(fxPayloadCache, timeframe, { expiresAt: now + spec.cacheTtlMs, payload }, 12);
  return payload;
}
