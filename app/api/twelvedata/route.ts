import { NextRequest, NextResponse } from "next/server";
import { logError } from "@/lib/server/logger";
import { isSameOriginRequest } from "@/lib/server/security";
import {
  TwelveDataError,
  twelveDataChart,
  twelveDataQuotes,
  twelveDataSearch,
  twelveDataValidateKey,
  validTwelveDataKey,
} from "@/lib/server/twelvedata";

export const dynamic = "force-dynamic";

function resolveApiKey(request: NextRequest): string {
  const fromHeader = request.headers.get("x-twelvedata-api-key")?.trim() ?? "";
  if (fromHeader) return fromHeader;
  return process.env.AFFENTRADER_TWELVEDATA_API_KEY?.trim() ?? "";
}

export async function GET(request: NextRequest) {
  if (!isSameOriginRequest(request, { allowMissingOrigin: true })) {
    return NextResponse.json({ error: "Same-origin requests only." }, { status: 403 });
  }
  const q = request.nextUrl.searchParams;
  const kind = q.get("kind");
  const apiKey = resolveApiKey(request);

  if (!validTwelveDataKey(apiKey)) {
    return NextResponse.json(
      {
        error: "Für weltweite & EU-Aktien bitte kostenlosen Twelve-Data-API-Key verbinden.",
        byokRequired: true,
        provider: "twelvedata",
      },
      { status: 401 },
    );
  }

  try {
    switch (kind) {
      case "validate": {
        const usage = await twelveDataValidateKey(apiKey);
        return NextResponse.json(usage);
      }
      case "chart": {
        const symbol = (q.get("symbol") ?? "").trim().toUpperCase();
        const interval = (q.get("interval") ?? "1d").trim();
        const period1 = Number(q.get("period1"));
        const period2 = Number(q.get("period2"));
        if (!symbol || !Number.isFinite(period1) || !Number.isFinite(period2) || period2 <= period1) {
          return NextResponse.json({ error: "Ungültige Chart-Parameter." }, { status: 400 });
        }
        const chart = await twelveDataChart({ ticker: symbol, interval, period1, period2 }, apiKey);
        return NextResponse.json({
          meta: chart.meta,
          rows: chart.bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]),
          adj: chart.adjClose,
          events: chart.events,
        });
      }
      case "quote": {
        const symbols = (q.get("symbols") ?? "").trim();
        if (!symbols || symbols.length > 512) {
          return NextResponse.json({ error: "Ungültige Symbolliste." }, { status: 400 });
        }
        const quotes = await twelveDataQuotes(symbols.split(","), apiKey);
        return NextResponse.json({ quotes });
      }
      case "search": {
        const query = (q.get("q") ?? "").trim();
        if (query.length > 128) {
          return NextResponse.json({ error: "Suchanfrage zu lang." }, { status: 400 });
        }
        const hits = await twelveDataSearch(query, apiKey);
        return NextResponse.json({ hits });
      }
      default:
        return NextResponse.json({ error: "Unbekannter Anfrage-Typ." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof TwelveDataError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logError("api.twelvedata.error", error, { kind });
    return NextResponse.json({ error: "Twelve Data ist aktuell nicht erreichbar." }, { status: 503 });
  }
}
