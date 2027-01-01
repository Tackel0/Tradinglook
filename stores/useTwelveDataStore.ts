"use client";
import { create } from "zustand";

export type TwelveDataStatus = "disconnected" | "checking" | "connected" | "error";

export const TWELVEDATA_STORAGE_KEY = "affentrader-twelvedata-byok-v1";
const STORAGE_KEY = TWELVEDATA_STORAGE_KEY;

// Credentials deliberately live outside Zustand state, workspace exports and cloud sync.
let storedApiKey: string | null = null;

export function validTwelveDataKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= 8 &&
    value.trim().length <= 128 &&
    /^[A-Za-z0-9._-]+$/.test(value.trim())
  );
}

function writeLocalKey(apiKey: string | null) {
  try {
    if (!apiKey) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ apiKey }));
  } catch {
    // Ignore storage quota / private-browsing errors
  }
}

function readLocalKey(): string | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { apiKey?: unknown };
    return validTwelveDataKey(parsed.apiKey) ? parsed.apiKey.trim() : null;
  } catch {
    return null;
  }
}

interface TwelveDataState {
  epoch: number;
  enabled: boolean;
  remembered: boolean;
  status: TwelveDataStatus;
  message: string;
  usage: { currentUsage: number; planLimit: number; planCategory: string } | null;
  connect(apiKey: string, remember?: boolean): Promise<boolean>;
  hydrate(): void;
  disconnect(): void;
}

export const useTwelveDataStore = create<TwelveDataState>((set, get) => ({
  epoch: 0,
  enabled: false,
  remembered: false,
  status: "disconnected",
  message: "",
  usage: null,

  async connect(rawKey: string, remember = false) {
    const trimmed = rawKey.trim();
    if (!validTwelveDataKey(trimmed)) {
      throw new Error("Bitte einen gültigen Twelve-Data-API-Key eingeben (mind. 8 Zeichen).");
    }
    set({ status: "checking", message: "" });
    try {
      const res = await fetch("/api/twelvedata?kind=validate", {
        headers: { "X-TwelveData-Api-Key": trimmed },
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        currentUsage?: number;
        planLimit?: number;
        planCategory?: string;
      };
      if (!res.ok || !body.ok) {
        const msg = body.error || "API-Key konnte nicht bestätigt werden.";
        set({ status: "error", message: msg });
        throw new Error(msg);
      }
      storedApiKey = trimmed;
      writeLocalKey(remember ? trimmed : null);
      set({
        enabled: true,
        remembered: remember,
        epoch: get().epoch + 1,
        status: "connected",
        message: "",
        usage: {
          currentUsage: Number(body.currentUsage ?? 0),
          planLimit: Number(body.planLimit ?? 800),
          planCategory: String(body.planCategory ?? "Basic"),
        },
      });
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Verbindung zu Twelve Data fehlgeschlagen.";
      set({ status: "error", message: msg });
      throw error instanceof Error ? error : new Error(msg);
    }
  },

  hydrate() {
    if (storedApiKey) return;
    const saved = readLocalKey();
    if (!saved) return;
    storedApiKey = saved;
    set({
      enabled: true,
      remembered: true,
      epoch: get().epoch + 1,
      status: "connected",
      message: "",
    });
  },

  disconnect() {
    storedApiKey = null;
    writeLocalKey(null);
    set({
      enabled: false,
      remembered: false,
      epoch: get().epoch + 1,
      status: "disconnected",
      message: "",
      usage: null,
    });
  },
}));

export function twelveDataApiKey(): string | null {
  return storedApiKey;
}

export function hasTwelveDataKey(): boolean {
  return Boolean(storedApiKey);
}
