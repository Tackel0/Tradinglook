"use client";
import { create } from "zustand";
import { validAlpacaCredentials, type AlpacaCredentials } from "@/lib/market/alpaca";
export type AlpacaStatus = "disconnected" | "connecting" | "authenticated" | "reconnecting" | "error";
export type MarketConnectionTab = "alpaca" | "twelvedata";

export const ALPACA_STORAGE_KEY = "affentrader-alpaca-byok-v1";
const STORAGE_KEY = ALPACA_STORAGE_KEY;

// Credentials deliberately live outside Zustand state, workspace exports and cloud sync.
let credentials: AlpacaCredentials | null = null;

function writeLocalAlpaca(value: AlpacaCredentials | null) {
  try {
    if (!value) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ key: value.key, secret: value.secret }));
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

function readLocalAlpaca(): AlpacaCredentials | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AlpacaCredentials>;
    if (!validAlpacaCredentials(parsed)) return null;
    return { key: parsed.key.trim(), secret: parsed.secret.trim() };
  } catch {
    return null;
  }
}

interface AlpacaState {
  epoch: number;
  enabled: boolean;
  remembered: boolean;
  open: boolean;
  activeTab: MarketConnectionTab;
  status: AlpacaStatus;
  message: string;
  symbols: string[];
  omitted: string[];
  openModal(tab?: MarketConnectionTab): void;
  connect(value: AlpacaCredentials, remember?: boolean): void;
  hydrate(): void;
  disconnect(): void;
  reconnect(): void;
}

export const useAlpacaStore = create<AlpacaState>((set, get) => ({
  epoch: 0,
  enabled: false,
  remembered: false,
  open: false,
  activeTab: "alpaca",
  status: "disconnected",
  message: "",
  symbols: [],
  omitted: [],
  openModal(tab = "alpaca") {
    set({ open: true, activeTab: tab });
  },
  connect(value, remember = false) {
    if (!validAlpacaCredentials(value)) throw new Error("Bitte einen gültigen Alpaca API-Key und Secret eingeben.");
    credentials = { key: value.key.trim(), secret: value.secret.trim() };
    writeLocalAlpaca(remember ? credentials : null);
    set({
      enabled: true,
      remembered: remember,
      epoch: get().epoch + 1,
      status: "connecting",
      message: "",
      symbols: [],
      omitted: [],
    });
  },
  hydrate() {
    if (credentials) return;
    const saved = readLocalAlpaca();
    if (!saved) return;
    credentials = saved;
    set({
      enabled: true,
      remembered: true,
      epoch: get().epoch + 1,
      status: "connecting",
      message: "",
      symbols: [],
      omitted: [],
    });
  },
  disconnect() {
    credentials = null;
    writeLocalAlpaca(null);
    set({
      enabled: false,
      remembered: false,
      epoch: get().epoch + 1,
      status: "disconnected",
      message: "",
      symbols: [],
      omitted: [],
    });
  },
  reconnect() {
    if (credentials) set({ epoch: get().epoch + 1, status: "connecting", message: "" });
  },
}));

export function hasAlpacaCredentials(): boolean {
  return Boolean(credentials);
}

export function alpacaCredentials(): AlpacaCredentials {
  if (!credentials) throw new Error("Connect Alpaca in Market data connections. Credentials are required after every reload.");
  return { ...credentials };
}
