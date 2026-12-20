import { SegmentedControl } from "../components/SegmentedControl";
import { t } from "../lib/i18n";

export function BillingCycle({
  ja,
  annual,
  onChange,
}: {
  ja: boolean;
  annual: boolean;
  onChange: (annual: boolean) => void;
}) {
  const locale = ja ? "ja" : "en";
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
