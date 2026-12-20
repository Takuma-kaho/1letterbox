import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ReceiptText,
} from "lucide-react";
import { PaymentSummary } from "../../../src/shared/contract";
import { Button } from "../components/Button";
import { t } from "../lib/i18n";
import general from "../screens/GeneralSection.module.css";
import { request } from "./client";
import styles from "./Subscription.module.css";

function usd(cents: number) {
  return "US$" + (cents / 100).toFixed(cents % 100 ? 2 : 0);
}

export function Payments({
  ja,
  free,
  busy,
  portal,
  recovery,
}: {
  ja: boolean;
  free: boolean;
  busy: boolean;
  portal: () => void;
  recovery: boolean;
}) {
  const [details, setDetails] = useState<PaymentSummary | null>();
  const [expanded, setExpanded] = useState(false);
  const locale = ja ? "ja" : "en";
  const copy = (key: string) => t(locale, "hostedPlan." + key);
  useEffect(() => {
    let active = true;
    void request(PaymentSummary, "/api/account", {
      details: true,
      history: true,
    })
      .then((data) => {
        if (active) setDetails(data);
      })
      .catch(() => {
        if (active) setDetails(null);
      });
    return () => {
      active = false;
    };
  }, []);
  const card = details?.card;
  const invoices = details?.invoices;
  const last = invoices?.[0];
  const loading = details === undefined;
  const [all, showAll] = useState(false);
  if (free && !recovery && (loading || invoices?.length === 0)) return null;
  const tr = (jp: string, en: string) => (ja ? jp : en);
  const day = (at: number) =>
    new Date(at).toLocaleDateString(ja ? "ja-JP" : "en-US", {
      dateStyle: "long",
    });
  const brand =
    card?.brand === "mastercard"
      ? "Mastercard"
      : card?.brand === "visa"
        ? "Visa"
        : card?.brand.toUpperCase();
  return (
    <section className={general.group}>
      <h3 className={general.groupHeading}>{copy("payments")}</h3>
      <div className={general.card}>
        {(!free || recovery) && (
          <div className={styles.paymentRow}>
            <span className={styles.icon} aria-hidden="true">
              {card?.brand === "visa" ? <i>VISA</i> : <CreditCard size={17} />}
            </span>
            <div className={styles.paymentCopy}>
              <b>{card ? brand + "　•••• " + card.last4 : copy("method")}</b>
              <p>
                {card
                  ? copy("expires") +
                    "　" +
                    String(card.month).padStart(2, "0") +
                    " / " +
                    String(card.year).slice(-2)
                  : copy(loading ? "checking" : "viaPortal")}
              </p>
            </div>
            <Button size="sm" disabled={busy} onClick={portal}>
              {copy(recovery ? "manage" : "editCard")}
              <ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          </div>
        )}
        <div className={styles.paymentRow}>
          <span className={styles.icon}>
            <ReceiptText size={17} aria-hidden="true" />
          </span>
          <div className={styles.paymentCopy}>
            <b>{copy("history")}</b>
            <p>
              {expanded && invoices
                ? tr(
                    "直近" + invoices.length + "件の支払い",
                    "Recent payments (" + invoices.length + ")",
                  )
                : last
                  ? copy("previous") +
                    "　" +
                    day(last.at) +
                    "　" +
                    usd(last.cents)
                  : copy(
                      loading
                        ? "checking"
                        : !invoices
                          ? "viaPortal"
                          : "emptyHistory",
                    )}
            </p>
          </div>
          {last ? (
            <button
              className={styles.historyToggle}
              aria-expanded={expanded}
              onClick={() => {
                showAll(false);
                setExpanded((v) => !v);
              }}
            >
              {copy(expanded ? "hide" : "show")}
              {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          ) : (
            <Button size="sm" disabled={busy} onClick={portal}>
              {copy("invoices")}
              <ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          )}
        </div>
        {expanded && last && invoices && (
          <div className={styles.history}>
            <div className={styles.labels}>
              <span>{tr("支払日", "Paid on")}</span>
              <span>{tr("プラン", "Plan")}</span>
              <span>{copy("method")}</span>
              <span>{tr("支払額", "Amount")}</span>
            </div>
            {invoices.slice(0, all ? 12 : 3).map((item, index) => (
              <div key={index} className={styles.invoice}>
                <span className={styles.when}>
                  {new Date(item.at).toLocaleDateString(
                    ja ? "ja-JP" : "en-US",
                    { year: "numeric", month: "2-digit", day: "2-digit" },
                  )}
                  <span className={styles.status}>{copy("paid")}</span>
                </span>
                <span className={styles.invoicePlan}>
                  {item.period ? "Standard · " + copy(item.period) : "—"}
                </span>
                <span className={styles.used}>
                  {item.card ? (
                    <>
                      {item.card.brand === "visa" ? (
                        <i>VISA</i>
                      ) : item.card.brand === "mastercard" ? (
                        <i
                          className={styles.mc}
                          role="img"
                          title="Mastercard"
                          aria-label="Mastercard"
                        />
                      ) : (
                        item.card.brand.toUpperCase()
                      )}
                      <span>•••• {item.card.last4}</span>
                    </>
                  ) : (
                    "—"
                  )}
                </span>
                <strong>{usd(item.cents)}</strong>
              </div>
            ))}
            <div className={styles.more}>
              {invoices.length > 3 && (
                <button onClick={() => showAll(!all)} aria-expanded={all}>
                  {all
                    ? tr("3件に戻す", "Show fewer")
                    : tr(
                        "残り" + (invoices.length - 3) + "件を表示",
                        "Show " + (invoices.length - 3) + " more",
                      )}
                  {all ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              )}
              <button disabled={busy} onClick={portal}>
                {tr(
                  "過去の請求書・領収書をStripeで見る",
                  "View invoices and receipts on Stripe",
                )}
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
