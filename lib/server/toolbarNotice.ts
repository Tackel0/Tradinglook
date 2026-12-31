export type ToolbarNoticeAccent = "emerald" | "lime" | "coffee";
export type ToolbarNoticeIcon = "dot" | "feather" | "coffee";

export interface ToolbarNoticeConfig {
  url: string;
  secondaryUrl?: string;
  secondaryLabel?: string;
  tag: string;
  lead: string;
  detail: string;
  highlight: string;
  suffix: string;
  title: string;
  cooldownHours: number;
  accent?: ToolbarNoticeAccent;
  icon?: ToolbarNoticeIcon;
}

function cleanText(value: unknown, maxLength = 120): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength);
}

function sanitizeHttpsUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed.startsWith("https://")) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

export const DEFAULT_KOFI_SUPPORT_URL = "https://ko-fi.com/F8P32D63KK";
export const DEFAULT_PAYPAL_SUPPORT_URL = "https://www.paypal.com/ncp/payment/LG9F4X575FJPS";

function isBuyMeACoffeeUrl(url: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "buymeacoffee.com" || host.endsWith(".buymeacoffee.com");
  } catch {
    return false;
  }
}

/**
 * Liest optional einen dezenten Toolbar-Hinweis aus der Server-Umgebungsvariable
 * `AFFENTRADER_TOOLBAR_NOTICE_JSON`. Ohne gesetzte Variable liefert die Funktion `null`.
 */
export function readToolbarNotice(
  env: Record<string, string | undefined> = process.env,
): ToolbarNoticeConfig | null {
  const raw = env.AFFENTRADER_TOOLBAR_NOTICE_JSON?.trim();
  if (!raw) return null;

  let jsonText = raw;
  if (!raw.startsWith("{")) {
    try {
      jsonText = Buffer.from(raw, "base64").toString("utf8").trim();
    } catch {
      return null;
    }
  }

  let parsed: Record<string, unknown>;
  try {
    const candidate = JSON.parse(jsonText);
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return null;
    }
    parsed = candidate as Record<string, unknown>;
  } catch {
    return null;
  }

  const rawUrl = sanitizeHttpsUrl(parsed.url);
  let highlight = cleanText(parsed.highlight, 60);
  if (!rawUrl || !highlight) return null;

  const rawHours = Number(parsed.cooldownHours);
  const cooldownHours =
    Number.isFinite(rawHours) && rawHours > 0 && rawHours <= 720 ? rawHours : 48;
  const accent: ToolbarNoticeAccent | undefined =
    parsed.accent === "lime" || parsed.accent === "emerald" || parsed.accent === "coffee"
      ? parsed.accent
      : undefined;
  const icon: ToolbarNoticeIcon | undefined =
    parsed.icon === "feather" || parsed.icon === "dot" || parsed.icon === "coffee"
      ? parsed.icon
      : undefined;

  const rawSecondaryUrl = sanitizeHttpsUrl(parsed.secondaryUrl);
  let secondaryUrl = isBuyMeACoffeeUrl(rawSecondaryUrl) ? "" : rawSecondaryUrl;
  let secondaryLabel = cleanText(parsed.secondaryLabel, 30);
  let url = rawUrl;
  let title = cleanText(parsed.title, 180) || highlight;

  if (isBuyMeACoffeeUrl(rawUrl)) {
    const isSupportNotice = icon === "coffee" || accent === "coffee" || Boolean(secondaryUrl);
    if (!isSupportNotice) return null;
    url = DEFAULT_KOFI_SUPPORT_URL;
    highlight = "Ko-fi";
    title = "Support me on Ko-fi";
    if (!secondaryUrl && (icon === "coffee" || accent === "coffee")) {
      secondaryUrl = DEFAULT_PAYPAL_SUPPORT_URL;
      secondaryLabel = "PayPal";
    } else if (secondaryUrl && !secondaryLabel) {
      secondaryLabel = "PayPal";
    }
  }

  if (secondaryUrl === url) {
    secondaryUrl = "";
    secondaryLabel = "";
  }

  return {
    url,
    ...(secondaryUrl ? { secondaryUrl } : {}),
    ...(secondaryUrl && secondaryLabel ? { secondaryLabel } : {}),
    tag: cleanText(parsed.tag, 24) || "Anzeige",
    lead: cleanText(parsed.lead, 60),
    detail: cleanText(parsed.detail, 60),
    highlight,
    suffix: cleanText(parsed.suffix, 60),
    title,
    cooldownHours,
    ...(accent ? { accent } : {}),
    ...(icon ? { icon } : {}),
  };
}
