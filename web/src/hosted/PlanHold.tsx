import { useState } from "react";
import { z } from "zod";
import { useApp } from "../shell/AppContext";
import { Button } from "../components/Button";
import { request } from "./client";
export function PlanHold({
  id,
  plan,
  refresh,
}: {
  id: string;
  plan: "free" | "paid";
  refresh?: () => Promise<unknown>;
}) {
  const { locale, navigate, refreshSummary } = useApp(),
    ja = locale === "ja";
  const [busy, setBusy] = useState(false),
    [failed, fail] = useState(false);
  async function resume() {
    setBusy(true);
    fail(false);
    try {
      await request(
        z.object({ plan: z.enum(["month", "year"]) }),
        "/api/account",
        { resume: id },
      );
      await Promise.all([refreshSummary(), refresh?.()]);
    } catch {
      fail(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <span>
      {ja ? "プラン上限で停止" : "Paused by plan"}{" "}
      <Button
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() =>
          plan === "free" ? navigate("/settings?tab=plan") : void resume()
        }
      >
        {plan === "free"
          ? ja
            ? "プランを確認"
            : "View plan"
          : ja
            ? "再開する"
            : "Resume"}
      </Button>
      {failed && (
        <span role="alert">
          {ja ? "再開できませんでした" : "Could not resume"}
        </span>
      )}
    </span>
  );
}
