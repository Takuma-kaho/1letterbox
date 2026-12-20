import { WithdrawalNotice } from "../hosted/WithdrawalNotice";
import { hosted } from "../hosted/client";
// Top-level application frame: PC slim top bar, mobile compact header + 2-tab
// bottom bar, the user's icon with its menu (Settings, Sign out), global warning strip (W01, W02, W05, W08, W10), and Cmd/Ctrl+K search trigger.
// See docs/04_design/01_external/11_ui_design.md「3. ナビゲーションと共通の枠」
import { X, Home, Mail, Search } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Button } from "../components/Button";
import { CountBadge } from "../components/CountBadge";
import { cx } from "../components/cx";
import { WarningBanner } from "../components/WarningBanner";
import type { HomeWarning } from "../../../src/shared/screen-api";
import { codeLabel, msg, t, type Locale } from "../lib/i18n";
import { AccountMenu } from "./AccountMenu";
import { useApp } from "./AppContext";
import styles from "./AppShell.module.css";

export type ActiveNav = "home" | "mail" | "settings";

type MobileTab = {
  nav: ActiveNav;
  to: string;
  icon: typeof Home;
  labelKey: string;
};

const MOBILE_TABS: readonly MobileTab[] = [
  { nav: "home", to: "/", icon: Home, labelKey: "nav.home" },
  { nav: "mail", to: "/mail", icon: Mail, labelKey: "nav.mail" },
];

const MOBILE_THUMB_POSITION: Record<ActiveNav, string | undefined> = {
  home: styles.thumbAtHome,
  mail: styles.thumbAtMail,
  // Settings has no tab: it opens from the user's icon, so nothing is lit.
  settings: styles.thumbHidden,
};

export type AppShellProps = {
  activeNav: ActiveNav;
  onGuide?: ((view: "start" | "help") => void) | undefined;
  onOpenSearch: () => void;
  children: ReactNode;
};

/** The text of a Home warning and the screen its button opens (screen layout 2). */
function warningBanner(
  locale: Locale,
  w: HomeWarning,
): { message: string; action: string; to: string } {
  const connections = "/settings?tab=connections";
  switch (w.id) {
    case "W01":
      return {
        message: msg(locale, "W01"),
        action: msg(locale, "W01", {}, "action"),
        to: "/settings?tab=notifications",
      };
    case "W02":
      return {
        message: msg(locale, "W02", {
          address: w.address,
          mail_service: codeLabel(locale, "mail_service", w.mail_service),
        }),
        action: t(locale, "common.review"),
        to: connections,
      };
    case "W05":
      return {
        message: msg(locale, "W05", { agent: w.agent_name }),
        action: t(locale, "common.review"),
        to: `/agents/${w.agent_id}`,
      };
    case "W08":
      return {
        message: msg(locale, "W08", { address: w.address }),
        action: msg(locale, "W08", {}, "action"),
        to: connections,
      };
    case "W10":
      return {
        message: msg(locale, "W10", { count: w.count }),
        action: msg(locale, "W10", {}, "action"),
        to: "/settings?tab=activity",
      };
    case "W11":
      return {
        message: msg(locale, "W11", { days: w.days }),
        action: msg(locale, "W11", {}, "action"),
        to: "/settings?tab=general",
      };
  }
}

export function AppShell({
  activeNav,
  onOpenSearch,
  children,
  onGuide,
}: AppShellProps) {
  const {
    locale,
    navigate,
    summary,
    noticeHidden,
    setNoticeHidden,
    showToast,
  } = useApp();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        document.querySelector("[data-setup-dialog]") &&
        (event.metaKey || event.ctrlKey) &&
        ["k", ","].includes(event.key.toLowerCase())
      ) {
        event.preventDefault();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenSearch();
      } else if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        navigate("/settings");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenSearch, navigate]);

  const pendingCount = summary?.pending_approval_count ?? 0;
  const quarantinedCount = summary?.quarantined_count ?? 0;
  const warnings = (summary?.warnings ?? []).filter(
    (w) => w.id !== "W01" || !noticeHidden,
  );

  return (
    <div className={styles.shell}>
      <header className={styles.topBar}>
        <div className={styles.left}>
          <button
            type="button"
            className={styles.logo}
            onClick={() => navigate("/")}
          >
            <img
              src="/logo.png"
              alt=""
              width={22}
              height={22}
              className={styles.logoIcon}
            />
            <span>1LetterBox</span>
          </button>
          <nav className={styles.pcNav} aria-label="Primary">
            <button
              type="button"
              onClick={() => navigate("/")}
              className={cx(
                styles.navBtn,
                activeNav === "home" && styles.navActive,
              )}
            >
              <Home size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t(locale, "nav.home")}</span>
              <CountBadge count={pendingCount} />
            </button>
            <button
              type="button"
              onClick={() => navigate("/mail")}
              className={cx(
                styles.navBtn,
                activeNav === "mail" && styles.navActive,
              )}
            >
              <Mail size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t(locale, "nav.mail")}</span>
              <CountBadge count={quarantinedCount} />
            </button>
          </nav>
        </div>

        <div className={styles.right}>
          <button
            type="button"
            aria-label={t(locale, "nav.search")}
            onClick={onOpenSearch}
            className={styles.iconBtn}
          >
            <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <AccountMenu
            onGuide={onGuide}
            settingsOpen={activeNav === "settings"}
          />
        </div>
      </header>

      {hosted() && summary && (
        <WithdrawalNotice locale={locale} notify={showToast} />
      )}
      {warnings.length > 0 && (
        <div className={styles.warnings}>
          {warnings.map((w) => {
            const banner = warningBanner(locale, w);
            return (
              <WarningBanner
                key={`${w.id}-${w.id === "W05" ? w.agent_id : w.id === "W02" || w.id === "W08" ? w.address_id : ""}`}
                {...(w.id === "W01" ? { className: styles.noticeBanner! } : {})}
                message={banner.message}
                action={
                  <div className={styles.bannerActions}>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => navigate(banner.to)}
                    >
                      {banner.action}
                    </Button>
                    {w.id === "W01" && (
                      <button
                        className={styles.dismiss}
                        type="button"
                        aria-label={t(locale, "notifications.hide")}
                        onClick={() => setNoticeHidden(true)}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                }
              />
            );
          })}
        </div>
      )}

      <main
        className={cx(styles.main, activeNav === "home" && styles.mainHome)}
      >
        {children}
      </main>

      <nav className={styles.mobileTabs} aria-label="Mobile navigation">
        {/* One highlight slides between the tabs instead of each tab painting
            its own background, so moving between screens animates. */}
        <span
          aria-hidden="true"
          className={cx(styles.mobileThumb, MOBILE_THUMB_POSITION[activeNav])}
        />
        {MOBILE_TABS.map((tab) => {
          const active = activeNav === tab.nav;
          const Icon = tab.icon;
          return (
            <button
              key={tab.nav}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => navigate(tab.to)}
              className={cx(styles.mobileTab, active && styles.mobileTabActive)}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t(locale, tab.labelKey)}</span>
              {tab.nav === "home" && <CountBadge count={pendingCount} />}
              {tab.nav === "mail" && <CountBadge count={quarantinedCount} />}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
