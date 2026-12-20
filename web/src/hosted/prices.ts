import { t, type Locale } from "../lib/i18n";

// Billing amounts are always in US cents, including historic invoices.
export function usd(locale: Locale, cents: number) {
  const digits = cents % 100 ? 2 : 0;
  const format = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return format
    .formatToParts(cents / 100)
    .map((part) =>
      part.type === "currency" && part.value === "$" ? "US$" : part.value,
    )
    .join("");
}
export function planPrice(locale: Locale, annual: boolean) {
  return usd(locale, annual ? 7000 : 700);
}
export function planRate(locale: Locale, annual: boolean) {
  return (
    planPrice(locale, annual) +
    " " +
    t(locale, annual ? "hostedPlan.perYear" : "hostedPlan.perMonth")
  );
}
