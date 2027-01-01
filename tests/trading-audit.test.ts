import { expect, it } from "vitest";
import { evaluateTicketRisk } from "@/lib/trading/riskSizing";
import { buyingPower, processPrice, accountStats, createAccount, fillCount, placeOrder } from "@/lib/trading/broker";
import { resolveUrlSymbol, symbolToBookmarkPath } from "@/lib/market/symbolRoute";

const symbol = "YF:NVDA";
const buy = { type: "market", symbol, side: "buy", quantity: 1 } as const;

it("rejects excess slippage and sub-precision quantities before debiting cash", () => {
  const account = createAccount({initialBalance:1000, slippageBps:10, feeRate:0});
  for (const quantity of [10, 1e-13]) {
    const result = placeOrder(account,{...buy,quantity},{[symbol]:100},1);
    expect(result.order.status).toBe("rejected");
    expect(result.account.cash).toBe(1000);
    expect(result.account.positions).toEqual([]);
    expect(result.fills).toEqual([]);
  }
});

it("allocates opening fees across a partial close and reversal", () => {
  let a = createAccount({feeRate:0.001, slippageBps:0});
  a = placeOrder(a,{...buy,quantity:2},{[symbol]:100},1).account;
  for (const quantity of [1,2]) {
    a = placeOrder(a,{...buy,side:"sell",quantity},{[symbol]:100.15},quantity+1).account;
    expect(accountStats(a,{})).toMatchObject({winRate:0,profitFactor:0});
  }
  a = placeOrder(a,buy,{[symbol]:100},4).account;
  expect(accountStats(a,{})).toMatchObject({trades:3,winRate:0});
});

it("keeps lifetime totals across the rolling history boundary and reload", () => {
  let a = createAccount({feeRate:0,slippageBps:0,initialBalance:10000});
  a = placeOrder(a,buy,{[symbol]:100},1).account;
  a = placeOrder(a,{...buy,side:"sell"},{[symbol]:101},2).account;
  const pair=a.fills;
  a.fills=Array.from({length:2500},()=>pair).flat();
  a.cash=12500;
  a=placeOrder(a,buy,{[symbol]:100},3).account;
  a=placeOrder(JSON.parse(JSON.stringify(a)),{...buy,side:"sell"},{[symbol]:101},4).account;
  expect(a.fills).toHaveLength(5000);
  expect(fillCount(a)).toBe(5002);
  expect(accountStats(a,{})).toMatchObject({realized:2501,trades:2501,equity:12501});
});

it.each(["ETHBTC","BTCEUR","XRPBTC","IEX:BRK-B","SIP:BRK-B","HL:kPEPE","HL:kBONK","HL:xyz:TSLA","YF:SPY"])("round trips %s", id => {
  expect(resolveUrlSymbol(symbolToBookmarkPath(id).slice(1))).toBe(id);
});

it("rechecks risk on a gapped stop even when initial reservation succeeded", () => {
  const account = createAccount({initialBalance:1000,slippageBps:0,feeRate:0});
  const order = placeOrder(account,{...buy,type:"stop",stopPrice:101,quantity:9},{[symbol]:100},1);
  expect(buyingPower(order.account,{[symbol]:100})).toBeCloseTo(91);
  const result = processPrice(order.account,symbol,120,2);
  expect(result.account.orders[0].status).toBe("rejected");
  expect(result.account.cash).toBe(1000);
  expect(result.fills).toEqual([]);
});

it("shows a negative target after costs while retaining the gross ratio", () => {
  const risk=evaluateTicketRisk({side:"buy",entryPrice:100,stopLoss:99.95,takeProfit:100.15,quantity:1,feeRate:0.001,accountEquity:1000});
  expect(risk.riskRewardRatio).toBeCloseTo(3);
  expect(risk.rewardAmount).toBeCloseTo(-0.05015,5);
});
