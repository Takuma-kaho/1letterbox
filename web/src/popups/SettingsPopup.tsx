// S07 Settings popup: fixed-height 2-pane settings modal matching AgentDetailPopup
// (persistent top header, left section sidebar, right scrollable canvas with
// smooth pane fade transitions). Opens over the current screen on /settings,
// /connections, /notifications, or /logs.
// See docs/04_design/01_external/11_ui_design.md「4. ポップアップ（モーダル）の共通規範」
import {
  Bell,
  CreditCard,
  Database,
  History,
  Link2,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { ModalShell } from "../components/ModalShell";
import { cx } from "../components/cx";
import { t } from "../lib/i18n";
import { hosted } from "../hosted/client";
import { Subscription } from "../hosted/Subscription";
import { AccountSection } from "../screens/AccountSection";
import { ActivitySection } from "../screens/ActivitySection";
import { DataSection } from "../screens/DataSection";
import { GeneralSection } from "../screens/GeneralSection";
import { MailConnectionsSection } from "../screens/MailConnectionsSection";
import { NotificationsSection } from "../screens/NotificationsSection";
import { useApp } from "../shell/AppContext";
import styles from "./SettingsPopup.module.css";

export const SETTINGS_SECTIONS = [
  "account",
  ...(hosted() ? (["plan"] as const) : []),
  "general",
  "connections",
  "notifications",
  "activity",
  "data",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

function sectionOf(tab: string | undefined): SettingsSection {
  return SETTINGS_SECTIONS.find((s) => s === tab) ?? "account";
}

function sectionIcon(section: SettingsSection) {
  switch (section) {
    case "plan":
      return <CreditCard size={14} strokeWidth={1.75} />;
    case "account":
      return <UserRound size={14} strokeWidth={1.75} />;
    case "general":
      return <SlidersHorizontal size={14} strokeWidth={1.75} />;
    case "connections":
      return <Link2 size={14} strokeWidth={1.75} />;
    case "notifications":
      return <Bell size={14} strokeWidth={1.75} />;
    case "activity":
      return <History size={14} strokeWidth={1.75} />;
    case "data":
      return <Database size={14} strokeWidth={1.75} />;
  }
}

function ActiveMarker({ active }: { active: SettingsSection }) {
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = marker.current;
    const nav = node?.parentElement;
    const item = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!node || !nav || !item) return;
    function place() {
      if (!node || !item) return;
      node.style.transform =
        "translate(" + item.offsetLeft + "px," + item.offsetTop + "px)";
      node.style.width = item.offsetWidth + "px";
      node.style.height = item.offsetHeight + "px";
    }
    // Start at the selected tab, including when opening a deep link.
    const initial = !node.style.transform;
    if (initial) node.style.transition = "none";
    place();
    if (initial) {
      node.getBoundingClientRect();
      node.style.transition = "";
    }
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    for (const button of nav.querySelectorAll("button"))
      observer.observe(button);
    return () => observer.disconnect();
  }, [active]);
  return <span ref={marker} className={styles.marker} aria-hidden="true" />;
}

export type SettingsPopupProps = {
  open: boolean;
  tab?: string | undefined;
  initialAgentId?: string | undefined;
  onClose: () => void;
};

export function SettingsPopup({
  open,
  tab,
  initialAgentId,
  onClose,
}: SettingsPopupProps) {
  const { locale, navigate } = useApp();
  const titleId = useId();
  const active = sectionOf(tab);
  const items = SETTINGS_SECTIONS.map((id) => ({
    id,
    label:
      id === "plan"
        ? locale === "ja"
          ? "プラン・契約管理"
          : "Plan & billing"
        : t(locale, `settings.section.${id}`),
  }));
  const activeLabel =
    items.find((item) => item.id === active)?.label ??
    t(locale, "settings.section.general");

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="panel"
      ariaLabelledBy={titleId}
    >
      <header className={styles.header}>
        <div className={styles.headerTitleGroup}>
          <h2 id={titleId} className={styles.title}>
            {t(locale, "settings.title")}
          </h2>
          <span className={styles.headerSep} aria-hidden="true">
            ·
          </span>
          <span className={styles.headerSub}>{activeLabel}</span>
        </div>
        <button
          type="button"
          aria-label={t(locale, "common.close")}
          className={styles.closeBtn}
          onClick={onClose}
        >
          <X size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </header>

      <div className={styles.split}>
        <nav
          className={styles.sidebar}
          aria-label={t(locale, "settings.title")}
        >
          <ActiveMarker active={active} />
          {items.map((item) => {
            const isCurrent = item.id === active;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isCurrent ? "page" : undefined}
                className={cx(
                  styles.navItem,
                  isCurrent && styles.navItemActive,
                )}
                onClick={() => navigate(`/settings?tab=${item.id}`)}
              >
                <span
                  className={cx(
                    styles.navIcon,
                    isCurrent && styles.navIconActive,
                  )}
                  aria-hidden="true"
                >
                  {sectionIcon(item.id)}
                </span>
                <span className={styles.navLabel}>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <main className={styles.content}>
          <div key={active} className={styles.paneFade}>
            {active === "plan" ? (
              <Subscription ja={locale === "ja"} navigate={navigate} />
            ) : active === "account" ? (
              <AccountSection />
            ) : active === "general" ? (
              <GeneralSection />
            ) : active === "connections" ? (
              <MailConnectionsSection />
            ) : active === "notifications" ? (
              <NotificationsSection />
            ) : active === "activity" ? (
              <ActivitySection
                {...(initialAgentId !== undefined ? { initialAgentId } : {})}
              />
            ) : (
              <DataSection />
            )}
          </div>
        </main>
      </div>
    </ModalShell>
  );
}
