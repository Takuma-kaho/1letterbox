// Top-level application frame: PC slim top bar, mobile compact header + 3-tab
// bottom bar, global W05 warning strip, and Cmd/Ctrl+K search trigger.
// See docs/04_design/01_external/11_ui_design.md「3. ナビゲーションと共通の枠」
import { Home, Mail, Search, Settings } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Button } from "../components/Button";
import { CountBadge } from "../components/CountBadge";
import { cx } from "../components/cx";
import { WarningBanner } from "../components/WarningBanner";
import { msg, t } from "../lib/i18n";
import { useApp } from "./AppContext";
import styles from "./AppShell.module.css";

export type ActiveNav = "home" | "mail" | "settings";

export type AppShellProps = {
  activeNav: ActiveNav;
  onOpenSearch: () => void;
  children: ReactNode;
};

export function AppShell({ activeNav, onOpenSearch, children }: AppShellProps) {
  const { locale, navigate, summary } = useApp();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenSearch]);

  const pendingCount = summary?.pending_approval_count ?? 0;
  const quarantinedCount = summary?.quarantined_count ?? 0;
  const warnings = summary?.warnings ?? [];

  return (
    <div className={styles.shell}>
      <header className={styles.topBar}>
        <div className={styles.left}>
          <button
            type="button"
            className={styles.logo}
            onClick={() => navigate("/")}
          >
            1LetterBox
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
          <button
            type="button"
            aria-label={t(locale, "nav.settings")}
            onClick={() => navigate("/settings")}
            className={cx(
              styles.iconBtn,
              styles.pcOnly,
              activeNav === "settings" && styles.navActive,
            )}
          >
            <Settings size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </header>

      {warnings.length > 0 && (
        <div className={styles.warnings}>
          {warnings.map((w) => (
            <WarningBanner
              key={w.agent_id}
              message={msg(locale, w.id, { agent: w.agent_name })}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => navigate(`/agents/${w.agent_id}`)}
                >
                  {t(locale, "common.review")}
                </Button>
              }
            />
          ))}
        </div>
      )}

      <main className={styles.main}>{children}</main>

      <nav className={styles.mobileTabs} aria-label="Mobile navigation">
        <button
          type="button"
          onClick={() => navigate("/")}
          className={cx(
            styles.mobileTab,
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
            styles.mobileTab,
            activeNav === "mail" && styles.navActive,
          )}
        >
          <Mail size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{t(locale, "nav.mail")}</span>
          <CountBadge count={quarantinedCount} />
        </button>
        <button
          type="button"
          onClick={() => navigate("/settings")}
          className={cx(
            styles.mobileTab,
            activeNav === "settings" && styles.navActive,
          )}
        >
          <Settings size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{t(locale, "nav.settings")}</span>
        </button>
      </nav>
    </div>
  );
}
