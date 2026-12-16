import { z } from "zod";
import { hosted, request } from "../hosted/client";
// The data management section of Settings: export everything to one file
// encrypted with a password, and, in the danger zone at the bottom, delete
// everything (C13, self-hosted only). The password is not kept anywhere.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」
import { Download, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { EXPORT_PASSWORD_MIN_LENGTH } from "../../../src/shared/config";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { saveFile } from "../lib/api";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./DataSection.module.css";

/** Go to the login page. A full page load: it is served by the Worker. */
function goToLogin(): void {
  window.location.assign("/login");
}

const Expiring = z.object({
  expiry: z.object({ count: z.number(), first: z.number().nullable() }),
  limits: z.object({ retention_days: z.number() }),
});
function ExpiryNotice({ ja }: { ja: boolean }) {
  const [state, load] = useState<z.infer<typeof Expiring> | null>();
  useEffect(() => {
    void request(Expiring, "/api/account")
      .then(load)
      .catch(() => load(null));
  }, []);
  if (state === undefined) return null;
  if (!state)
    return (
      <p role="alert">
        {ja
          ? "削除予定を取得できませんでした。"
          : "Could not load deletion dates."}
      </p>
    );
  const {
    expiry: { first, count },
    limits: { retention_days: days },
  } = state;
  const date =
    first === null
      ? ""
      : new Date(first).toLocaleString(ja ? "ja-JP" : "en-US");
  return (
    <section className={styles.group}>
      <h3 className={styles.groupHeading}>
        {ja ? `メールの保存期間 ${days}日` : `Email retention · ${days} days`}
      </h3>
      <p className={styles.note}>
        {first === null
          ? ja
            ? "今後7日間に削除予定のメールはありません。"
            : "No emails expire in the next 7 days."
          : ja
            ? `今後7日間に${count}通が削除されます。最初の削除予定は${date}です。必要なメールは事前に書き出してください。`
            : `${count} emails expire in the next 7 days. The first expires on ${date}. Export any mail you need before then.`}
      </p>
    </section>
  );
}

export function DataSection({
  onSave = saveFile,
  onDeleted = goToLogin,
}: {
  onSave?: (blob: Blob, name: string) => void;
  onDeleted?: () => void;
} = {}) {
  const { locale, api, showToast } = useApp();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleExport(event: FormEvent) {
    event.preventDefault();
    if (password.length < EXPORT_PASSWORD_MIN_LENGTH) {
      setFieldError(
        t(locale, "data.passwordTooShort", { min: EXPORT_PASSWORD_MIN_LENGTH }),
      );
      return;
    }
    if (password !== again) {
      setFieldError(t(locale, "data.passwordMismatch"));
      return;
    }
    if (api.exportData === undefined) {
      setError(true);
      return;
    }
    setExporting(true);
    setError(false);
    const outcome = await api.exportData({ password });
    setExporting(false);
    if (outcome.kind !== "file") {
      setError(true);
      return;
    }
    onSave(outcome.blob, outcome.name);
    setPassword("");
    setAgain("");
    showToast({ message: t(locale, "data.exported") });
  }

  async function handleDelete() {
    setDeleting(true);
    const outcome = await api.call("delete_all_data", {});
    setDeleting(false);
    setConfirmDelete(false);
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    onDeleted();
  }

  return (
    <div className={styles.section}>
      {hosted() && <ExpiryNotice ja={locale === "ja"} />}
      {error && <ErrorMessage message={msg(locale, "E02")} />}
      <section className={styles.group}>
        <h3 className={styles.groupHeading}>{t(locale, "data.export")}</h3>
        <form
          className={styles.card}
          onSubmit={(event) => void handleExport(event)}
        >
          <p className={styles.note}>{t(locale, "data.exportNote")}</p>
          <div className={styles.inputGrid}>
            <Input
              type="password"
              label={t(locale, "data.password")}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldError(null);
              }}
            />
            <Input
              type="password"
              label={t(locale, "data.passwordAgain")}
              value={again}
              onChange={(e) => {
                setAgain(e.target.value);
                setFieldError(null);
              }}
              {...(fieldError === null ? {} : { error: fieldError })}
            />
          </div>
          <p className={styles.hint}>{t(locale, "data.passwordWarning")}</p>
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              icon={<Download size={14} strokeWidth={1.75} />}
              isLoading={exporting}
            >
              {t(locale, "data.exportButton")}
            </Button>
          </div>
        </form>
      </section>
      {!hosted() && (
        <section className={styles.group}>
          <h3 className={styles.dangerHeading}>
            {t(locale, "data.dangerZone")}
          </h3>
          <div className={styles.dangerCard}>
            <div className={styles.dangerCopy}>
              <div className={styles.dangerTitle}>
                {t(locale, "data.deleteAll")}
              </div>
              <p className={styles.dangerNote}>
                {t(locale, "data.deleteAllNote")}
              </p>
            </div>
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={14} strokeWidth={1.75} />}
              onClick={() => setConfirmDelete(true)}
            >
              {t(locale, "data.deleteAll")}
            </Button>
          </div>
        </section>
      )}{" "}
      <ConfirmPopup
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void handleDelete()}
        title={t(locale, "data.deleteAll")}
        message={msg(locale, "C13")}
        confirmLabel={msg(locale, "C13", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
        tone="danger"
        isLoading={deleting}
      />
    </div>
  );
}
