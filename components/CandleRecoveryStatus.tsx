"use client";
import { useSyncExternalStore } from "react";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { useChartStore } from "@/stores/useChartStore";

function subscribeNetwork(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function CandleRecoveryStatus({ symbol, timeframe, hidden = false }: { symbol: string; timeframe: string; hidden?: boolean }) {
  const recovery = useChartStore(state => state.candleRecoveries[`${symbol}:${timeframe}`]);
  const online = useSyncExternalStore(subscribeNetwork, () => navigator.onLine !== false, () => true);
  const last = useChartStore(state => !online && state.symbol === symbol && state.timeframe === timeframe
    ? state.candles.at(-1)?.time : undefined);
  if (hidden) return null;
  if (!online) return <div className="candle-recovery-status" role="status">
    <TriangleAlert size={13} /><span>Offline{last ? " · Last candle " + new Date(last).toLocaleString() : ""}</span>
  </div>;
  if (!recovery) return null;
  const unavailable = recovery.status === "unavailable";
  return <div className="candle-recovery-status" role="status" aria-label="Candle history recovery" title={[recovery.message, recovery.from && "Candle gap from " + new Date(recovery.from).toLocaleString()].filter(Boolean).join(" · ")}>
    {unavailable ? <TriangleAlert size={13} /> : <LoaderCircle size={13} className="spin" />}
    <span>{unavailable ? "Interrupted history unavailable" : recovery.status === "retrying" ? "Recovering candles · retrying" : recovery.status === "refreshing" ? "Waiting for fresh candles…" : "Recovering missing candles…"}</span>
    {unavailable && <button type="button" onClick={() => window.location.reload()}>Reload chart</button>}
  </div>;
}
