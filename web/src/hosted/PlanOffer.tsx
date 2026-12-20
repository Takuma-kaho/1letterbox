import { useState } from "react";
import { Check, Sparkles } from "lucide-react";
import type { Plan } from "../../../src/shared/contract";
import { t } from "../lib/i18n";
import { BillingCycle } from "./BillingCycle";
import offer from "./PlanOffer.module.css";
import styles from "./Join.module.css";

export function PlanOffer({
  ja,
  busy,
  available,
  test,
  submit,
  back,
  changing = false,
}: {
  ja: boolean;
  busy: boolean;
  available: boolean;
  test?: boolean | undefined;
  submit: (plan: Plan) => void;
  back: () => void;
  changing?: boolean;
}) {
  const [annual, setAnnual] = useState(false);
  const locale = ja ? "ja" : "en";
  const tr = (jp: string, en: string) => (ja ? jp : en);
  return (
    <>
      <h1>{tr("プランを選択", "Choose a plan")}</h1>
      <div className={styles.toggle}>
        <BillingCycle ja={ja} annual={annual} onChange={setAnnual} />
      </div>
      <div className={styles.columns}>
        {[false, true].map((paid) => (
          <div key={String(paid)} className={paid ? offer.offer : styles.free}>
            <strong>
              {paid && <Sparkles aria-hidden="true" size={16} />}
              {paid ? "Standard" : "Free"}
            </strong>
            <h2>
              {paid
                ? annual
                  ? tr("US$70 / 年", "US$70 / year")
                  : tr("US$7 / 月", "US$7 / month")
                : "US$0"}
            </h2>
            {(paid
              ? [
                  tr("エージェント数に上限なし", "Unlimited agents"),
                  tr("専用アドレスは1体50件まで", "50 addresses per agent"),
                  tr("月1,000通まで送信", "1,000 sends / month"),
                  tr("メール保存は最長1年", "365 days of mail"),
                  tr("Gmail を複数連携", "Multiple Gmail accounts"),
                ]
              : [
                  tr("エージェント2体まで", "2 agents"),
                  tr("専用アドレスは合計5件", "5 addresses total"),
                  tr("月100通まで送信", "100 sends / month"),
                  tr("メール保存は最長30日", "30 days of mail"),
                  tr("Gmail 連携は1件", "1 Gmail account"),
                ]
            ).map((item) => (
              <div className={styles.feature} key={item}>
                <Check size={14} />
                {item}
              </div>
            ))}
            <button
              className={paid ? offer.upgrade : styles.primary}
              disabled={busy || (paid && !available) || (changing && !paid)}
              onClick={() =>
                submit(paid ? (annual ? "year" : "month") : "free")
              }
            >
              {changing
                ? paid
                  ? t(locale, "hostedPlan.upgrade")
                  : tr("現在のプラン", "Current plan")
                : paid
                  ? available
                    ? test
                      ? tr("テストで開始（請求なし）", "Start trial simulation")
                      : t(locale, "hostedPlan.checkout")
                    : tr("準備中", "Coming soon")
                  : tr("無料ではじめる", "Start free")}
            </button>
          </div>
        ))}
      </div>
      <button disabled={busy} onClick={back}>
        {tr("戻る", "Back")}
      </button>
    </>
  );
}
