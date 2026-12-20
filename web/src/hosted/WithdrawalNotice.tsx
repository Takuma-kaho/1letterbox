import { useEffect, useState } from "react";
import { t, type Locale } from "../lib/i18n";

export function WithdrawalNotice({
  locale,
  notify,
}: {
  locale: Locale;
  notify?: (message: { message: string }) => void;
}) {
  const [withdrawn, setWithdrawn] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem("withdrawn") === "1") {
        sessionStorage.removeItem("withdrawn");
        if (notify) notify({ message: t(locale, "hostedAccount.withdrawn") });
        else setWithdrawn(true);
      }
    } catch {
      /* Storage is optional. */
    }
  }, [locale, notify]);
  return withdrawn ? (
    <p role="status">{t(locale, "hostedAccount.withdrawn")}</p>
  ) : null;
}
