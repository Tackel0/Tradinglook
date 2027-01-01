import { afterEach, describe, expect, it, vi } from "vitest";
import { STOCK_UNIVERSE_IDS, universeFor } from "@/lib/stockUniverse";
import { isYahooTicker } from "@/lib/symbolId";
import { exchangeOfTicker, STOCK_EXCHANGES } from "@/lib/markets";
import { clearScreenerCache, runScreener } from "@/lib/server/screener";
import { clearYahooCache } from "@/lib/server/yahoo";

describe("stock universes", () => {
  it("only lists valid, unique Yahoo tickers", () => {
    for (const id of STOCK_UNIVERSE_IDS) {
      const universe = universeFor(id)!;
      expect(universe.tickers.length, id).toBeGreaterThan(1);
      expect(new Set(universe.tickers).size, id).toBe(universe.tickers.length);
      for (const ticker of universe.tickers) expect(isYahooTicker(ticker), `${id}:${ticker}`).toBe(true);
    }
  });
  it("keeps every ticker on its own exchange", () => {
    for (const id of STOCK_UNIVERSE_IDS.filter((x) => x !== "us"))
      for (const ticker of universeFor(id)!.tickers) expect(exchangeOfTicker(ticker).id, ticker).toBe(id);
  });
  it("offers a broad US list and rejects unknown exchanges", () => {
    expect(universeFor("us")!.tickers.length).toBeGreaterThan(90);
    expect(universeFor("us")!.tickers).toContain("AAPL");
    expect(universeFor("atlantis")).toBeNull();
    expect(STOCK_UNIVERSE_IDS.length).toBeGreaterThanOrEqual(15);
    expect(STOCK_UNIVERSE_IDS.every((id) => STOCK_EXCHANGES.some((e) => e.id === id))).toBe(true);
  });
});

describe("stock screener", () => {
  afterEach(() => {
    clearScreenerCache();
    clearYahooCache();
  });
  const day = 86_400_000;
  const byok = { twelveDataKey: "td_test_key_12345678" };
  const fetcher = vi.fn(async (url: unknown) => {
    const u = new URL(String(url));
    if (u.pathname.includes("/quote")) {
      const symbols = (u.searchParams.get("symbol") ?? "").split(",");
      const body = Object.fromEntries(
        symbols
          .filter((s) => s !== "MISSING")
          .map((s, i) => [
            s,
            {
              symbol: s,
              close: String(102 + i),
              previous_close: "100",
              high: String(103 + i),
              low: "99",
              timestamp: Math.floor(Date.now() / 1000),
            },
          ]),
      );
      return new Response(JSON.stringify(body), { status: 200 });
    }
    // Twelve Data time_series endpoint: a steady climb (newest first)
    const values = Array.from({ length: 300 }, (_, i) => {
      const idx = 299 - i;
      const dt = new Date(Date.now() - i * day).toISOString().slice(0, 10);
      const c = 100 + idx * 0.5;
      return {
        datetime: dt,
        open: String(c),
        high: String(c + 1),
        low: String(c - 1),
        close: String(c),
        volume: idx >= 296 ? "0" : "1000",
      };
    });
    return new Response(
      JSON.stringify({
        meta: {
          symbol: "X",
          interval: "1day",
          currency: "USD",
          exchange: "NASDAQ",
          exchange_timezone: "America/New_York",
          type: "Common Stock",
        },
        values,
        status: "ok",
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  it("returns quotes sorted by the size of the move, without inventing volume", async () => {
    const result = await runScreener({ market: "stocks:us", limit: 5, byok }, fetcher);
    expect(result.rows.length).toBe(5);
    expect(result.rows.every((r) => r.symbol.startsWith("YF:"))).toBe(true);
    const moves = result.rows.map((r) => Math.abs(r.change24h));
    expect([...moves].sort((a, b) => b - a)).toEqual(moves);
    expect(result.rows[0].quoteVolume).toBeNaN();
  });
  it("rejects an unknown exchange", async () => {
    await expect(runScreener({ market: "stocks:atlantis", limit: 5, byok }, fetcher)).rejects.toThrow(/Unknown market/);
  });
  it("computes technicals from daily candles", async () => {
    const result = await runScreener({ market: "stocks:us", timeframe: "1D", limit: 4, byok }, fetcher);
    expect(result.failed).toEqual([]);
    expect(result.rows.every((r) => r.supertrend === 1)).toBe(true);
    expect(result.rows[0].rsi).toBeGreaterThan(50);
    // The empty closing bars are ignored, so volume ratios stay meaningful.
    expect(result.rows[0].rvol).toBeGreaterThan(0.5);
  });
});
