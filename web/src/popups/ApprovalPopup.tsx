// S04 Responsive slide-in Approval drawer synced with /approvals/{id}.
// Desktop shows a slim detail drawer for 1 item and a 2-pane mailbox drawer
// when 2+ items are waiting; narrow screens switch cleanly between full-height
// detail and list views without vertical splitting.
// See docs/04_design/02_internal/04_screen_detail.md「3-4. S04 承認（ドロワー）」
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { systemClock, type Clock } from "../../../src/shared/clock";
import type { ApprovalItem } from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Select } from "../components/Select";
import { ServiceIcon } from "../components/ServiceIcon";
import { StatusTag } from "../components/StatusTag";
import { Switch } from "../components/Switch";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import {
  approvalHeadline,
  approvalSubline,
  detailValue,
  formatRemaining,
  formatRequestedAgo,
  isIrreversibleOperation,
  needsReviewBeforeApprove,
} from "../lib/approvals";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./ApprovalPopup.module.css";

export type ApprovalPopupProps = {
  approvalId: string | undefined;
  onClose: () => void;
  clock?: Clock;
};

export function ApprovalPopup({
  approvalId,
  onClose,
  clock = systemClock,
}: ApprovalPopupProps) {
  const { locale, api, navigate, refreshSummary, showToast } = useApp();
  const titleId = useId();
  const [approvals, setApprovals] = useState<readonly ApprovalItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [nowMs, setNowMs] = useState(() => clock.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowRecipients, setAllowRecipients] = useState(false);
  const [allowSender, setAllowSender] = useState(false);
  const [chosenAgentId, setChosenAgentId] = useState("");
  const [narrowView, setNarrowView] = useState<"detail" | "list">("detail");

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
    setNarrowView("detail");
  }, [open, approvalId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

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

  const agentChoices = current?.agent_choices;
  useEffect(() => {
    setAllowRecipients(false);
    setAllowSender(false);
    // Start from the agent the requesting agent named, if there is one.
    setChosenAgentId(agentChoices?.find((c) => c.suggested)?.agent_id ?? "");
  }, [open, currentId, agentChoices]);

  if (!open) return null;

  const isMulti = approvals.length > 1;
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
            ...(allowSender && current.kind === "attachment"
              ? { allow_sender: true }
              : {}),
            ...(agentChoices !== undefined && chosenAgentId !== ""
              ? { to_agent_id: chosenAgentId }
              : {}),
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
      const nextTarget = nextList[Math.min(index, nextList.length - 1)];
      if (nextTarget !== undefined) {
        navigate(`/approvals/${nextTarget.approval_id}`);
      }
    } else {
      onClose();
    }
  }

  const sendTo = current === undefined ? undefined : detailValue(current, "to");
  const sendCc = current === undefined ? undefined : detailValue(current, "cc");
  const sendSubject =
    current === undefined ? undefined : detailValue(current, "subject");
  const sendBody =
    current === undefined ? undefined : detailValue(current, "body");
  const sendAttachments =
    current === undefined ? undefined : detailValue(current, "attachments");

  const approveButtonLabel =
    current?.kind === "send"
      ? t(locale, "approvals.approveSend")
      : t(locale, "approvals.approve");

  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(styles.drawer, isMulti && styles.drawerWide)}
      >
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            {isMulti && narrowView === "detail" && (
              <button
                type="button"
                className={cx(styles.backListBtn, styles.narrowOnly)}
                onClick={() => setNarrowView("list")}
              >
                <ChevronLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>
                  {t(locale, "approvals.listBack", { count: approvals.length })}
                </span>
              </button>
            )}
            <h2
              id={titleId}
              className={cx(
                styles.title,
                isMulti &&
                  narrowView === "detail" &&
                  styles.desktopTitleWhenNarrowMulti,
              )}
            >
              {t(locale, "approvals.title")}
            </h2>
            {approvals.length > 0 && (
              <span
                className={cx(
                  styles.countPill,
                  isMulti &&
                    narrowView === "detail" &&
                    styles.desktopTitleWhenNarrowMulti,
                )}
              >
                {approvals.length}
              </span>
            )}
          </div>

          <div className={styles.headerRight}>
            {isMulti && narrowView === "detail" && (
              <div className={styles.narrowOnly}>
                <button
                  type="button"
                  className={styles.pagerBtn}
                  aria-label={t(locale, "common.prev")}
                  disabled={index <= 0}
                  onClick={() => {
                    const prev = approvals[index - 1];
                    if (prev !== undefined)
                      navigate(`/approvals/${prev.approval_id}`);
                  }}
                >
                  <ChevronLeft
                    size={15}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
                <span className={styles.pagerText}>
                  {index + 1}/{approvals.length}
                </span>
                <button
                  type="button"
                  className={styles.pagerBtn}
                  aria-label={t(locale, "common.next")}
                  disabled={index >= approvals.length - 1}
                  onClick={() => {
                    const next = approvals[index + 1];
                    if (next !== undefined)
                      navigate(`/approvals/${next.approval_id}`);
                  }}
                >
                  <ChevronRight
                    size={15}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              </div>
            )}
            <button
              type="button"
              className={styles.closeBtn}
              aria-label={t(locale, "common.close")}
              onClick={onClose}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {!loaded ? null : current === undefined ? (
          <div className={styles.emptyWrap}>
            {error !== null ? (
              <ErrorMessage message={error} />
            ) : (
              <EmptyState title={t(locale, "approvals.empty")} />
            )}
          </div>
        ) : (
          <div className={isMulti ? styles.bodySplit : styles.bodySingle}>
            {isMulti && (
              <div
                className={cx(
                  styles.listPane,
                  narrowView === "detail" && styles.hideOnNarrow,
                )}
              >
                {approvals.map((item) => {
                  const selected = item.approval_id === current.approval_id;
                  const urgent = needsReviewBeforeApprove(item);
                  return (
                    <button
                      key={item.approval_id}
                      type="button"
                      className={cx(
                        styles.listRow,
                        selected && styles.listRowSelected,
                      )}
                      aria-current={selected ? "true" : undefined}
                      onClick={() => {
                        setNarrowView("detail");
                        navigate(`/approvals/${item.approval_id}`);
                      }}
                    >
                      <div className={styles.listRowTop}>
                        <span className={styles.listRowAgent}>
                          <AgentAvatar
                            name={item.agent_name}
                            avatar={item.agent_avatar ?? null}
                            size="xs"
                          />
                          <span
                            className={cx(
                              styles.dot,
                              urgent ? styles.dotDanger : styles.dotWarning,
                            )}
                            aria-hidden="true"
                          />
                          <span className={styles.listRowAgentName}>
                            {item.agent_name}
                          </span>
                        </span>
                        <span
                          className={cx(
                            styles.kindBadge,
                            item.from_personal === true
                              ? styles.kindConnected
                              : item.kind === "send"
                                ? styles.kindSend
                                : item.kind === "code"
                                  ? styles.kindCode
                                  : undefined,
                          )}
                        >
                          {item.from_personal === true
                            ? t(locale, "approvals.connectedAccount")
                            : t(locale, `approvals.kind.${item.kind}`)}
                        </span>
                      </div>
                      <span className={styles.listRowHeadlineRow}>
                        {item.from_personal === true ? (
                          <ServiceIcon brand="gmail" size="xs" />
                        ) : item.service !== null ? (
                          <ServiceIcon name={item.service} size="xs" />
                        ) : null}
                        <span className={styles.listRowHeadline}>
                          {approvalHeadline(locale, item)}
                        </span>
                      </span>
                      <span className={styles.listRowSub}>
                        {approvalSubline(item)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div
              className={cx(
                styles.detailPane,
                isMulti && narrowView === "list" && styles.hideOnNarrow,
              )}
            >
              <div className={styles.detailScroll}>
                {error !== null && <ErrorMessage message={error} />}

                <div className={styles.agentRow}>
                  <AgentAvatar
                    name={current.agent_name}
                    avatar={current.agent_avatar ?? null}
                    size="md"
                  />
                  <div className={styles.agentMeta}>
                    <div className={styles.agentTitleLine}>
                      <span className={styles.agentName}>
                        {current.agent_name}
                      </span>
                      <span
                        className={cx(
                          styles.kindBadge,
                          current.kind === "send"
                            ? styles.kindSend
                            : current.kind === "code"
                              ? styles.kindCode
                              : undefined,
                        )}
                      >
                        {t(locale, `approvals.kind.${current.kind}`)}
                      </span>
                      {current.from_personal === true && (
                        <span
                          className={cx(styles.kindBadge, styles.kindConnected)}
                        >
                          {t(locale, "approvals.connectedAccount")}
                        </span>
                      )}
                    </div>
                    <Text variant="caption" tone="muted">
                      {formatRequestedAgo(
                        locale,
                        nowMs - Date.parse(current.created_at),
                      )}
                    </Text>
                  </div>
                </div>

                {current.from_personal === true && (
                  <WarningBanner
                    emphasis="strong"
                    message={msg(locale, "W09", {
                      address: current.address ?? "",
                    })}
                  />
                )}
                {current.send_blocked === "E10" && (
                  <div>
                    {current.send_usage && (
                      <span>
                        {current.send_usage.used} / {current.send_usage.limit}{" "}
                        ·{" "}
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
                {current.sender_verified === false && (
                  <WarningBanner message={msg(locale, "W03")} />
                )}
                {isExpired && (
                  <WarningBanner
                    message={msg(locale, "I04", { agent: current.agent_name })}
                  />
                )}

                {current.kind === "send" ? (
                  <>
                    <div className={styles.mailDraft}>
                      <div className={styles.mailHeaders}>
                        {current.address !== null && (
                          <div className={styles.mailHeaderRow}>
                            <span className={styles.mailHeaderLabel}>
                              {t(locale, "mail.from")}
                            </span>
                            <span
                              className={cx(
                                styles.mailHeaderValue,
                                styles.mailHeaderMono,
                                current.from_personal === true &&
                                  styles.inlineIconValue,
                              )}
                            >
                              {current.from_personal === true && (
                                <ServiceIcon brand="gmail" bare size="xs" />
                              )}
                              <span>{current.address}</span>
                            </span>
                          </div>
                        )}
                        {sendTo !== undefined && (
                          <div className={styles.mailHeaderRow}>
                            <span className={styles.mailHeaderLabel}>
                              {t(locale, "approvals.send.to")}
                            </span>
                            <span
                              className={cx(
                                styles.mailHeaderValue,
                                styles.mailHeaderMono,
                              )}
                            >
                              {sendTo}
                            </span>
                          </div>
                        )}
                        {sendCc !== undefined && (
                          <div className={styles.mailHeaderRow}>
                            <span className={styles.mailHeaderLabel}>
                              {t(locale, "approvals.send.cc")}
                            </span>
                            <span
                              className={cx(
                                styles.mailHeaderValue,
                                styles.mailHeaderMono,
                              )}
                            >
                              {sendCc}
                            </span>
                          </div>
                        )}
                        {sendSubject !== undefined && (
                          <div className={styles.mailHeaderRow}>
                            <span className={styles.mailHeaderLabel}>
                              {t(locale, "approvals.send.subject")}
                            </span>
                            <span
                              className={cx(
                                styles.mailHeaderValue,
                                styles.mailHeaderSubject,
                              )}
                            >
                              {sendSubject}
                            </span>
                          </div>
                        )}
                        {sendAttachments !== undefined && (
                          <div className={styles.mailHeaderRow}>
                            <span className={styles.mailHeaderLabel}>
                              {t(locale, "approvals.send.attachments")}
                            </span>
                            <span className={styles.mailHeaderValue}>
                              {sendAttachments}
                            </span>
                          </div>
                        )}
                      </div>
                      {sendBody !== undefined && (
                        <pre className={styles.mailBody}>{sendBody}</pre>
                      )}
                    </div>

                    {current.from_personal !== true &&
                      current.allowable_recipients !== undefined &&
                      current.allowable_recipients.length > 0 && (
                        <div className={styles.allowNextTime}>
                          <Switch
                            checked={allowRecipients}
                            onChange={setAllowRecipients}
                            disabled={busy || isExpired}
                            label={t(locale, "approvals.send.allowNextTime")}
                            description={current.allowable_recipients.join(
                              ", ",
                            )}
                          />
                        </div>
                      )}
                  </>
                ) : current.kind === "attachment" ? (
                  <>
                    <div className={styles.infoCard}>
                      <span className={styles.infoCardTitle}>
                        {t(locale, "approvals.attachment.title")}
                      </span>
                      <div className={styles.infoCardRows}>
                        <div className={styles.infoRow}>
                          <span className={styles.infoLabel}>
                            {t(locale, "approvals.attachment.mail")}:
                          </span>
                          <span className={styles.infoValue}>
                            {sendSubject ?? ""}
                          </span>
                        </div>
                        <div className={styles.infoRow}>
                          <span className={styles.infoLabel}>
                            {t(locale, "approvals.attachment.from")}:
                          </span>
                          <span
                            className={cx(
                              styles.infoValue,
                              styles.infoValueMono,
                            )}
                          >
                            {current === undefined
                              ? ""
                              : (detailValue(current, "from") ?? "")}
                          </span>
                        </div>
                        <div className={styles.infoRow}>
                          <span className={styles.infoLabel}>
                            {t(locale, "mail.attachments")}:
                          </span>
                          <span className={styles.infoValue}>
                            {sendAttachments ?? ""}
                          </span>
                        </div>
                      </div>
                    </div>
                    {current.allowable_sender !== undefined && (
                      <div className={styles.allowNextTime}>
                        <Switch
                          checked={allowSender}
                          onChange={setAllowSender}
                          disabled={busy || isExpired}
                          label={t(locale, "approvals.allowSender")}
                          description={t(locale, "approvals.allowSenderDesc", {
                            sender: current.allowable_sender,
                          })}
                        />
                      </div>
                    )}
                  </>
                ) : current.kind === "code" ? (
                  <div className={styles.infoCard}>
                    <div className={styles.infoCardTop}>
                      <span className={styles.infoCardTitleRow}>
                        {current.service !== null && (
                          <ServiceIcon name={current.service} size="sm" />
                        )}
                        <span className={styles.infoCardTitle}>
                          {current.service ?? t(locale, "approvals.kind.code")}
                        </span>
                      </span>
                      {current.sender_verified === true && (
                        <StatusTag
                          pill
                          tone="success"
                          icon={<Check size={12} strokeWidth={2.2} />}
                          label={t(locale, "approvals.senderVerified")}
                        />
                      )}
                    </div>
                    <Text variant="secondary" tone="secondary">
                      {current.service !== null
                        ? t(locale, "approvals.codeSummary", {
                            service: current.service,
                          })
                        : t(locale, "approvals.codeSummaryGeneric")}
                    </Text>
                    {current.address !== null && (
                      <div className={styles.infoCardRows}>
                        <div className={styles.infoRow}>
                          <span className={styles.infoLabel}>
                            {t(locale, "approvals.address")}:
                          </span>
                          <span
                            className={cx(
                              styles.infoValue,
                              styles.infoValueMono,
                            )}
                          >
                            {current.address}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className={cx(
                      styles.infoCard,
                      isIrreversibleOperation(current) && styles.infoCardDanger,
                    )}
                  >
                    <span className={styles.infoCardTitle}>
                      {approvalHeadline(locale, current)}
                    </span>
                    <div className={styles.infoCardRows}>
                      {current.service !== null && (
                        <div className={styles.infoRow}>
                          <span className={styles.infoLabel}>
                            {t(locale, "approvals.service")}:
                          </span>
                          <span
                            className={cx(
                              styles.infoValue,
                              styles.inlineIconValue,
                            )}
                          >
                            <ServiceIcon name={current.service} size="xs" />
                            <span>{current.service}</span>
                          </span>
                        </div>
                      )}
                      {current.address !== null && (
                        <div className={styles.infoRow}>
                          <span className={styles.infoLabel}>
                            {t(locale, "approvals.address")}:
                          </span>
                          <span
                            className={cx(
                              styles.infoValue,
                              styles.infoValueMono,
                            )}
                          >
                            {current.address}
                          </span>
                        </div>
                      )}
                      {current.details
                        .filter(
                          (d) =>
                            agentChoices === undefined ||
                            d.name !== "to_agent_name",
                        )
                        .map((d) => (
                          <div key={d.name} className={styles.infoRow}>
                            <span className={styles.infoLabel}>{d.name}:</span>
                            <span className={styles.infoValue}>{d.value}</span>
                          </div>
                        ))}
                    </div>
                    {agentChoices !== undefined &&
                      current.operation !== null && (
                        <div className={styles.agentChoice}>
                          <Select
                            label={t(
                              locale,
                              `approvals.chooseAgent.${current.operation}`,
                            )}
                            placeholder={t(
                              locale,
                              "approvals.chooseAgentPlaceholder",
                            )}
                            value={chosenAgentId}
                            disabled={busy || isExpired}
                            options={agentChoices.map((choice) => ({
                              value: choice.agent_id,
                              label: choice.suspended
                                ? `${choice.name}（${t(locale, "approvals.agentSuspended")}）`
                                : choice.name,
                              icon: (
                                <AgentAvatar
                                  name={choice.name}
                                  avatar={choice.avatar}
                                  size="xs"
                                />
                              ),
                            }))}
                            onChange={setChosenAgentId}
                          />
                          {detailValue(current, "to_agent_name") !==
                            undefined && (
                            <Text variant="caption" tone="muted">
                              {t(locale, "approvals.requestedAgent", {
                                name:
                                  detailValue(current, "to_agent_name") ?? "",
                              })}
                            </Text>
                          )}
                          {current.operation === "transfer_address" &&
                            chosenAgentId !== "" && (
                              <Text variant="caption" tone="muted">
                                {t(locale, "approvals.transferNote", {
                                  agent: current.agent_name,
                                })}
                              </Text>
                            )}
                        </div>
                      )}
                    {isIrreversibleOperation(current) &&
                      current.operation !== null && (
                        <span className={styles.irreversibleNote}>
                          {t(
                            locale,
                            `approvals.irreversible.${current.operation}`,
                          )}
                        </span>
                      )}
                  </div>
                )}
              </div>

              <div className={styles.footer}>
                <span className={styles.footerMeta}>
                  {t(locale, "approvals.remaining")}:{" "}
                  {formatRemaining(remainingMs)}
                </span>
                <div className={styles.footerActions}>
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
                    disabled={
                      isExpired ||
                      !!current.send_blocked ||
                      (agentChoices !== undefined && chosenAgentId === "")
                    }
                    onClick={() => void decide("approve")}
                  >
                    {approveButtonLabel}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
