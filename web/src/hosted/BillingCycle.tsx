import { SegmentedControl } from "../components/SegmentedControl";
import { t, type Locale } from "../lib/i18n";

export function BillingCycle({
  locale,
  annual,
  onChange,
}: {
  locale: Locale;
  annual: boolean;
  onChange: (annual: boolean) => void;
}) {
  return (
    <SegmentedControl
      ariaLabel={t(locale, "hostedPlan.interval")}
      variant="rect"
      size="sm"
      options={[
        { value: "month", label: t(locale, "hostedPlan.month") },
        { value: "year", label: t(locale, "hostedPlan.year") },
      ]}
      value={annual ? "year" : "month"}
      onChange={(v) => onChange(v === "year")}
    />
  );
}
