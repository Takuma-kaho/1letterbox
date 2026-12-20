import { hosted } from "../hosted/client";
// The general section of Settings: language, mail retention period, and the
// version and its update, styled in hairline-grouped cards using the shared Select
// dropdown component (matching MailScreen).
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（固定高さ2ペインポップアップ：アカウント・一般・データ管理＋S06・S08・S09を統合）」
import { useState } from "react";
import { RETENTION_DAY_CHOICES } from "../../../src/shared/config";
import { LOCALES } from "../../../src/shared/i18n";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { Select } from "../components/Select";
import { cx } from "../components/cx";
import { makeRequestKey } from "../lib/api";
import { codeLabel, msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import { UpdateCard } from "./UpdateCard";
import styles from "./GeneralSection.module.css";

type Retention = (typeof RETENTION_DAY_CHOICES)[number] | "forever";

const RETENTION_CHOICES: readonly Retention[] = [
  ...RETENTION_DAY_CHOICES,
  "forever",
];

function retentionOf(days: number | null): Retention | null {
  if (days === null) return "forever";
  return RETENTION_DAY_CHOICES.find((d) => d === days) ?? null;
}

/** Days as a number to compare, keeping forever the longest. */
function lengthOf(choice: Retention): number {
  return choice === "forever" ? Number.POSITIVE_INFINITY : choice;
}

export function GeneralSection() {
  const { locale, api, summary, refreshSummary, showToast } = useApp();
  const [error, setError] = useState(false);
  const [pendingRetention, setPendingRetention] = useState<Retention | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  async function changeLocale(value: string) {
    const next = LOCALES.find((l) => l === value);
    if (next === undefined || next === locale) return;
    const outcome = await api.call("change_locale", { locale: next });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    await refreshSummary();
  }

  async function saveRetention(days: Retention) {
    setBusy(true);
    const outcome = await api.call("change_retention", {
      days,
      request_key: makeRequestKey(),
    });
    setBusy(false);
    setPendingRetention(null);
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    showToast({ message: msg(locale, "I05") });
    await refreshSummary();
  }

  function chooseRetention(value: string) {
    const next = RETENTION_CHOICES.find((c) => String(c) === value);
    const current = retentionOf(summary?.retention_days ?? null);
    if (next === undefined || next === current) return;
    // A shorter period deletes mail at once, so it asks first (C06).
    if (current !== null && lengthOf(next) < lengthOf(current)) {
      setPendingRetention(next);
      return;
    }
    void saveRetention(next);
  }

  const retention = retentionOf(summary?.retention_days ?? null);

  return (
    <div className={styles.section}>
      {error && <ErrorMessage message={msg(locale, "E02")} />}
      {!hosted() && (
        <section className={styles.group}>
          <h3 className={styles.groupHeading}>
            {t(locale, "general.instanceStatus")}
          </h3>
          <div className={styles.card}>
            <UpdateCard>
              <div className={cx(styles.settingRow, styles.rowDivider)}>
                <div className={styles.settingCopy}>
                  <h3 className={styles.rowTitle}>
                    {t(locale, "general.retention")}
                  </h3>
                  <p className={styles.rowDesc}>
                    {t(locale, "general.retentionNote")}
                  </p>
                </div>
                <div className={styles.selectWrap}>
                  <Select
                    ariaLabel={t(locale, "general.retention")}
                    value={retention === null ? "" : String(retention)}
                    options={RETENTION_CHOICES.map((c) => ({
                      value: String(c),
                      label: t(locale, `general.retention.${c}`),
                    }))}
                    onChange={chooseRetention}
                    disabled={summary === null || busy}
                  />
                </div>
              </div>
            </UpdateCard>
          </div>
        </section>
      )}
      <section className={styles.group}>
        <div className={styles.groupLabel}>
          {t(locale, "settings.section.general")}
        </div>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <h3 className={styles.rowTitle}>
                {t(locale, "general.language")}
              </h3>
            </div>
            <div className={styles.selectWrap}>
              <Select
                ariaLabel={t(locale, "general.language")}
                value={locale}
                options={LOCALES.map((l) => ({
                  value: l,
                  label: codeLabel(locale, "locale", l),
                }))}
                onChange={(value) => void changeLocale(value)}
              />
            </div>
          </div>
        </div>
      </section>
      <ConfirmPopup
        open={pendingRetention !== null}
        onClose={() => setPendingRetention(null)}
        onConfirm={() => {
          if (pendingRetention !== null) void saveRetention(pendingRetention);
        }}
        title={t(locale, "general.retention")}
        message={msg(locale, "C06")}
        confirmLabel={msg(locale, "C06", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
        tone="danger"
        isLoading={busy}
      />
    </div>
  );
}
