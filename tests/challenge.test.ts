import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChallengeError, ChallengeService } from "@/lib/server/challenge";
import {
  CHALLENGE_INITIAL_BALANCE,
  CHALLENGE_LEVERAGE,
  isValidRedditUsername,
  normalizeRedditUsername,
} from "@/lib/challenge/types";
import { isValidSymbolRoutePath, resolveUrlSymbol } from "@/lib/market/symbolRoute";

describe("r/wallstreetbetsGER 100k Trading Challenge", () => {
  let tmpDir = "";
  let prices: Record<string, number> = {};
  let service: ChallengeService;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "wsb-challenge-test-"));
    prices = { "YF:NVDA": 100, BTCUSDT: 50_000, "YF:RHM.DE": 1_000 };
    service = new ChallengeService({
      dir: () => tmpDir,
      priceResolver: async (symbols) => {
        const out: Record<string, number> = {};
        for (const s of symbols) {
          if (s in prices) out[s] = prices[s]!;
        }
        return out;
      },
    });
  });

  const symbol = "YF:NVDA";
  const buy = { symbol, type: "market", side: "buy", quantity: 10 } as const;

  it("rejects malformed actions and explicit invalid closes without mutating positions", async () => {
    const { token } = await service.joinOrRestore({ redditUsername: "LocalTest" });
    const initial = await service.executeOrderAction(token, { action: "place", order: buy });
    for (const quantity of [0, -1, 12, 1e-14, NaN]) {
      await expect(service.executeOrderAction(token, { action: "close", symbol, quantity })).rejects.toMatchObject({ status: 400 });
    }
    await expect(service.executeOrderAction(token, { action: "unexpected" } as never)).rejects.toMatchObject({ status: 400 });
    await expect(service.executeOrderAction(token, { action: "place", order: {
      ...buy, exitLevels: [{ quantity: 10, stopLoss: 98, takeProfit: 105 }],
    }} as never)).rejects.toMatchObject({ status: 400 });
    const after = await service.getSnapshot(token);
    expect(after.me?.account).toEqual(initial.me.account);
    const partial = await service.executeOrderAction(token, { action: "close", symbol, quantity: 4 });
    expect(partial.me.account.positions[0].quantity).toBe(6);
    expect((await service.executeOrderAction(token, { action: "close", symbol })).me.account.positions).toEqual([]);
  });

  it("never widens an invalid cancellation scope", async () => {
    const { token } = await service.joinOrRestore({ redditUsername: "LocalTest" });
    for (const [market, price] of [[symbol, 99], ["BTCUSDT", 49000]] as const) {
      await service.executeOrderAction(token, { action: "place", order: { ...buy, quantity: 1, symbol: market, type: "limit", price } });
    }
    await expect(service.executeOrderAction(token, { action: "cancelAll", symbol: "?" })).rejects.toMatchObject({ status: 400 });
    await expect(service.executeOrderAction(token, { action: "cancelAll", symbl: symbol } as never)).rejects.toMatchObject({ status: 400 });
    const after = await service.getSnapshot(token);
    expect(after.me?.account.orders.map(o => o.status)).toEqual(["working", "working"]);
  });

  it("checks combined exposure at execution", async () => {
    const { token } = await service.joinOrRestore({ redditUsername: "LocalTest" });
    for (let i=0; i<2; i++) await service.executeOrderAction(token, {
      action: "place", order: { ...buy, type: "limit", price: 99, quantity: 4000 },
    });
    prices[symbol] = 99;
    const account = (await service.getSnapshot(token)).me!.account;
    expect(account.positions[0].quantity).toBe(4000);
    expect(account.orders.map(o => o.status)).toEqual(["filled","rejected"]);
  });

  it("persists stop-limit activation through a snapshot without a fill", async () => {
    const { token } = await service.joinOrRestore({ redditUsername: "LocalTest" });
    await service.executeOrderAction(token, { action: "place", order: { ...buy, type: "stop_limit", stopPrice: 105, price: 103 } });
    prices[symbol] = 106;
    expect((await service.getSnapshot(token)).me!.account.orders[0].triggered).toBe(true);
    prices[symbol] = 102;
    expect((await service.getSnapshot(token)).me!.account.fills).toHaveLength(1);
  });

  it("remembers intraminute drawdown even after recovery", async () => {
    const { token } = await service.joinOrRestore({ redditUsername: "LocalTest" });
    await service.executeOrderAction(token, { action: "place", order: { ...buy, quantity: 1000 } });
    for (const price of [120,60,101]) {
      prices[symbol] = price;
      await service.getSnapshot(token);
    }
    expect((await service.getSnapshot(token)).leaderboard[0].maxDrawdown).toBeCloseTo(50.05, 2);
  });

  it("rejects a delayed market order after a concurrent execution", async () => {
    const { token } = await service.joinOrRestore({ redditUsername: "LocalTest" });
    let unblock!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { unblock = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const delayed = new ChallengeService({ dir: () => tmpDir, priceResolver: async () => {
      entered();
      await gate;
      return { [symbol]: 95 };
    }});
    const pending = delayed.executeOrderAction(token, {action:"place",order:buy});
    await started;
    await service.executeOrderAction(token, {action:"place",order:buy});
    unblock();
    await expect(pending).rejects.toMatchObject({status:409});
    expect((await service.getSnapshot(token)).me!.account.fills).toHaveLength(1);
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("validates and normalizes Reddit usernames and reserves /challenge route", () => {
    expect(normalizeRedditUsername("u/DeepFuckingAffe")).toBe("DeepFuckingAffe");
    expect(normalizeRedditUsername("/u/Hebel_Gott-99")).toBe("Hebel_Gott-99");
    expect(isValidRedditUsername("u/abc")).toBe(true);
    expect(isValidRedditUsername("u/ab")).toBe(false);
    expect(isValidRedditUsername("bad name!")).toBe(false);
    expect(resolveUrlSymbol("challenge")).toBeNull();
    expect(isValidSymbolRoutePath("/challenge")).toBe(false);
  });

  it("starts every participant at $100k with 5x leverage, enforces unique usernames, and restores by token", async () => {
    const joined = await service.joinOrRestore({ redditUsername: "u/HebelAffe", ip: "1.1.1.1" });
    expect(joined.restored).toBe(false);
    expect(joined.me?.redditUsername).toBe("HebelAffe");
    expect(joined.me?.account.initialBalance).toBe(CHALLENGE_INITIAL_BALANCE);
    expect(joined.me?.account.cash).toBe(CHALLENGE_INITIAL_BALANCE);
    expect(joined.me?.account.leverage).toBe(CHALLENGE_LEVERAGE);
    expect(joined.token.length).toBeGreaterThanOrEqual(24);

    // Case-insensitive duplicate blocked
    await expect(
      service.joinOrRestore({ redditUsername: "hebelaffe", ip: "1.1.1.2" }),
    ).rejects.toThrow(ChallengeError);

    // Restoring with valid token works
    const restored = await service.joinOrRestore({ token: joined.token });
    expect(restored.restored).toBe(true);
    expect(restored.me?.redditUsername).toBe("HebelAffe");

    // Invalid token rejected
    await expect(
      service.joinOrRestore({ token: "definitely-not-a-valid-token-12345" }),
    ).rejects.toThrow(ChallengeError);
  });

  it("executes server-verified 5x long/short trades and ranks the live leaderboard accurately", async () => {
    const bull = await service.joinOrRestore({ redditUsername: "NVDA_Bull", ip: "2.2.2.1" });
    const bear = await service.joinOrRestore({ redditUsername: "NVDA_Bear", ip: "2.2.2.2" });

    // Bull buys $300k notional of YF:NVDA (3x leverage, allowed up to 5x)
    const bullOrder = await service.executeOrderAction(bull.token, {
      action: "place",
      order: { symbol: "YF:NVDA", side: "buy", type: "market", quantity: 3_000, reduceOnly: false },
    });
    expect(bullOrder.ok).toBe(true);
    expect(bullOrder.me.account.positions).toHaveLength(1);
    expect(bullOrder.me.account.positions[0]?.quantity).toBe(3_000);

    // Bear shorts $200k notional of YF:NVDA (2x short)
    const bearOrder = await service.executeOrderAction(bear.token, {
      action: "place",
      order: { symbol: "YF:NVDA", side: "sell", type: "market", quantity: 2_000, reduceOnly: false },
    });
    expect(bearOrder.ok).toBe(true);
    expect(bearOrder.me.account.positions[0]?.quantity).toBe(-2_000);

    // Live price jumps from $100 -> $120 (+20% move => Bull ~+60% equity, Bear ~-40% equity)
    prices["YF:NVDA"] = 120;
    const snap = await service.getSnapshot(bull.token);
    expect(snap.leaderboard).toHaveLength(2);
    expect(snap.leaderboard[0]?.redditUsername).toBe("NVDA_Bull");
    expect(snap.leaderboard[0]?.rank).toBe(1);
    expect(snap.leaderboard[0]?.equity).toBeGreaterThan(155_000);
    expect(snap.leaderboard[0]?.returnPct).toBeGreaterThan(55);

    expect(snap.leaderboard[1]?.redditUsername).toBe("NVDA_Bear");
    expect(snap.leaderboard[1]?.rank).toBe(2);
    expect(snap.leaderboard[1]?.equity).toBeLessThan(65_000);
    expect(snap.leaderboard[1]?.returnPct).toBeLessThan(-35);

    // Close bull's winning position and verify realized profit persists
    const closed = await service.executeOrderAction(bull.token, {
      action: "close",
      symbol: "YF:NVDA",
    });
    expect(closed.ok).toBe(true);
    expect(closed.me.account.positions).toHaveLength(0);
    expect(closed.me.equity).toBeGreaterThan(155_000);
  });

  it("rejects unauthorized orders and orders exceeding 5x buying power", async () => {
    await expect(
      service.executeOrderAction("invalid-token-1234567890", {
        action: "place",
        order: { symbol: "YF:NVDA", side: "buy", type: "market", quantity: 10, reduceOnly: false },
      }),
    ).rejects.toThrow(ChallengeError);

    const ape = await service.joinOrRestore({ redditUsername: "MaxHebel", ip: "3.3.3.3" });
    // Trying to buy $600k notional (> 5x $100k buying power) must be rejected by broker
    const tooBig = await service.executeOrderAction(ape.token, {
      action: "place",
      order: { symbol: "YF:NVDA", side: "buy", type: "market", quantity: 6_000, reduceOnly: false },
    });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.me.account.positions).toHaveLength(0);
  });
});
