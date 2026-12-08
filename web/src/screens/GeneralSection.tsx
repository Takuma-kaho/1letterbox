// The general section of Settings: language, mail retention period, and active
// sign-in sessions, styled in hairline-grouped cards using the shared Select
// dropdown component (matching MailScreen).
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」
import {
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  LogOut,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { RETENTION_DAY_CHOICES } from "../../../src/shared/config";
import { LOCALES } from "../../../src/shared/i18n";
import type { ScreenOutput } from "../../../src/shared/screen-api";
import { APP_VERSION } from "../../../src/shared/version";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { Select } from "../components/Select";
import { StatusTag } from "../components/StatusTag";
import { cx } from "../components/cx";
import { makeRequestKey } from "../lib/api";
import { deviceLabel } from "../lib/device";
import { codeLabel, msg, t } from "../lib/i18n";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./GeneralSection.module.css";

type Retention = (typeof RETENTION_DAY_CHOICES)[number] | "forever";
type Session = ScreenOutput<"list_sessions">["sessions"][number];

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

/** Go to the login page. A full page load: it is served by the Worker. */
function goToLogin(): void {
  window.location.assign("/login");
}

export function GeneralSection({
  onSignedOut = goToLogin,
}: {
  onSignedOut?: () => void;
} = {}) {
  const { locale, api, summary, refreshSummary, showToast } = useApp();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState(false);
  const [pendingRetention, setPendingRetention] = useState<Retention | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [showUpdateGuide, setShowUpdateGuide] = useState(false);

  const loadSessions = useCallback(async () => {
    const outcome = await api.call("list_sessions", {});
    if (outcome.kind !== "result" || outcome.result.data === undefined) {
      setError(true);
      return;
    }
    setSessions(outcome.result.data.sessions);
  }, [api]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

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

  async function revoke(session: Session) {
    const outcome = await api.call("revoke_session", {
      session_id: session.session_id,
    });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    if (session.current) {
      onSignedOut();
      return;
    }
    await loadSessions();
  }

  const retention = retentionOf(summary?.retention_days ?? null);
  const currentVersion = summary?.app_version ?? APP_VERSION;
  const updateAvailable = summary?.update_available ?? null;

  return (
    <div className={styles.section}>
      {error && <ErrorMessage message={msg(locale, "E02")} />}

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
        </div>
      </section>

      <section className={styles.group}>
        <h3 className={styles.groupHeading}>{t(locale, "general.sessions")}</h3>
        <div className={styles.card}>
          {sessions?.map((session, index) => (
            <div
              key={session.session_id}
              className={cx(styles.sessionRow, index > 0 && styles.rowDivider)}
            >
              <div className={styles.sessionText}>
                <div className={styles.deviceLine}>
                  <span className={styles.device}>
                    {deviceLabel(session.device_name)}
                  </span>
                  {session.current && (
                    <StatusTag
                      pill
                      tone="accent"
                      icon={<CheckCircle2 size={12} strokeWidth={1.75} />}
                      label={t(locale, "general.thisDevice")}
                    />
                  )}
                </div>
                <span className={styles.lastUsed}>
                  {t(locale, "general.lastUsed", {
                    at: formatDateTime(session.last_used_at),
                  })}
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon={<LogOut size={14} strokeWidth={1.75} />}
                onClick={() => void revoke(session)}
              >
                {t(locale, "general.signOut")}
              </Button>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.group}>
        <h3 className={styles.groupHeading}>{t(locale, "general.version")}</h3>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <div className={styles.versionLine}>
                <span className={styles.versionValue}>v{currentVersion}</span>
                {updateAvailable !== null ? (
                  <StatusTag
                    pill
                    tone="accent"
                    icon={<ArrowUpCircle size={12} strokeWidth={1.75} />}
                    label={`v${updateAvailable.latest_version}`}
                  />
                ) : (
                  <span className={styles.upToDate}>
                    {t(locale, "general.upToDate")}
                  </span>
                )}
              </div>
              {updateAvailable !== null && (
                <p className={styles.rowDesc}>{msg(locale, "I07")}</p>
              )}
            </div>
            {updateAvailable !== null && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowUpdateGuide((open) => !open)}
              >
                {msg(locale, "I07", undefined, "action")}
              </Button>
            )}
          </div>

          {updateAvailable !== null && showUpdateGuide && (
            <div className={cx(styles.updateGuide, styles.rowDivider)}>
              <p className={styles.guideTitle}>
                {t(locale, "general.updateStepsTitle")}
              </p>
              <ol className={styles.guideSteps}>
                <li>{t(locale, "general.updateStep1")}</li>
                <li>{t(locale, "general.updateStep2")}</li>
              </ol>
              <a
                href={updateAvailable.release_url}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.releaseLink}
              >
                <span>{t(locale, "general.viewRelease")}</span>
                <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
              </a>
            </div>
          )}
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
