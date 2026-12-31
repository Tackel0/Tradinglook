"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { ToolbarNoticeConfig } from "@/lib/server/toolbarNotice";

export const TOOLBAR_NOTICE_STORAGE_KEY = "affentrader_toolbar_notice_dismissed_at";

export function isToolbarNoticeDismissed(
  cooldownHours: number,
  nowMs: number = Date.now(),
): boolean {
  try {
    const raw = window.localStorage.getItem(TOOLBAR_NOTICE_STORAGE_KEY);
    if (!raw) return false;
    const dismissedAt = Number(raw);
    if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
    return nowMs - dismissedAt < cooldownHours * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

function NoticeFeatherIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      aria-hidden="true"
      className="sidebar-notice-feather-svg"
    >
      <path
        d="M19.2 3.2C14.1 3.7 9.6 7.1 7.6 12.1L6.6 14.8L4.9 19.6C4.7 20.1 5.1 20.6 5.6 20.5L6.7 20.2L8.4 15.8C9.8 16.2 11.4 16.1 12.9 15.6L11.7 13.7L14.5 14.7C17.4 12.7 19.2 9.1 19.8 4.4C19.9 3.7 19.7 3.2 19.2 3.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

function NoticeCoffeeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      aria-hidden="true"
      className="sidebar-notice-coffee-svg"
    >
      <path
        className="coffee-steam coffee-steam-1"
        d="M8.5 7.4C8.5 6.2 9.4 5.7 9.4 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        className="coffee-steam coffee-steam-2"
        d="M11.6 7C11.6 5.6 12.6 5 12.6 3.6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        className="coffee-steam coffee-steam-3"
        d="M14.7 7.4C14.7 6.2 15.6 5.7 15.6 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M5.5 10.2H16.5V15.4C16.5 17.8 14.6 19.6 12.2 19.6H9.8C7.4 19.6 5.5 17.8 5.5 15.4V10.2Z"
        fill="currentColor"
      />
      <path
        d="M16.5 11.4H18.1C19.4 11.4 20.4 12.4 20.4 13.7C20.4 15 19.4 16 18.1 16H16.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4.5 21H17.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function NoticeKofiIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="21"
      height="21"
      fill="none"
      aria-hidden="true"
      className="sidebar-notice-kofi-svg"
    >
      <path
        d="M4.2 7.2h11.6v6.4a5 5 0 0 1-5 5H9.2a5 5 0 0 1-5-5V7.2Z"
        fill="currentColor"
        opacity="0.18"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M15.8 9h1.7a2.4 2.4 0 0 1 0 4.8h-1.7"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M10 15.1s-2.6-1.6-2.6-3.2a1.45 1.45 0 0 1 2.6-.9 1.45 1.45 0 0 1 2.6.9c0 1.6-2.6 3.2-2.6 3.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

const DEFAULT_KOFI_SUPPORT_URL = "https://ko-fi.com/F8P32D63KK";
const DEFAULT_PAYPAL_SUPPORT_URL = "https://www.paypal.com/ncp/payment/LG9F4X575FJPS";

function isBuyMeACoffeeUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "buymeacoffee.com" || host.endsWith(".buymeacoffee.com");
  } catch {
    return false;
  }
}

function isKofiUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "ko-fi.com" || host.endsWith(".ko-fi.com");
  } catch {
    return false;
  }
}

