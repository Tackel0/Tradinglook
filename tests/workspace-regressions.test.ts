import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { resolveUrlSymbol, symbolToBookmarkPath } from "@/lib/market/symbolRoute";
import { accountHtml } from "@/lib/server/accountHttp";
import { proxy } from "@/proxy";
import { useChallengeStore } from "@/stores/useChallengeStore";

afterEach(() => {
  vi.unstubAllGlobals();
  useChallengeStore.setState(useChallengeStore.getInitialState(), true);
});

it("keeps a usable POST origin without forwarding reset URLs or credentials", async () => {
  const page = await proxy(new NextRequest("https://example.test/login?mode=reset&token=invalid"));
  for (const response of [page, accountHtml("retry", 401)]) {
    expect(response.headers.get("referrer-policy")).toBe("strict-origin");
  }
});

it.each(["GET", "HEAD"])("returns an immediate %s 404 for invalid bookmarks", async (method) => {
  const response = await proxy(new NextRequest("https://example.test/invalid!", { method }));
  expect(response.status).toBe(404);
  expect(response.headers.has("x-middleware-rewrite")).toBe(false);
  expect(await response.text()).toEqual(method === "HEAD" ? "" : expect.stringContaining("Chart Workspace"));
});

it("resolves exact company names while preserving explicit ticker bookmarks", () => {
  expect(resolveUrlSymbol("apple")).toBe("YF:AAPL");
  expect(resolveUrlSymbol("tesla")).toBe("YF:TSLA");
  expect(resolveUrlSymbol("appl")).toBe("YF:APPL");
  for (const symbol of ["YF:APPLE", "YF:AAPL", "YF:TSLA", "BTCUSDT"]) {
    expect(resolveUrlSymbol(symbolToBookmarkPath(symbol).slice(1))).toBe(symbol);
  }
});

it.each([200, 503])("ignores an older poll completing with HTTP %i after a manual refresh", async (status) => {
  const { refresh } = useChallengeStore.getState();
  let resolve!: (response: Response) => void;
  const delayed = new Promise<Response>(done => { resolve = done; });
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(delayed).mockResolvedValueOnce(
    Response.json({ summary: { participantCount: 3 }, leaderboard: [], me: null }),
  ));
  const poll = refresh({ silent: true });
  await refresh();
  resolve(Response.json({ summary: { participantCount: 2 }, me: null }, { status }));
  expect(await poll).toBeNull();
  expect(useChallengeStore.getState()).toMatchObject({
    summary: { participantCount: 3 }, error: null, loading: false,
  });
});

it("discards a pending response when leaving the challenge", async () => {
  const { refresh, leaveLocal } = useChallengeStore.getState();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ summary: { participantCount: 5 } })));
  const pending = refresh();
  leaveLocal();
  expect(await pending).toBeNull();
  expect(useChallengeStore.getState()).toMatchObject({ summary: null, loading: false, token: null });
});
