import { fetchEconomicCalendar, fetchYields, type EconomicEvent } from "./feeds";
import { parseFearGreedPayload, parseFredCsv, type FredMacroPoint } from "./macroAndSentimentSources";

export interface HomeQuoteItem {
  id: string;
  label: string;
  group: "indices" | "energy" | "metals" | "fx" | "rates";
  symbol: string;
  price: number;
  changePct: number | null;
  unit: string;
  decimals: number;
}

export interface SovereignBondRow {
  country: string;
  code: string;
  label: string;
  yield10y: number | null;
  prevYield10y: number | null;
  changeBps: number | null;
  spreadVsDeBps: number | null;
  spreadVsUsBps: number | null;
  date: string | null;
  source: string;
}

export interface KeySpreadCard {
  id: string;
  label: string;
  subtitle: string;
  valueBps: number | null;
  /** Optional raw value in $ (e.g. Brent-WTI oil spread) when unit is "$". */
  valueUsd?: number | null;
  changeBps: number | null;
  unit: "bps" | "$";
  status: "calm" | "elevated" | "stress" | "inverted" | "neutral";
  statusLabel: string;
  date: string | null;
}

export interface PolicyRateSummary {
  fed: { rate: number | null; date: string | null };
  ecb: { rate: number | null; date: string | null };
}

export interface RiskRegimeSummary {
  regime: "risk-on" | "neutral" | "risk-off";
  label: string;
  reason: string;
  fearGreedValue: number | null;
  fearGreedLabel: string | null;
}

export interface TerminalHomePayload {
  updatedAt: number;
  source: string;
  quotes: HomeQuoteItem[];
  spreads: KeySpreadCard[];
  bonds: SovereignBondRow[];
  policyRates: PolicyRateSummary;
  riskRegime: RiskRegimeSummary;
  upcomingEvents: EconomicEvent[];
}

const SOVEREIGN_SPECS: ReadonlyArray<{
  country: string;
  code: string;
  label: string;
  fredId: string;
}> = [
  { country: "USA", code: "US", label: "US 10Y Treasury", fredId: "DGS10" },
  { country: "Deutschland", code: "DE", label: "DE 10Y Bund", fredId: "IRLTLT01DEM156N" },
  { country: "Frankreich", code: "FR", label: "FR 10Y OAT", fredId: "IRLTLT01FRM156N" },
  { country: "Italien", code: "IT", label: "IT 10Y BTP", fredId: "IRLTLT01ITM156N" },
  { country: "Spanien", code: "ES", label: "ES 10Y Bono", fredId: "IRLTLT01ESM156N" },
  { country: "UK", code: "GB", label: "UK 10Y Gilt", fredId: "IRLTLT01GBM156N" },
  { country: "Japan", code: "JP", label: "JP 10Y JGB", fredId: "IRLTLT01JPM156N" },
  { country: "Schweiz", code: "CH", label: "CH 10Y Eidg.", fredId: "IRLTLT01CHM156N" },
];

const EXTRA_FRED_IDS = [
  "DGS2",
  "DGS30",
  "T10Y2Y",
  "BAMLH0A0HYM2",
  "DFEDTARU",
  "DFF",
  "ECBDFR",
  "SP500",
  "NASDAQCOM",
  "VIXCLS",
  "DCOILBRENTEU",
  "DCOILWTICO",
  "DHHNGSP",
  "DTWEXBGS",
] as const;

let homeCache: { expiresAt: number; payload: TerminalHomePayload } | null = null;

export function clearTerminalHomeCache(): void {
  homeCache = null;
}

