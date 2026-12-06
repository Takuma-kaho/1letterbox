// The data management section of Settings: export everything to one file
// encrypted with a password, and, in the danger zone at the bottom, delete
// everything (C13, self-hosted only). The password is not kept anywhere.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」 and
// docs/04_design/01_external/01_screen_layout.md「S07 設定（S06 メール連携・S08 通知・S09 履歴を統合）」
import { Download, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { EXPORT_PASSWORD_MIN_LENGTH } from "../../../src/shared/config";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { Text } from "../components/Text";
import { saveFile } from "../lib/api";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./DataSection.module.css";

/** Go to the login page. A full page load: it is served by the Worker. */
function goToLogin(): void {
  window.location.assign("/login");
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
    <section className={styles.section}>
      {error && <ErrorMessage message={msg(locale, "E02")} />}
      <form
        className={styles.block}
        onSubmit={(event) => void handleExport(event)}
      >
        <Text variant="sectionTitle">{t(locale, "data.export")}</Text>
        <Text variant="secondary" tone="secondary">
          {t(locale, "data.exportNote")}
        </Text>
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
        <Text variant="secondary" tone="secondary">
          {t(locale, "data.passwordWarning")}
        </Text>
        <Button
          type="submit"
          variant="primary"
          icon={<Download size={16} strokeWidth={1.75} />}
          isLoading={exporting}
        >
          {t(locale, "data.exportButton")}
        </Button>
      </form>
      <div className={styles.danger}>
        <Text variant="sectionTitle">{t(locale, "data.dangerZone")}</Text>
        <Text variant="secondary" tone="secondary">
          {t(locale, "data.deleteAllNote")}
        </Text>
        <Button
          variant="danger"
          icon={<Trash2 size={16} strokeWidth={1.75} />}
          onClick={() => setConfirmDelete(true)}
        >
          {t(locale, "data.deleteAll")}
        </Button>
      </div>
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
    </section>
  );
}
