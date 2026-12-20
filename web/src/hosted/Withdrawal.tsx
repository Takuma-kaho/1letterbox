import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { request } from "./client";
import { Download } from "lucide-react";
import { Button } from "../components/Button";
import { t, type Locale } from "../lib/i18n";
import general from "../screens/GeneralSection.module.css";
import { GoogleIcon, GitHubIcon } from "./ProviderIcons";
import styles from "./Subscription.module.css";

export function Withdrawal({
  locale,
  provider,
  navigate,
}: {
  locale: Locale;
  provider: "google" | "github";
  navigate: (path: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmed, check] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState(false);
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
    <p role="alert">{t(locale, "hostedAccount.deleteError")}</p>
  );
  return (
    <>
      <section className={general.group}>
        <h3 className={general.groupHeading}>
          {t(locale, "hostedAccount.delete")}
        </h3>
        <div className={general.card}>
          <div className={general.settingRow}>
            <div className={general.settingCopy}>
              <h3 className={general.rowTitle}>
                {t(locale, "hostedAccount.exportData")}
              </h3>
              <p className={general.rowDesc}>
                {t(locale, "hostedPlan.exportHint")}
              </p>
            </div>
            <Button
              size="sm"
              icon={<Download size={14} />}
              onClick={() => navigate("/settings?tab=data")}
            >
              {t(locale, "hostedPlan.export")}
            </Button>
          </div>
          <div className={styles.divided}>
            <div className={general.settingCopy}>
              <h3 className={general.rowTitle}>
                {t(locale, "hostedPlan.delete")}
              </h3>
              <p className={general.rowDesc}>
                {t(locale, "hostedAccount.deleteHint")}
              </p>
            </div>
            <Button
              size="sm"
              className={styles.verify ?? ""}
              icon={provider === "google" ? <GoogleIcon /> : <GitHubIcon />}
              disabled={busy}
              onClick={() => void submit(false)}
            >
              {t(locale, "hostedAccount.verifyProvider", { provider: name })}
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
        <h2>{t(locale, "hostedAccount.confirmDelete")}</h2>
        <p>{t(locale, "hostedAccount.deleteWarning")}</p>
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => check(e.target.checked)}
          />
          {t(locale, "hostedAccount.irreversible")}
        </label>
        {problem}
        <footer>
          <button disabled={busy} onClick={() => dialog.current?.close()}>
            {t(locale, "common.cancel")}
          </button>
          <button
            className={styles.danger}
            disabled={busy || !confirmed}
            onClick={() => void submit(true)}
          >
            {t(locale, "hostedAccount.erase")}
          </button>
        </footer>
      </dialog>
    </>
  );
}