async function fetchFred(id: string, fetcher: typeof fetch): Promise<FredMacroPoint | null> {
  try {
    const res = await fetcher(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}`, {
      headers: { "User-Agent": "AffenTerminal/1.0" },
      signal: AbortSignal.timeout(5_500),
    });
    if (!res.ok) return null;
    return parseFredCsv(await res.text(), id, id, "%");
  } catch {
    return null;
  }
}

async function fetchBinanceBtc(fetcher: typeof fetch): Promise<HomeQuoteItem | null> {
  try {
    const res = await fetcher("https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT", {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4_500),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { lastPrice?: string; priceChangePercent?: string };
    const price = Number(json.lastPrice);
    const chg = Number(json.priceChangePercent);
    if (!(price > 0)) return null;
    return {
      id: "btc",
      label: "Bitcoin",
      group: "fx",
      symbol: "BTCUSDT",
      price: Math.round(price),
      changePct: Number.isFinite(chg) ? Number(chg.toFixed(2)) : null,
      unit: "$",
      decimals: 0,
    };
  } catch {
    return null;
  }
}

async function fetchHyperliquidXyzQuotes(fetcher: typeof fetch): Promise<Map<string, { price: number; changePct: number | null }>> {
  const out = new Map<string, { price: number; changePct: number | null }>();
  try {
    const res = await fetcher("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ type: "metaAndAssetCtxs", dex: "xyz" }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return out;
    const json = (await res.json()) as [{ universe?: Array<{ name?: string }> }, Array<{ markPx?: string; prevDayPx?: string }>];
    const universe = json?.[0]?.universe ?? [];
    const ctxs = json?.[1] ?? [];
    for (let i = 0; i < Math.min(universe.length, ctxs.length); i++) {
      const code = String(universe[i]?.name ?? "").replace(/^xyz:/i, "").toUpperCase();
      const price = Number(ctxs[i]?.markPx);
      const prev = Number(ctxs[i]?.prevDayPx);
      if (!code || !(price > 0)) continue;
      const changePct = prev > 0 ? Number((((price - prev) / prev) * 100).toFixed(2)) : null;
      out.set(code, { price, changePct });
    }
  } catch {
    // Optional live tokenized feed
  }
  return out;
}

async function fetchEcbFxQuotes(fetcher: typeof fetch, now: number): Promise<HomeQuoteItem[]> {
  try {
    const end = new Date(now).toISOString().slice(0, 10);
    const start = new Date(now - 10 * 86_400_000).toISOString().slice(0, 10);
    const res = await fetcher(`https://api.frankfurter.dev/v1/${start}..${end}?base=USD&symbols=EUR,JPY`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4_500),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { rates?: Record<string, { EUR?: number; JPY?: number }> };
    const dates = Object.keys(json.rates ?? {}).sort();
    if (!dates.length) return [];
    const latest = json.rates?.[dates[dates.length - 1]];
    const prev = dates.length >= 2 ? json.rates?.[dates[dates.length - 2]] : undefined;
    const out: HomeQuoteItem[] = [];
    if (latest?.EUR && latest.EUR > 0) {
      const eurusd = 1 / latest.EUR;
      const prevEurusd = prev?.EUR && prev.EUR > 0 ? 1 / prev.EUR : null;
      out.push({
        id: "eurusd",
        label: "EUR / USD (EZB)",
        group: "fx",
        symbol: "YF:EURUSD=X",
        price: Number(eurusd.toFixed(4)),
        changePct: prevEurusd ? Number((((eurusd - prevEurusd) / prevEurusd) * 100).toFixed(2)) : null,
        unit: "",
        decimals: 4,
      });
    }
    if (latest?.JPY && latest.JPY > 0) {
      const usdjpy = latest.JPY;
      const prevUsdjpy = prev?.JPY && prev.JPY > 0 ? prev.JPY : null;
      out.push({
        id: "usdjpy",
        label: "USD / JPY (EZB)",
        group: "fx",
        symbol: "YF:USDJPY=X",
        price: Number(usdjpy.toFixed(2)),
        changePct: prevUsdjpy ? Number((((usdjpy - prevUsdjpy) / prevUsdjpy) * 100).toFixed(2)) : null,
        unit: "",
        decimals: 2,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function fredPctChange(pt: FredMacroPoint | undefined): number | null {
  if (!pt || pt.prevValue === null || !(pt.prevValue > 0)) return null;
  return Number((((pt.value - pt.prevValue) / pt.prevValue) * 100).toFixed(2));
}

export function classifyOatBundSpread(bps: number | null): { status: KeySpreadCard["status"]; label: string } {
  if (bps === null) return { status: "neutral", label: "Keine Daten" };
  if (bps >= 85) return { status: "stress", label: "Stress (> 85 bps)" };
  if (bps >= 60) return { status: "elevated", label: "Erhöht (60–85 bps)" };
  return { status: "calm", label: "Ruhig (< 60 bps)" };
}

export function classifyBtpBundSpread(bps: number | null): { status: KeySpreadCard["status"]; label: string } {
  if (bps === null) return { status: "neutral", label: "Keine Daten" };
  if (bps >= 170) return { status: "stress", label: "Stress (> 170 bps)" };
  if (bps >= 120) return { status: "elevated", label: "Erhöht (120–170 bps)" };
  return { status: "calm", label: "Ruhig (< 120 bps)" };
}

export function classifyYieldCurve(bps: number | null): { status: KeySpreadCard["status"]; label: string } {
  if (bps === null) return { status: "neutral", label: "Keine Daten" };
  if (bps < 0) return { status: "inverted", label: "Invertiert" };
  if (bps < 25) return { status: "elevated", label: "Flach" };
  return { status: "calm", label: "Normal (steil)" };
}

export function computeRiskRegime(params: {
  vix: number | null;
  hyOasBps: number | null;
  oatBundBps: number | null;
  fearGreedValue: number | null;
  fearGreedLabel: string | null;
}): RiskRegimeSummary {
  let stressPoints = 0;
  const notes: string[] = [];

  if (params.vix !== null) {
    if (params.vix >= 24) {
      stressPoints += 2;
      notes.push(`VIX erhöht (${params.vix.toFixed(1)})`);
    } else if (params.vix <= 15.5) {
      stressPoints -= 1;
      notes.push(`VIX niedrig (${params.vix.toFixed(1)})`);
    } else {
      notes.push(`VIX moderat (${params.vix.toFixed(1)})`);
    }
  }

  if (params.hyOasBps !== null) {
    if (params.hyOasBps >= 450) {
      stressPoints += 2;
      notes.push(`High-Yield OAS weit (${params.hyOasBps} bps)`);
    } else if (params.hyOasBps <= 340) {
      stressPoints -= 1;
      notes.push(`Kreditspreads eng (${params.hyOasBps} bps)`);
    }
  }

  if (params.oatBundBps !== null && params.oatBundBps >= 85) {
    stressPoints += 1;
    notes.push(`FR–DE Spread erhöht (${params.oatBundBps} bps)`);
  }

  if (params.fearGreedValue !== null) {
    if (params.fearGreedValue <= 28) stressPoints += 1;
    else if (params.fearGreedValue >= 65) stressPoints -= 1;
  }

  const regime: RiskRegimeSummary["regime"] =
    stressPoints >= 2 ? "risk-off" : stressPoints <= -1 ? "risk-on" : "neutral";
  const label =
    regime === "risk-off"
      ? "Risk-Off / Defensiv"
      : regime === "risk-on"
        ? "Risk-On / Konstruktiv"
        : "Ausgeglichen / Selektiv";

  return {
    regime,
    label,
    reason: notes.length ? notes.join(" · ") : "Aktuelle Markt- & Kreditindikatoren ausgewogen.",
    fearGreedValue: params.fearGreedValue,
    fearGreedLabel: params.fearGreedLabel,
  };
}

export async function fetchTerminalHomeData(
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<TerminalHomePayload> {
  if (homeCache && homeCache.expiresAt > now) {
    return homeCache.payload;
  }

  const allFredIds = [...new Set([...SOVEREIGN_SPECS.map((s) => s.fredId), ...EXTRA_FRED_IDS])];

  const [fredSettled, hlXyzMap, ecbFxQuotes, btcQuote, treasuryRes, calThisRes, calNextRes, fngRes] =
    await Promise.all([
      Promise.allSettled(allFredIds.map((id) => fetchFred(id, fetcher).then((pt) => [id, pt] as const))),
      fetchHyperliquidXyzQuotes(fetcher),
      fetchEcbFxQuotes(fetcher, now),
      fetchBinanceBtc(fetcher),
      fetchYields(fetcher, new Date(now)).catch(() => []),
      fetchEconomicCalendar("this", fetcher).catch(() => []),
      fetchEconomicCalendar("next", fetcher).catch(() => []),
      fetcher("https://api.alternative.me/fng/?limit=2", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4_000),
      }).catch(() => null),
    ]);

  const fredMap = new Map<string, FredMacroPoint>();
  for (const r of fredSettled) {
    if (r.status === "fulfilled" && r.value[1]) {
      fredMap.set(r.value[0], r.value[1]);
    }
  }

  const latestTreasury = treasuryRes.at(-1);
  const prevTreasury = treasuryRes.length >= 2 ? treasuryRes[treasuryRes.length - 2] : undefined;
  const liveUs10y = latestTreasury?.values["10Y"] ?? fredMap.get("DGS10")?.value ?? null;
  const prevUs10y = prevTreasury?.values["10Y"] ?? fredMap.get("DGS10")?.prevValue ?? null;
  const liveUs30y = latestTreasury?.values["30Y"] ?? fredMap.get("DGS30")?.value ?? null;
  const prevUs30y = prevTreasury?.values["30Y"] ?? fredMap.get("DGS30")?.prevValue ?? null;
  const liveUs2y = latestTreasury?.values["2Y"] ?? fredMap.get("DGS2")?.value ?? null;

  // Build 100% legal HomeQuoteItems from Hyperliquid XYZ, FRED, ECB/Frankfurter, US Treasury & Binance
  const quotes: HomeQuoteItem[] = [];
  const pushFredQuote = (
    id: string,
    label: string,
    group: HomeQuoteItem["group"],
    fredId: string,
    symbol: string,
    unit: string,
    decimals: number,
  ) => {
    const pt = fredMap.get(fredId);
    if (!pt || !(pt.value > 0)) return;
    quotes.push({
      id,
      label,
      group,
      symbol,
      price: Number(pt.value.toFixed(decimals)),
      changePct: fredPctChange(pt),
      unit,
      decimals,
    });
  };

  // Indices (Hyperliquid live 24/7 or FRED official daily close)
  const hlSp = hlXyzMap.get("US500");
  if (hlSp) {
    quotes.push({ id: "sp500", label: "S&P 500", group: "indices", symbol: "HL:xyz:US500", price: Math.round(hlSp.price), changePct: hlSp.changePct, unit: "pts", decimals: 0 });
  } else {
    pushFredQuote("sp500", "S&P 500 (FRED)", "indices", "SP500", "HL:xyz:US500", "pts", 0);
  }

  const hlNdx = hlXyzMap.get("XYZ100");
  if (hlNdx) {
    quotes.push({ id: "nasdaq", label: "NASDAQ 100", group: "indices", symbol: "HL:xyz:XYZ100", price: Math.round(hlNdx.price), changePct: hlNdx.changePct, unit: "pts", decimals: 0 });
  } else {
    pushFredQuote("nasdaq", "NASDAQ (FRED)", "indices", "NASDAQCOM", "HL:xyz:XYZ100", "pts", 0);
  }

  // Rates & Volatility
  if (liveUs10y !== null && liveUs10y > 0) {
    quotes.push({
      id: "us10y",
      label: "US 10Y Treasury",
      group: "rates",
      symbol: "YF:^TNX",
      price: Number(liveUs10y.toFixed(2)),
      changePct: prevUs10y && prevUs10y > 0 ? Number((((liveUs10y - prevUs10y) / prevUs10y) * 100).toFixed(2)) : null,
      unit: "%",
      decimals: 2,
    });
  }
  if (liveUs30y !== null && liveUs30y > 0) {
    quotes.push({
      id: "us30y",
      label: "US 30Y Treasury",
      group: "rates",
      symbol: "YF:^TYX",
      price: Number(liveUs30y.toFixed(2)),
      changePct: prevUs30y && prevUs30y > 0 ? Number((((liveUs30y - prevUs30y) / prevUs30y) * 100).toFixed(2)) : null,
      unit: "%",
      decimals: 2,
    });
  }
  pushFredQuote("vix", "CBOE VIX", "rates", "VIXCLS", "YF:^VIX", "pts", 2);

  // Energy (FRED official EIA/ICE Brent, WTI & Henry Hub NatGas)
  pushFredQuote("brent", "Brent Öl", "energy", "DCOILBRENTEU", "YF:BZ=F", "$", 2);
  pushFredQuote("wti", "WTI Öl", "energy", "DCOILWTICO", "HL:xyz:OIL", "$", 2);
  pushFredQuote("natgas", "Natural Gas", "energy", "DHHNGSP", "YF:NG=F", "$", 2);

  // Metals (Hyperliquid live 24/7 Gold & Silver)
  const hlGold = hlXyzMap.get("GOLD");
  if (hlGold) {
    quotes.push({ id: "gold", label: "Gold", group: "metals", symbol: "HL:xyz:GOLD", price: Number(hlGold.price.toFixed(1)), changePct: hlGold.changePct, unit: "$", decimals: 1 });
  }
  const hlSilver = hlXyzMap.get("SILVER");
  if (hlSilver) {
    quotes.push({ id: "silver", label: "Silber", group: "metals", symbol: "HL:xyz:SILVER", price: Number(hlSilver.price.toFixed(2)), changePct: hlSilver.changePct, unit: "$", decimals: 2 });
  }

  // FX & Crypto (FRED Broad USD Index, ECB/Frankfurter EUR/USD & USD/JPY, Binance BTC)
  pushFredQuote("dxy", "US-Dollar Broad (FRED)", "fx", "DTWEXBGS", "YF:DX-Y.NYB", "pts", 2);
  for (const fxItem of ecbFxQuotes) quotes.push(fxItem);
  if (btcQuote) quotes.push(btcQuote);

  const quoteById = new Map(quotes.map((q) => [q.id, q] as const));

  const rawBonds = SOVEREIGN_SPECS.map((spec) => {
    const pt = fredMap.get(spec.fredId) ?? null;
    if (spec.code === "US") {
      const y10 = liveUs10y !== null ? Number(liveUs10y.toFixed(2)) : null;
      const p10 = prevUs10y !== null ? Number(prevUs10y.toFixed(2)) : null;
      return {
        country: spec.country,
        code: spec.code,
        label: spec.label,
        yield10y: y10,
        prevYield10y: p10,
        changeBps: y10 !== null && p10 !== null ? Math.round((y10 - p10) * 100) : null,
        date: latestTreasury?.date ?? pt?.date ?? new Date(now).toISOString().slice(0, 10),
        source: latestTreasury ? "U.S. Treasury" : "FRED",
      };
    }
    const y10 = pt ? Number(pt.value.toFixed(2)) : null;
    const p10 = pt?.prevValue !== null && pt?.prevValue !== undefined ? Number(pt.prevValue.toFixed(2)) : null;
    return {
      country: spec.country,
      code: spec.code,
      label: spec.label,
      yield10y: y10,
      prevYield10y: p10,
      changeBps: pt?.change !== null && pt?.change !== undefined ? Math.round(pt.change * 100) : null,
      date: pt?.date ?? null,
      source: "FRED (OECD)",
    };
  });

  const deBond = rawBonds.find((b) => b.code === "DE");
  const usBond = rawBonds.find((b) => b.code === "US");
  const frBond = rawBonds.find((b) => b.code === "FR");
  const itBond = rawBonds.find((b) => b.code === "IT");

  const bonds: SovereignBondRow[] = rawBonds.map((b) => ({
    ...b,
    spreadVsDeBps:
      b.yield10y !== null && deBond?.yield10y !== null && deBond?.yield10y !== undefined
        ? Math.round((b.yield10y - deBond.yield10y) * 100)
        : null,
    spreadVsUsBps:
      b.yield10y !== null && usBond?.yield10y !== null && usBond?.yield10y !== undefined
        ? Math.round((b.yield10y - usBond.yield10y) * 100)
        : null,
  }));

  const oatBundBps =
    frBond?.yield10y !== null &&
    frBond?.yield10y !== undefined &&
    deBond?.yield10y !== null &&
    deBond?.yield10y !== undefined
      ? Math.round((frBond.yield10y - deBond.yield10y) * 100)
      : null;
  const oatBundPrevBps =
    frBond?.prevYield10y !== null &&
    frBond?.prevYield10y !== undefined &&
    deBond?.prevYield10y !== null &&
    deBond?.prevYield10y !== undefined
      ? Math.round((frBond.prevYield10y - deBond.prevYield10y) * 100)
      : null;

  const btpBundBps =
    itBond?.yield10y !== null &&
    itBond?.yield10y !== undefined &&
    deBond?.yield10y !== null &&
    deBond?.yield10y !== undefined
      ? Math.round((itBond.yield10y - deBond.yield10y) * 100)
      : null;
  const btpBundPrevBps =
    itBond?.prevYield10y !== null &&
    itBond?.prevYield10y !== undefined &&
    deBond?.prevYield10y !== null &&
    deBond?.prevYield10y !== undefined
      ? Math.round((itBond.prevYield10y - deBond.prevYield10y) * 100)
      : null;

  const t10y2yFred = fredMap.get("T10Y2Y");
  const us10y2yBps =
    liveUs10y !== null && liveUs2y !== null
      ? Math.round((liveUs10y - liveUs2y) * 100)
      : t10y2yFred
        ? Math.round(t10y2yFred.value * 100)
        : null;
  const us10y2yChangeBps =
    t10y2yFred?.change !== null && t10y2yFred?.change !== undefined ? Math.round(t10y2yFred.change * 100) : null;

  const usDeBps =
    usBond?.yield10y !== null &&
    usBond?.yield10y !== undefined &&
    deBond?.yield10y !== null &&
    deBond?.yield10y !== undefined
      ? Math.round((usBond.yield10y - deBond.yield10y) * 100)
      : null;

  const hyOasFred = fredMap.get("BAMLH0A0HYM2");
  const hyOasBps = hyOasFred ? Math.round(hyOasFred.value * 100) : null;
  const hyOasChangeBps =
    hyOasFred?.change !== null && hyOasFred?.change !== undefined ? Math.round(hyOasFred.change * 100) : null;

  const brent = quoteById.get("brent")?.price ?? null;
  const wti = quoteById.get("wti")?.price ?? null;
  const brentWtiUsd = brent !== null && wti !== null ? Number((brent - wti).toFixed(2)) : null;

  const oatClass = classifyOatBundSpread(oatBundBps);
  const btpClass = classifyBtpBundSpread(btpBundBps);
  const curveClass = classifyYieldCurve(us10y2yBps);

  const spreads: KeySpreadCard[] = [
    {
      id: "oat-bund",
      label: "Frankreich – Deutschland (10J)",
      subtitle: "OAT–Bund Spread · Euro-Stabilität",
      valueBps: oatBundBps,
      changeBps: oatBundBps !== null && oatBundPrevBps !== null ? oatBundBps - oatBundPrevBps : null,
      unit: "bps",
      status: oatClass.status,
      statusLabel: oatClass.label,
      date: frBond?.date ?? deBond?.date ?? null,
    },
    {
      id: "btp-bund",
      label: "Italien – Deutschland (10J)",
      subtitle: "BTP–Bund Spread · Peripherie-Risiko",
      valueBps: btpBundBps,
      changeBps: btpBundBps !== null && btpBundPrevBps !== null ? btpBundBps - btpBundPrevBps : null,
      unit: "bps",
      status: btpClass.status,
      statusLabel: btpClass.label,
      date: itBond?.date ?? deBond?.date ?? null,
    },
    {
      id: "us-10y-2y",
      label: "US 10Y – 2Y Zinskurve",
      subtitle: "Rezessions- & Fed-Zyklus-Indikator",
      valueBps: us10y2yBps,
      changeBps: us10y2yChangeBps,
      unit: "bps",
      status: curveClass.status,
      statusLabel: curveClass.label,
      date: latestTreasury?.date ?? t10y2yFred?.date ?? null,
    },
    {
      id: "us-de-10y",
      label: "US 10Y – DE 10Y",
      subtitle: "Transatlantik-Zinsdifferenz (EUR/USD)",
      valueBps: usDeBps,
      changeBps: null,
      unit: "bps",
      status: "neutral",
      statusLabel: usDeBps !== null && usDeBps > 180 ? "USD-Zinsvorteil hoch" : "Zinsdifferenz",
      date: usBond?.date ?? deBond?.date ?? null,
    },
    {
      id: "us-hy-oas",
      label: "US High-Yield Credit (OAS)",
      subtitle: "Kreditmarkt-Risikoprämie",
      valueBps: hyOasBps,
      changeBps: hyOasChangeBps,
      unit: "bps",
      status:
        hyOasBps === null ? "neutral" : hyOasBps >= 450 ? "stress" : hyOasBps >= 360 ? "elevated" : "calm",
      statusLabel:
        hyOasBps === null
          ? "Keine Daten"
          : hyOasBps >= 450
            ? "Kreditstress"
            : hyOasBps >= 360
              ? "Normal"
              : "Eng / Risk-On",
      date: hyOasFred?.date ?? null,
    },
    {
      id: "brent-wti",
      label: "Brent – WTI Öl-Spread",
      subtitle: "Energie- & Geopolitik-Prämie",
      valueBps: null,
      valueUsd: brentWtiUsd,
      changeBps: null,
      unit: "$",
      status: brentWtiUsd === null ? "neutral" : Math.abs(brentWtiUsd) >= 6 ? "elevated" : "calm",
      statusLabel: brentWtiUsd === null ? "Keine Daten" : brentWtiUsd >= 6 ? "Geopolitik-Aufschlag" : "Normal",
      date: new Date(now).toISOString().slice(0, 10),
    },
  ];

  const fedPt = fredMap.get("DFEDTARU") ?? fredMap.get("DFF") ?? null;
  const ecbPt = fredMap.get("ECBDFR") ?? null;
  const policyRates: PolicyRateSummary = {
    fed: { rate: fedPt ? Number(fedPt.value.toFixed(2)) : null, date: fedPt?.date ?? null },
    ecb: { rate: ecbPt ? Number(ecbPt.value.toFixed(2)) : null, date: ecbPt?.date ?? null },
  };

  const fngJson = fngRes && fngRes.ok ? await fngRes.json().catch(() => null) : null;
  const fngLatest = parseFearGreedPayload(fngJson)[0] ?? null;

  const riskRegime = computeRiskRegime({
    vix: quoteById.get("vix")?.price ?? null,
    hyOasBps,
    oatBundBps,
    fearGreedValue: fngLatest?.value ?? null,
    fearGreedLabel: fngLatest?.classification ?? null,
  });

  const seenEvents = new Set<string>();
  const horizonEnd = now + 10 * 86_400_000;
  const upcomingPool: EconomicEvent[] = [];
  for (const ev of [...calThisRes, ...calNextRes]) {
    if (!ev || seenEvents.has(ev.id)) continue;
    seenEvents.add(ev.id);
    if (ev.time < now - 30 * 60_000 || ev.time > horizonEnd) continue;
    if (ev.impact === "high" || ev.impact === "medium") {
      upcomingPool.push(ev);
    }
  }
  upcomingPool.sort((a, b) => a.time - b.time);
  const highOnly = upcomingPool.filter((e) => e.impact === "high");
  const upcomingEvents = highOnly.length >= 6 ? highOnly.slice(0, 12) : upcomingPool.slice(0, 12);

  const payload: TerminalHomePayload = {
    updatedAt: now,
    source: "FRED · EZB / Frankfurter · U.S. Treasury · Hyperliquid · Binance · Offizielle öffentliche Daten",
    quotes,
    spreads,
    bonds,
    policyRates,
    riskRegime,
    upcomingEvents,
  };

  if (quotes.length > 0 || bonds.some((b) => b.yield10y !== null) || upcomingEvents.length > 0) {
    homeCache = { expiresAt: now + 60_000, payload };
  }

  return payload;
}
