// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CandleRecoveryStatus } from "@/components/CandleRecoveryStatus";
import { FundamentalsPanel } from "@/components/FundamentalsPanel";

it("updates the offline badge and detaches listeners on unmount", () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  const remove = vi.spyOn(window, "removeEventListener");
  const view = render(<CandleRecoveryStatus symbol="BTCUSDT" timeframe="15m" />);
  try {
    expect(view.getByRole("status").textContent).toContain("Offline");
    online.mockReturnValue(true);
    act(() => {window.dispatchEvent(new Event("online"));});
    expect(view.queryByRole("status")).toBeNull();
    view.unmount();
    expect(remove).toHaveBeenCalledWith("offline", expect.any(Function));
  } finally { online.mockRestore(); remove.mockRestore(); }
});

it("aborts superseded fundamentals and the last request on unmount", async () => {
  const signals: AbortSignal[] = [];
  vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
    signals.push(init.signal!);
    return new Promise(() => {});
  });
  const view = render(<FundamentalsPanel initialTicker="AAPL" />);
  try {
    await waitFor(() => expect(signals).toHaveLength(1));
    view.rerender(<FundamentalsPanel initialTicker="NVDA" />);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    view.unmount();
    expect(signals[1].aborted).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
