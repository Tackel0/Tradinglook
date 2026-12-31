import type {
  InputSchema,
  InputValue,
  NativeIndicatorContext,
  NativeIndicatorDescriptor,
} from "@luxalgo/vela";
import type { Tick } from "@/types/trading";
import { nativeReplayBoundary } from "@/lib/chart/replayClock";
import { stripVenue } from "@/lib/market/service";
import type { PriceGridLoader } from "@/lib/market/priceGridMetadata";
import {
  defaultFootprint,
  resolveFootprint,
  type ResolvedFootprintPreferences,
} from "./footprint";
import { createFootprintGridSource, footprintGridNotice } from "./footprintGrid";
import { FootprintHistory } from "./footprintHistory";
import type { StudyArchiveOptions } from "./studyTradeSource";

export const LIVE_FOOTPRINT_ID = "af-live-footprint";
export const LIVE_FOOTPRINT_TITLE = "Live Footprint Candle";

const VOLUME_MODE_LABELS: Record<string, ResolvedFootprintPreferences["volumeMode"]> = {
  "Bid × Ask": "bid-ask",
  "Bid × Ask Profile": "bid-ask",
  "bid-ask": "bid-ask",
  "Bid × Ask Ladder": "bid-ask-ladder",
  "bid-ask-ladder": "bid-ask-ladder",
  Delta: "delta",
  "Delta Profile": "delta",
  delta: "delta",
  "Absolute Delta": "absolute-delta",
  "absolute-delta": "absolute-delta",
  Volume: "total",
  "Volume Profile": "total",
  total: "total",
};

const ROW_MODE_LABELS: Record<string, ResolvedFootprintPreferences["rowMode"]> = {
  Auto: "auto",
  auto: "auto",
  Manual: "manual",
  manual: "manual",
};

export function liveFootprintInputs(): InputSchema[] {
  const defaults = defaultFootprint();
  return [
    {
      key: "volumeMode",
      title: "Display mode",
      type: "string",
      defval: "Bid × Ask",
      options: ["Bid × Ask", "Bid × Ask Ladder", "Delta", "Volume", "Absolute Delta"],
      group: "Calculation",
    },
    {
      key: "rowMode",
      title: "Row size mode",
      type: "string",
      defval: "Auto",
      options: ["Auto", "Manual"],
      group: "Calculation",
    },
    {
      key: "rowTicks",
      title: "Ticks per row (Manual)",
      type: "int",
      defval: defaults.rowTicks,
      min: 1,
      max: 64,
      step: 1,
      group: "Calculation",
    },
    {
      key: "rowSize",
      title: "Explicit row size (0 = Auto)",
      type: "float",
      defval: 0,
      min: 0,
      max: 100000,
      step: 0.01,
      group: "Calculation",
    },
    {
      key: "imbalancePercent",
      title: "Imbalance %",
      type: "int",
      defval: defaults.imbalancePercent,
      min: 100,
      max: 1000,
      step: 10,
      group: "Calculation",
    },
    {
      key: "imbalanceMinVolume",
      title: "Min imbalance volume",
      type: "float",
      defval: defaults.imbalanceMinVolume,
      min: 0,
      max: 1000000,
      step: 1,
      group: "Calculation",
    },
    {
      key: "ignoreZeroOpposite",
      title: "Ignore zero opposite side",
      type: "bool",
      defval: defaults.ignoreZeroOpposite,
      group: "Calculation",
    },
    {
      key: "valueAreaVisible",
      title: "Show Value Area",
      type: "bool",
      defval: defaults.valueAreaVisible,
      tab: "Style",
      group: "Structure",
    },
    {
      key: "valueAreaPercent",
      title: "Value Area %",
      type: "int",
      defval: defaults.valueAreaPercent,
      min: 10,
      max: 95,
      step: 1,
      tab: "Style",
      group: "Structure",
    },
    {
      key: "pocVisible",
      title: "Show POC box",
      type: "bool",
      defval: defaults.pocVisible,
      tab: "Style",
      group: "Structure",
    },
    {
      key: "buyColor",
      title: "Buy / Ask color",
      type: "color",
      defval: defaults.buyColor,
      tab: "Style",
      group: "Colors",
    },
    {
      key: "sellColor",
      title: "Sell / Bid color",
      type: "color",
      defval: defaults.sellColor,
      tab: "Style",
      group: "Colors",
    },
    {
      key: "pocColor",
      title: "POC highlight color",
      type: "color",
      defval: defaults.pocColor,
      tab: "Style",
      group: "Colors",
    },
    {
      key: "textSize",
      title: "Text size",
      type: "int",
      defval: defaults.textSize,
      min: 8,
      max: 16,
      step: 1,
      tab: "Style",
      group: "Appearance",
    },
  ];
}

