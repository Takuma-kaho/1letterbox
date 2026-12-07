// S04 Approval popup synced with /approvals/{id}, supporting prev/next paging,
// live 1-second countdown, W03 warning, and approve/reject actions.
// See docs/04_design/02_internal/04_screen_detail.md「3-4. S04 承認（ポップアップ）」
import { useEffect, useState } from "react";
import { systemClock, type Clock } from "../../../src/shared/clock";
import type { ApprovalItem } from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Popup } from "../components/Popup";
import { Switch } from "../components/Switch";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import { msg, t, type Locale } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./ApprovalPopup.module.css";

export type ApprovalPopupProps = {
  approvalId: string | undefined;
  onClose: () => void;
  clock?: Clock;
};

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
  return `${min}:${String(sec).padStart(2, "0")}`;
}

function formatRequestedAgo(locale: Locale, elapsedMs: number): string {
  const minutes = Math.floor(Math.max(0, elapsedMs) / 60_000);
  if (minutes < 1) return t(locale, "approvals.requestedJustNow");
  if (minutes < 60) {
    return t(locale, "approvals.requestedMinutesAgo", { count: minutes });
  }
  return t(locale, "approvals.requestedHoursAgo", {
    count: Math.floor(minutes / 60),
  });
}

export function ApprovalPopup({
  approvalId,
  onClose,
  clock = systemClock,
}: ApprovalPopupProps) {
  const { locale, api, navigate, refreshSummary, showToast } = useApp();
  const [approvals, setApprovals] = useState<readonly ApprovalItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [nowMs, setNowMs] = useState(() => clock.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowRecipients, setAllowRecipients] = useState(false);

  const open = approvalId !== undefined;

  useEffect(() => {
    if (!open) {
      setLoaded(false);
      return;
    }
    let cancelled = false;
    setError(null);
    void api.call("list_approvals", {}).then((outcome) => {
      if (cancelled) return;
      if (
        outcome.kind === "result" &&
        outcome.result.status === "ok" &&
        outcome.result.data !== undefined
      ) {
        setApprovals(outcome.result.data.approvals);
      }
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [open, approvalId, api]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNowMs(clock.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, clock]);

  const index = Math.max(
    0,
    approvals.findIndex((a) => a.approval_id === approvalId),
  );
  const current = approvals[index];
  const currentId = current?.approval_id;

  useEffect(() => {
    setAllowRecipients(false);
  }, [open, currentId]);

  if (!open) return null;
  const remainingMs =
    current === undefined ? 0 : Date.parse(current.expires_at) - nowMs;
  const isExpired = current !== undefined && remainingMs <= 0;

  async function decide(op: "approve" | "reject") {
    if (current === undefined) return;
    setBusy(true);
    setError(null);
    const outcome =
      op === "approve"
        ? await api.call("approve", {
            approval_id: current.approval_id,
            ...(allowRecipients ? { allow_recipients: true } : {}),
          })
        : await api.call("reject", { approval_id: current.approval_id });
    setBusy(false);
    if (outcome.kind !== "result") {
      setError(msg(locale, "E02"));
      return;
    }
    const decidedOk =
      outcome.result.status === "ok" ||
      (op === "reject" && outcome.result.status === "rejected");
    if (!decidedOk) {
      setError(
        msg(locale, outcome.result.message_id, {
          agent: current.agent_name,
          ...outcome.result.message_params,
        }),
      );
      if (
        outcome.result.status === "send_failed" ||
        outcome.result.status === "send_disconnected" ||
        outcome.result.status === "expired" ||
        outcome.result.status === "not_found"
      ) {
        await refreshSummary();
        setApprovals(
          approvals.filter((a) => a.approval_id !== current.approval_id),
        );
      }
      return;
    }
    showToast({
      message: msg(locale, outcome.result.message_id),
      tone: outcome.result.message_id === "I03" ? "neutral" : "success",
    });
    await refreshSummary();
    const nextList = approvals.filter(
      (a) => a.approval_id !== current.approval_id,
    );
    setApprovals(nextList);
    if (nextList[0] !== undefined) {
      navigate(`/approvals/${nextList[0].approval_id}`);
    } else {
      onClose();
    }
  }

  return (
    <Popup
      open={open}
      onClose={onClose}
      title={t(locale, "approvals.title")}
      size="md"
      closeLabel={t(locale, "common.close")}
      footer={
        current !== undefined ? (
          <>
            {approvals.length > 1 && (
              <>
                <Button
                  size="sm"
                  disabled={index <= 0}
                  onClick={() => {
                    const prev = approvals[index - 1];
                    if (prev !== undefined)
                      navigate(`/approvals/${prev.approval_id}`);
                  }}
                >
                  {t(locale, "common.prev")}
                </Button>
                <Button
                  size="sm"
                  disabled={index >= approvals.length - 1}
                  onClick={() => {
                    const next = approvals[index + 1];
                    if (next !== undefined)
                      navigate(`/approvals/${next.approval_id}`);
                  }}
                >
                  {t(locale, "common.next")}
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              disabled={busy || isExpired}
              onClick={() => void decide("reject")}
            >
              {t(locale, "approvals.reject")}
            </Button>
            <Button
              variant="primary"
              isLoading={busy}
              disabled={isExpired}
              onClick={() => void decide("approve")}
            >
              {t(locale, "approvals.approve")}
            </Button>
          </>
        ) : undefined
      }
    >
      {error !== null && <ErrorMessage message={error} />}
      {!loaded ? null : current === undefined ? (
        <EmptyState title={t(locale, "approvals.empty")} />
      ) : (
        <>
          <Text variant="sectionTitle" as="p">
            {current.agent_name} · {t(locale, `approvals.kind.${current.kind}`)}
          </Text>
          <Text variant="caption" tone="muted">
            {formatRequestedAgo(locale, nowMs - Date.parse(current.created_at))}
          </Text>
          {current.from_personal === true && (
            <WarningBanner
              emphasis="strong"
              message={msg(locale, "W09", { address: current.address ?? "" })}
            />
          )}
          {current.sender_verified === false && (
            <WarningBanner message={msg(locale, "W03")} />
          )}
          {isExpired && (
            <WarningBanner
              message={msg(locale, "I04", { agent: current.agent_name })}
            />
          )}
          {current.service !== null && (
            <Text variant="secondary" tone="secondary">
              {t(locale, "approvals.service")}: {current.service}
            </Text>
          )}
          {current.address !== null && (
            <Text variant="secondary" mono tone="secondary">
              {current.kind === "send"
                ? t(locale, "mail.from")
                : t(locale, "approvals.address")}
              : {current.address}
            </Text>
          )}
          {current.kind === "send" ? (
            <div className={styles.sendPreview}>
              {current.details.map((d) => {
                const label =
                  d.name === "to" ||
                  d.name === "cc" ||
                  d.name === "subject" ||
                  d.name === "body" ||
                  d.name === "attachments"
                    ? t(locale, `approvals.send.${d.name}`)
                    : d.name;
                if (d.name === "body") {
                  return (
                    <div key={d.name}>
                      <Text variant="caption" tone="muted">
                        {label}
                      </Text>
                      <pre className={styles.sendBody}>{d.value}</pre>
                    </div>
                  );
                }
                return (
                  <Text
                    key={d.name}
                    variant="secondary"
                    mono={d.name === "to" || d.name === "cc"}
                    tone="secondary"
                  >
                    {label}: {d.value}
                  </Text>
                );
              })}
              {current.from_personal !== true &&
                current.allowable_recipients !== undefined &&
                current.allowable_recipients.length > 0 && (
                  <div className={styles.allowNextTime}>
                    <Switch
                      checked={allowRecipients}
                      onChange={setAllowRecipients}
                      disabled={busy || isExpired}
                      label={t(locale, "approvals.send.allowNextTime")}
                      description={current.allowable_recipients.join(", ")}
                    />
                  </div>
                )}
            </div>
          ) : (
            current.details.map((d) => (
              <Text key={d.name} variant="secondary" tone="secondary">
                {d.name}: {d.value}
              </Text>
            ))
          )}
          <Text variant="caption" mono tone="muted">
            {t(locale, "approvals.remaining")}: {formatRemaining(remainingMs)}
          </Text>
        </>
      )}
    </Popup>
  );
}
