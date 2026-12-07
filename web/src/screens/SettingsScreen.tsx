// S07 Settings: a left sub-menu on PC and top tabs on phones, switching the
// five sections.
// See docs/04_design/01_external/01_screen_layout.md「S07 設定（S06 メール連携・S08 通知・S09 履歴を統合）」 and
// docs/04_design/01_external/11_ui_design.md「6. 主要画面のUI表現ルール」
import { Tabs } from "../components/Tabs";
import { Text } from "../components/Text";
import { t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import { ActivitySection } from "./ActivitySection";
import { DataSection } from "./DataSection";
import { GeneralSection } from "./GeneralSection";
import { MailConnectionsSection } from "./MailConnectionsSection";
import { NotificationsSection } from "./NotificationsSection";
import styles from "./SettingsScreen.module.css";

export const SETTINGS_SECTIONS = [
  "general",
  "connections",
  "notifications",
  "activity",
  "data",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

function sectionOf(tab: string | undefined): SettingsSection {
  return SETTINGS_SECTIONS.find((s) => s === tab) ?? "general";
}

export function SettingsScreen({
  tab,
  initialAgentId,
}: {
  tab?: string | undefined;
  initialAgentId?: string | undefined;
}) {
  const { locale, navigate } = useApp();
  const active = sectionOf(tab);
  const items = SETTINGS_SECTIONS.map((id) => ({
    id,
    label: t(locale, `settings.section.${id}`),
  }));

  return (
    <div className={styles.page}>
      <Text variant="pageTitle">{t(locale, "settings.title")}</Text>
      <div className={styles.layout}>
        <nav
          className={styles.sideMenu}
          aria-label={t(locale, "settings.title")}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.id === active ? "page" : undefined}
              className={
                item.id === active ? styles.sideActive : styles.sideItem
              }
              onClick={() => navigate(`/settings?tab=${item.id}`)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <Tabs
          className={styles.topTabs ?? ""}
          items={items}
          activeId={active}
          onChange={(id) => navigate(`/settings?tab=${id}`)}
          ariaLabel={t(locale, "settings.title")}
        />
        <div className={styles.content}>
          {active === "general" ? (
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
      </div>
    </div>
  );
}