export function ToolbarNotice({
  notice,
}: {
  notice?: ToolbarNoticeConfig | null;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!notice) {
      setVisible(false);
      return;
    }
    setVisible(!isToolbarNoticeDismissed(notice.cooldownHours));
  }, [notice]);

  if (!notice || !visible) return null;

  const cleanSecondary = isBuyMeACoffeeUrl(notice.secondaryUrl) ? "" : (notice.secondaryUrl || "");
  let primaryUrl = notice.url;
  let primaryHighlight = notice.highlight;
  let primaryTitle = notice.title;
  let secondaryUrl = cleanSecondary;
  const secondaryLabel = notice.secondaryLabel || "PayPal";

  if (isBuyMeACoffeeUrl(notice.url)) {
    const isSupportNotice =
      notice.icon === "coffee" ||
      notice.icon === "kofi" ||
      notice.accent === "coffee" ||
      notice.accent === "kofi" ||
      Boolean(cleanSecondary);
    if (!isSupportNotice) return null;
    primaryUrl = DEFAULT_KOFI_SUPPORT_URL;
    primaryHighlight = "Ko-fi";
    primaryTitle = "Support me on Ko-fi";
    secondaryUrl = cleanSecondary || DEFAULT_PAYPAL_SUPPORT_URL;
  } else if (secondaryUrl === primaryUrl) {
    secondaryUrl = "";
  }

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(TOOLBAR_NOTICE_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
    setVisible(false);
  };

  const primaryIsKofi = isKofiUrl(primaryUrl);
  const resolvedIcon = primaryIsKofi ? "kofi" : notice.icon;
  const resolvedAccent = primaryIsKofi ? "kofi" : (notice.accent ?? "emerald");
  const hasBadgeIcon = resolvedIcon === "feather" || resolvedIcon === "coffee" || resolvedIcon === "kofi";
  const isSponsored = /anzeige|werbung|partner/i.test(notice.tag);
  const linkRel = isSponsored ? "noopener noreferrer sponsored" : "noopener noreferrer";

  const mainContent = (
    <div className={hasBadgeIcon ? "sidebar-notice-main has-icon" : "sidebar-notice-main"}>
      {hasBadgeIcon ? (
        <span className="sidebar-notice-badge" aria-hidden="true">
          {resolvedIcon === "kofi" ? (
            <NoticeKofiIcon />
          ) : resolvedIcon === "coffee" ? (
            <NoticeCoffeeIcon />
          ) : (
            <NoticeFeatherIcon />
          )}
        </span>
      ) : null}
      <div className="sidebar-notice-copy">
        {notice.lead ? (
          <div className="sidebar-notice-lead">{notice.lead}</div>
        ) : null}
        {notice.detail ? (
          <p className="sidebar-notice-detail">{notice.detail}</p>
        ) : null}
      </div>
    </div>
  );

  return (
    <aside
      className="sidebar-notice-card"
      data-accent={resolvedAccent}
      aria-label={notice.tag}
    >
      <div className="sidebar-notice-header">
        <span className="sidebar-notice-tag">
          <span className="sidebar-notice-dot" aria-hidden="true" />
          {notice.tag}
        </span>
        <button
          type="button"
          className="sidebar-notice-close"
          aria-label={`Hinweis für ${notice.cooldownHours} Stunden ausblenden`}
          title={`Für ${notice.cooldownHours} Std. ausblenden`}
          onClick={handleDismiss}
        >
          <X size={13} />
        </button>
      </div>
      {secondaryUrl ? (
        <div className="sidebar-notice-body sidebar-notice-body-dual">
          <a
            href={primaryUrl}
            target="_blank"
            rel={linkRel}
            className="sidebar-notice-main-link"
            title={primaryTitle}
          >
            {mainContent}
          </a>
          <div className="sidebar-notice-footer sidebar-notice-footer-dual">
            <a
              href={primaryUrl}
              target="_blank"
              rel={linkRel}
              className={
                primaryIsKofi
                  ? "sidebar-notice-kofi-pill sidebar-notice-action-pill"
                  : "sidebar-notice-highlight sidebar-notice-action-pill"
              }
              title={primaryTitle}
            >
              {primaryHighlight}
              {primaryIsKofi ? <span className="sidebar-notice-arrow" aria-hidden="true">↗</span> : null}
            </a>
            <a
              href={secondaryUrl}
              target="_blank"
              rel={linkRel}
              className="sidebar-notice-paypal-pill"
              title="Über PayPal unterstützen"
            >
              {secondaryLabel} <span className="sidebar-notice-arrow" aria-hidden="true">↗</span>
            </a>
          </div>
        </div>
      ) : (
        <a
          href={primaryUrl}
          target="_blank"
          rel={linkRel}
          className="sidebar-notice-body"
          title={primaryTitle}
        >
          {mainContent}
          <div className="sidebar-notice-footer">
            <strong className={primaryIsKofi ? "sidebar-notice-kofi-pill" : "sidebar-notice-highlight"}>{primaryHighlight}</strong>
            <span className="sidebar-notice-cta">
              {notice.suffix || "Ansehen"} <span className="sidebar-notice-arrow" aria-hidden="true">→</span>
            </span>
          </div>
        </a>
      )}
    </aside>
  );
}