export function resolveLiveFootprintStyle(
  values: Record<string, unknown>,
): ResolvedFootprintPreferences {
  const normalized: Record<string, unknown> = { ...values };
  if (typeof values.volumeMode === "string" && VOLUME_MODE_LABELS[values.volumeMode]) {
    normalized.volumeMode = VOLUME_MODE_LABELS[values.volumeMode];
  }
  if (typeof values.rowMode === "string" && ROW_MODE_LABELS[values.rowMode]) {
    normalized.rowMode = ROW_MODE_LABELS[values.rowMode];
  }
  if (typeof values.imbalancePercent === "number" && Number.isFinite(values.imbalancePercent)) {
    normalized.imbalanceRatio = Math.max(1, values.imbalancePercent / 100);
  }
  return {
    ...resolveFootprint(normalized),
    pinCurrentCandle: true,
    candleVisible: true,
  };
}

export interface LiveFootprintChannel {
  id: string;
  history?: FootprintHistory;
  style?: ResolvedFootprintPreferences;
  message: string;
  repaint?: () => void;
  identity?: {
    symbol: string;
    timeframe: string;
    live: boolean;
    through: number | null;
    revision: string | number;
  };
  priceTick?: number;
  priceTickSource?: string;
}

export function liveFootprintDescriptor(
  read: (symbol: string) => readonly Tick[],
  subscribe: (symbol: string, receive: (tick: Tick) => void) => () => void,
  archive: StudyArchiveOptions = {},
  loadGrid?: PriceGridLoader,
): NativeIndicatorDescriptor {
  return {
    type: LIVE_FOOTPRINT_ID,
    title: LIVE_FOOTPRINT_TITLE,
    shortTitle: "Live FP",
    overlay: true,
    paneHint: "price",
    multiInstance: false,
    inputsSchema: liveFootprintInputs,
    defaultInputs: () =>
      Object.fromEntries(liveFootprintInputs().map((input) => [input.key, input.defval])),
    create: () => {
      let context: NativeIndicatorContext | undefined;
      let values: Record<string, InputValue> = {};
      let active = false;
      let published = false;
      let key = "";
      let failure = "";
      let generation = 0;
      let listening = "";
      let off: (() => void) | undefined;
      let offArchive: (() => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const channel: LiveFootprintChannel = {
        id: "",
        message: "Collecting live trades for pinned Footprint candle.",
      };
      const grid = loadGrid
        ? createFootprintGridSource(() => compute(true), loadGrid)
        : undefined;

      const detach = () => {
        generation++;
        off?.();
        off = undefined;
        offArchive?.();
        offArchive = undefined;
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        listening = "";
      };

      const publish = (nativeFrame = false) => {
        if (!context || !active) return;
        if (!published || nativeFrame) {
          published = true;
          context.pushData(channel);
        } else {
          channel.repaint?.();
        }
      };

      const attach = () => {
        if (!active || !context) return;
        const next = JSON.stringify([context.symbol, context.timeframe, context.live]);
        if (listening === next) return;
        detach();
        listening = next;
        const token = generation;
        offArchive = archive.subscribe?.(context.symbol, () => {
          if (active && token === generation) compute();
        });
        const sameMarket = (tickSymbol: string, ctxSymbol: string) =>
          tickSymbol === ctxSymbol || tickSymbol === stripVenue(ctxSymbol);
        if (context.live) {
          off = subscribe(context.symbol, (tick) => {
            if (
              !active ||
              token !== generation ||
              !context ||
              !sameMarket(tick.symbol, context.symbol)
            ) {
              return;
            }
            try {
              channel.history?.add([tick]);
            } catch (error) {
              failure =
                error instanceof Error ? error.message : "Invalid footprint data.";
            }
            if (timer === undefined) {
              timer = setTimeout(() => {
                timer = undefined;
                if (token === generation) compute();
              }, 50);
            }
          });
        }
      };

      const compute = (nativeFrame = false) => {
        if (!active || !context) return;
        try {
          const style = resolveLiveFootprintStyle(values);
          const replay = context.live ? undefined : archive.replay?.(context);
          const revision = archive.revision?.(context.symbol) ?? 0;
          channel.id = context.id;
          channel.identity = {
            symbol: context.symbol,
            timeframe: context.timeframe,
            live: context.live,
            through: replay?.through ?? (context.live ? null : nativeReplayBoundary(context)),
            revision,
          };
          const next = JSON.stringify([
            context.symbol,
            context.timeframe,
            context.live,
            replay?.through ?? null,
            revision,
          ]);
          const expectedSymbol = stripVenue(context.symbol);
          if (key !== next) {
            key = next;
            failure = "";
            channel.history = new FootprintHistory(context.timeframe);
            const initialTrades = replay ? replay.trades : read(context.symbol);
            channel.history.add(
              initialTrades.filter(
                (tick) => tick.symbol === context!.symbol || tick.symbol === expectedSymbol,
              ),
            );
          }
          if (failure) throw new Error(failure);
          channel.style = style;
          const coverage = channel.history!.coverage;
          const precision = grid?.read({
            symbol: context.symbol,
            price: context.bars().at(-1)?.close,
            simulated: coverage.simulated,
            scope: JSON.stringify([context.timeframe, context.live, revision]),
            required: !(style.rowSize > 0),
          });
          channel.priceTick = precision?.tick;
          channel.priceTickSource = precision?.source;
          channel.message = `${coverage.simulated ? "SIMULATED · " : ""}${LIVE_FOOTPRINT_TITLE} · ${coverage.trades} observations`;
          if (precision) {
            channel.message += ` · ${footprintGridNotice(precision, !context.live)}`;
          }
          context.setStatus(
            precision?.pending && !channel.priceTick
              ? "loading"
              : context.live && coverage.trades > 0
                ? "live"
                : "idle",
          );
        } catch (error) {
          failure = error instanceof Error ? error.message : "Invalid footprint data.";
          channel.history = undefined;
          channel.style = resolveLiveFootprintStyle(values);
          channel.priceTick = undefined;
          channel.priceTickSource = undefined;
          channel.message = `${LIVE_FOOTPRINT_TITLE} unavailable: ${failure}`;
          context.setStatus("idle");
        }
        publish(nativeFrame);
        attach();
      };

      return {
        start(ctx, inputs) {
          detach();
          grid?.reset();
          context = ctx;
          values = inputs;
          active = true;
          published = false;
          key = "";
          failure = "";
          channel.history = undefined;
          channel.priceTick = undefined;
          ctx.emit({});
          compute();
        },
        onBars: compute,
        onViewport() {},
        setInputs(inputs) {
          values = inputs;
          if (failure) key = "";
          compute(true);
        },
        suspend() {
          active = false;
          detach();
          grid?.dispose();
          channel.history = undefined;
          channel.style = undefined;
          channel.priceTick = undefined;
          key = "";
          published = false;
          context?.pushData(null);
        },
        resume() {
          active = true;
          grid?.reset();
          compute();
        },
        stop() {
          active = false;
          detach();
          grid?.dispose();
          channel.history = undefined;
          channel.style = undefined;
          channel.priceTick = undefined;
          channel.repaint = undefined;
          published = false;
          context?.pushData(null);
          context = undefined;
        },
      };
    },
  };
}
