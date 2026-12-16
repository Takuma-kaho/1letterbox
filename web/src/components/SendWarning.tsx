import type { ApprovalItem } from "../../../src/shared/screen-api";
import { msg } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import { WarningBanner } from "./WarningBanner";

export function SendWarning({ current }: { current: ApprovalItem }) {
  const { locale, navigate } = useApp();
  return (
    <>
      {" "}
      {current.send_blocked === "E10" && (
        <div>
          {current.send_usage && (
            <span>
              {current.send_usage.used} / {current.send_usage.limit} ·{" "}
            </span>
          )}
          <button onClick={() => navigate("/settings?tab=plan")}>
            {locale === "ja" ? "プランを確認" : "View plan"}
          </button>
        </div>
      )}
      {current.send_blocked && (
        <WarningBanner
          emphasis="strong"
          message={msg(locale, current.send_blocked)}
        />
      )}
    </>
  );
}
