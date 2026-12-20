import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { request } from "./client";
import { Download } from "lucide-react";
import { Button } from "../components/Button";
import { t as text } from "../lib/i18n";
import general from "../screens/GeneralSection.module.css";
import { GoogleIcon, GitHubIcon } from "./ProviderIcons";
import styles from "./Subscription.module.css";

export function Withdrawal({
  ja,
  provider,
  navigate,
}: {
  ja: boolean;
  provider: "google" | "github";
  navigate: (path: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmed, check] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState(false);
  const t = (jp: string, en: string) => (ja ? jp : en);
  const name = provider === "google" ? "Google" : "GitHub";
  useEffect(() => {
    if (
      new URLSearchParams(window.location.search).get("withdraw") === "confirm"
    )
      dialog.current?.showModal();
  }, []);
  async function submit(final: boolean) {
    if (busy || (final && !confirmed)) return;
    setBusy(true);
    fail(false);
    try {
      const result = await request(
        z.object({ url: z.string() }),
        final ? "/auth/withdraw" : "/auth/withdraw/start",
        final ? { confirmed: true } : provider,
      );
      if (final) {
        try {
          sessionStorage.setItem("withdrawn", "1");
        } catch {
          /* Storage is optional. */
        }
        window.location.replace(result.url);
        return;
      }
      window.location.assign(result.url);
    } catch {
      setBusy(false);
      fail(true);
    }
  }
  const problem = error && (
    <p role="alert">
      {t(
        "退会が完了しませんでした。本人確認からやり直してください。",
        "Account deletion failed. Verify your identity again.",
      )}
    </p>
  );
  return (
    <>
      <section className={general.group}>
        <h3 className={general.groupHeading}>{t("退会", "Delete account")}</h3>
        <div className={general.card}>
          <div className={general.settingRow}>
            <div className={general.settingCopy}>
              <h3 className={general.rowTitle}>
                {t("データを書き出す", "Export data")}
              </h3>
              <p className={general.rowDesc}>
                {text(ja ? "ja" : "en", "hostedPlan.exportHint")}
              </p>
            </div>
            <Button
              size="sm"
              icon={<Download size={14} />}
              onClick={() => navigate("/settings?tab=data")}
            >
              {text(ja ? "ja" : "en", "hostedPlan.export")}
            </Button>
          </div>
          <div className={styles.divided}>
            <div className={general.settingCopy}>
              <h3 className={general.rowTitle}>
                {text(ja ? "ja" : "en", "hostedPlan.delete")}
              </h3>
              <p className={general.rowDesc}>
                {t(
                  "退会するとメールと設定が削除され、アドレスは再利用できません。",
                  "Deletion removes your mail and settings permanently. Addresses cannot be reused.",
                )}
              </p>
            </div>
            <Button
              size="sm"
              className={styles.verify ?? ""}
              icon={provider === "google" ? <GoogleIcon /> : <GitHubIcon />}
              disabled={busy}
              onClick={() => void submit(false)}
            >
              {t(name + "で本人確認", "Verify with " + name)}
            </Button>
          </div>
        </div>
      </section>
      {problem}
      <dialog
        className={styles.dialog}
        ref={dialog}
        onClose={() => {
          check(false);
          navigate("/settings?tab=account");
        }}
      >
        <h2>{t("退会しますか？", "Delete your account?")}</h2>
        <p>
          {t(
            "すべての端末とエージェントの接続を解除し、メール、添付ファイル、設定を削除します。",
            "All devices and agents will be disconnected. Mail, attachments and settings will be deleted.",
          )}
        </p>
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => check(e.target.checked)}
          />
          {t(
            "削除後は元に戻せないことを確認しました。",
            "I understand this cannot be undone.",
          )}
        </label>
        {problem}
        <footer>
          <button disabled={busy} onClick={() => dialog.current?.close()}>
            {t("キャンセル", "Cancel")}
          </button>
          <button
            className={styles.danger}
            disabled={busy || !confirmed}
            onClick={() => void submit(true)}
          >
            {t("退会して削除", "Delete account")}
          </button>
        </footer>
      </dialog>
    </>
  );
}
