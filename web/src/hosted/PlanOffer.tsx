import { planRate, usd } from "./prices";
import { useState } from "react";
import { Check, Sparkles } from "lucide-react";
import type { Plan } from "../../../src/shared/contract";
import { t, type Locale } from "../lib/i18n";
import { BillingCycle } from "./BillingCycle";
import offer from "./PlanOffer.module.css";
import styles from "./Join.module.css";

export function PlanOffer({
  locale,
  busy,
  available,
  test,
  submit,
  back,
  changing = false,
}: {
  locale: Locale;
  busy: boolean;
  available: boolean;
  test?: boolean | undefined;
  submit: (plan: Plan) => void;
  back: () => void;
  changing?: boolean;
}) {
  const [annual, setAnnual] = useState(false);
  return (
    <>
      <h1>{t(locale, "hostedAccount.choose")}</h1>
      <div className={styles.toggle}>
        <BillingCycle locale={locale} annual={annual} onChange={setAnnual} />
      </div>
      <div className={styles.columns}>
        {[false, true].map((paid) => (
          <div key={String(paid)} className={paid ? offer.offer : styles.free}>
            <strong>
              {paid && <Sparkles aria-hidden="true" size={16} />}
              {paid ? "Standard" : "Free"}
            </strong>
            <h2>{paid ? planRate(locale, annual) : usd(locale, 0)}</h2>
            {(paid
              ? [
                  t(locale, "hostedAccount.unlimitedAgents"),
                  t(locale, "hostedAccount.addresses"),
                  t(locale, "hostedAccount.standardSends"),
                  t(locale, "hostedPlan.retention", { days: 365 }),
                  t(locale, "hostedAccount.multipleGmail"),
                ]
              : [
                  t(locale, "hostedAccount.agents"),
                  t(locale, "hostedAccount.addressLimit"),
                  t(locale, "hostedAccount.freeSends"),
                  t(locale, "hostedPlan.retention", { days: 30 }),
                  t(locale, "hostedAccount.oneGmail"),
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
                  : t(locale, "hostedAccount.current")
                : paid
                  ? available
                    ? test
                      ? t(locale, "hostedAccount.simulation")
                      : t(locale, "hostedPlan.checkout")
                    : t(locale, "hostedAccount.soon")
                  : t(locale, "hostedAccount.startFree")}
            </button>
          </div>
        ))}
      </div>
      <button disabled={busy} onClick={back}>
        {t(locale, "account.back")}
      </button>
    </>
  );
}
