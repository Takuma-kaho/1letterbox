import { PlanHold } from "../hosted/PlanHold";
// S10 Home screen: waiting approvals + quarantine link above a responsive
// agent card grid (suspended first, revoked collapsed below).
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import {
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  Play,
  Plus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { systemClock, type Clock } from "../../../src/shared/clock";
import type {
  AgentSummary,
  ApprovalItem,
} from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Popup } from "../components/Popup";
import { ServiceIcon } from "../components/ServiceIcon";
import { StatusTag } from "../components/StatusTag";
import { Text } from "../components/Text";
import {
  approvalHeadline,
  approvalSubline,
  formatRemaining,
  needsReviewBeforeApprove,
  suggestedAgent,
} from "../lib/approvals";
import { codeLabel, msg, t, type Locale } from "../lib/i18n";
import { formatRelativeTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./HomeScreen.module.css";

const HOME_APPROVAL_LIMIT = 3;

function activitySummaryOf(
  locale: Locale,
  agent: AgentSummary,
  nowMs: number,
): { action: string; time: string | null; muted: boolean } {
  const justNow = t(locale, "time.justNow");
  if (agent.last_activity !== null) {
    const { operation, result, at } = agent.last_activity;
    const action =
      operation === "send_mail" && result === "waiting_approval"
        ? t(locale, "home.activity.op.send_mail_waiting")
        : operation !== null
          ? t(locale, `home.activity.op.${operation}`)
          : t(locale, "home.activity.lastUsed");
    return {
      action,
      time: formatRelativeTime(at, nowMs, locale, justNow),
      muted: false,
    };
  }
  if (agent.last_used_at !== null) {
    return {
      action: t(locale, "home.activity.lastUsed"),
      time: formatRelativeTime(agent.last_used_at, nowMs, locale, justNow),
      muted: false,
    };
  }
  return { action: t(locale, "home.activity.none"), time: null, muted: true };
}

export type HomeScreenProps = {
  onOpenRegister: () => void;
  clock?: Clock;
};

export function HomeScreen({
  onOpenRegister,
  clock = systemClock,
}: HomeScreenProps) {
  const {
    locale,
    api,
    navigate,
    summary,
    summaryError,
    refreshSummary,
    showToast,
  } = useApp();
  const [resumeTarget, setResumeTarget] = useState<AgentSummary | null>(null);
  const [addressListTarget, setAddressListTarget] =
    useState<AgentSummary | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => clock.now());

  const hasApprovals = (summary?.approvals.length ?? 0) > 0;
  useEffect(() => {
    if (!hasApprovals) return;
    setNowMs(clock.now());
    const timer = window.setInterval(() => setNowMs(clock.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasApprovals, clock]);

  if (summary === null) {
    return (
      <div className={styles.page}>
        {summaryError ? (
          <ErrorMessage
            message={msg(locale, "E02")}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refreshSummary()}
              >
                {t(locale, "common.retry")}
              </Button>
            }
          />
        ) : (
          <Text variant="secondary" tone="muted">
            {t(locale, "common.loading")}
          </Text>
        )}
      </div>
    );
  }

  const activeAgents = summary.agents
    .filter((a) => a.status !== "revoked")
    .sort((a, b) =>
      a.status === "suspended" && b.status !== "suspended"
        ? -1
        : b.status === "suspended" && a.status !== "suspended"
          ? 1
          : 0,
    );
  const revokedAgents = summary.agents.filter((a) => a.status === "revoked");

  /** Take a revoked agent off the list at once; the toast can undo it (I20). */
  async function hideAgent(agent: AgentSummary) {
    const outcome = await api.call("hide_agent", { agent_id: agent.agent_id });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") return;
    showToast({
      message: msg(locale, "I20", { agent: agent.name }),
      tone: "neutral",
      actionLabel: t(locale, "common.undo"),
      onAction: () => {
        void api
          .call("unhide_agent", { agent_id: agent.agent_id })
          .then(() => refreshSummary());
      },
    });
    await refreshSummary();
  }

  async function resumeNow(agent: AgentSummary) {
    const outcome = await api.call("resume_agent", {
      agent_id: agent.agent_id,
    });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") return;
    showToast({ message: msg(locale, outcome.result.message_id) });
    await refreshSummary();
  }

  async function confirmResume() {
    if (resumeTarget === null) return;
    const outcome = await api.call("resume_agent", {
      agent_id: resumeTarget.agent_id,
    });
    setResumeTarget(null);
    if (outcome.kind === "result" && outcome.result.status === "ok") {
      showToast({ message: msg(locale, outcome.result.message_id) });
      await refreshSummary();
    }
  }

  async function quickDecide(item: ApprovalItem, op: "approve" | "reject") {
    setBusyApprovalId(item.approval_id);
    const suggested = suggestedAgent(item);
    const outcome =
      op === "approve"
        ? await api.call("approve", {
            approval_id: item.approval_id,
            // A transfer or share approved here goes to the agent the row names.
            ...(suggested === undefined
              ? {}
              : { to_agent_id: suggested.agent_id }),
          })
        : await api.call("reject", { approval_id: item.approval_id });
    setBusyApprovalId(null);
    if (outcome.kind !== "result") {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
      return;
    }
    const decidedOk =
      outcome.result.status === "ok" ||
      (op === "reject" && outcome.result.status === "rejected");
    if (!decidedOk) {
      showToast({
        message: msg(locale, outcome.result.message_id, {
          agent: item.agent_name,
          ...outcome.result.message_params,
        }),
        tone: "danger",
      });
      await refreshSummary();
      return;
    }
    showToast({
      message: msg(locale, outcome.result.message_id),
      tone: outcome.result.message_id === "I03" ? "neutral" : "success",
    });
    await refreshSummary();
  }

  const visibleApprovals = summary.approvals.slice(0, HOME_APPROVAL_LIMIT);
  const overflowApprovalCount = Math.max(
    0,
    summary.pending_approval_count - visibleApprovals.length,
  );

  return (
    <div className={styles.page}>
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <Text variant="sectionTitle">{t(locale, "home.waiting")}</Text>
            {summary.pending_approval_count > 0 && (
              <span className={styles.approvalCountPill}>
                {summary.pending_approval_count}
              </span>
            )}
          </div>
        </div>

        {visibleApprovals.length === 0 ? (
          <EmptyState title={t(locale, "approvals.empty")} />
        ) : (
          <div className={styles.approvalPanel}>
            {visibleApprovals.map((item) => {
              const needsReview = needsReviewBeforeApprove(item);
              const isRowBusy = busyApprovalId === item.approval_id;
              const remainingMs = Date.parse(item.expires_at) - nowMs;
              const isExpired = remainingMs <= 0;
              const subline = approvalSubline(item);
              const age = formatRelativeTime(
                item.created_at,
                nowMs,
                locale,
                t(locale, "time.justNow"),
              );
              const metaParts = [
                ...(subline !== "" ? [subline] : []),
                age,
                `${t(locale, "approvals.remaining")} ${formatRemaining(remainingMs)}`,
              ];
              return (
                <div key={item.approval_id} className={styles.approvalRow}>
                  <button
                    type="button"
                    className={styles.approvalRowMain}
                    onClick={() => navigate(`/approvals/${item.approval_id}`)}
                  >
                    <span className={styles.approvalAvatarWrap}>
                      <AgentAvatar
                        name={item.agent_name}
                        avatar={item.agent_avatar ?? null}
                        size="sm"
                      />
                      <span
                        className={cx(
                          styles.approvalDot,
                          needsReview
                            ? styles.approvalDotDanger
                            : styles.approvalDotWarning,
                        )}
                        aria-hidden="true"
                      />
                    </span>
                    <div className={styles.approvalText}>
                      <div className={styles.approvalTitleLine}>
                        <span className={styles.approvalAgent}>
                          {item.agent_name}
                        </span>
                        <span
                          className={cx(
                            styles.approvalKind,
                            item.kind === "send"
                              ? styles.approvalKindSend
                              : item.kind === "code"
                                ? styles.approvalKindCode
                                : undefined,
                          )}
                        >
                          {t(locale, `approvals.kind.${item.kind}`)}
                        </span>
                        {item.from_personal === true && (
                          <span
                            className={cx(
                              styles.approvalKind,
                              styles.approvalKindConnected,
                            )}
                          >
                            {t(locale, "approvals.connectedAccount")}
                          </span>
                        )}
                        <span className={styles.approvalHeadlineWrap}>
                          {item.from_personal === true ? (
                            <ServiceIcon brand="gmail" size="xs" />
                          ) : item.service !== null ? (
                            <ServiceIcon name={item.service} size="xs" />
                          ) : null}
                          <span className={styles.approvalHeadline}>
                            {approvalHeadline(locale, item)}
                          </span>
                        </span>
                      </div>
                      <span className={styles.approvalSub}>
                        {metaParts.join(" · ")}
                      </span>
                    </div>
                  </button>

                  <div className={styles.approvalRowActions}>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isRowBusy || isExpired}
                      onClick={() => void quickDecide(item, "reject")}
                    >
                      {t(locale, "approvals.reject")}
                    </Button>
                    {needsReview ? (
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={isRowBusy}
                        onClick={() =>
                          navigate(`/approvals/${item.approval_id}`)
                        }
                      >
                        {t(locale, "approvals.review")}
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        isLoading={isRowBusy}
                        disabled={isExpired}
                        onClick={() => void quickDecide(item, "approve")}
                      >
                        {t(locale, "approvals.approve")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}

            {overflowApprovalCount > 0 && (
              <button
                type="button"
                className={styles.approvalFooter}
                onClick={() => navigate("/approvals")}
              >
                <span>
                  {t(locale, "approvals.moreFooter", {
                    count: overflowApprovalCount,
                  })}
                </span>
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {summary.quarantined_count > 0 && (
          <button
            type="button"
            className={styles.quarantineLink}
            onClick={() => navigate("/quarantine")}
          >
            <StatusTag
              tone="warning"
              icon={<AlertTriangle size={12} strokeWidth={1.75} />}
              label={t(locale, "home.quarantineLink", {
                count: summary.quarantined_count,
              })}
            />
            <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <Text variant="sectionTitle">{t(locale, "home.agents")}</Text>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} strokeWidth={1.75} />}
            onClick={onOpenRegister}
          >
            {t(locale, "home.registerAgent")}
          </Button>
        </div>

        {activeAgents.length === 0 ? (
          <EmptyState title={t(locale, "home.agentsEmpty")} />
        ) : (
          <div className={styles.grid}>
            {activeAgents.map((agent) => {
              const isSuspended = agent.status === "suspended";
              const primaryAddress = agent.addresses[0];
              const extraAddressCount = Math.max(0, agent.addresses.length - 1);
              const activity = activitySummaryOf(
                locale,
                agent,
                systemClock.now(),
              );
              return (
                <article key={agent.agent_id} className={styles.card}>
                  <div
                    className={cx(
                      styles.cardUpper,
                      isSuspended && styles.cardUpperWithAction,
                    )}
                  >
                    <div className={styles.cardHeader}>
                      <AgentAvatar
                        name={agent.name}
                        seed={agent.agent_id}
                        avatar={agent.avatar}
                        size="lg"
                      />
                      <div className={styles.cardTitleBlock}>
                        <button
                          type="button"
                          className={styles.cardMainButton}
                          onClick={() => navigate(`/agents/${agent.agent_id}`)}
                        >
                          {agent.name}
                        </button>
                        <StatusTag
                          pill
                          tone={isSuspended ? "danger" : "success"}
                          icon={
                            <span
                              className={cx(
                                styles.statusDot,
                                isSuspended
                                  ? styles.statusDotDanger
                                  : styles.statusDotSuccess,
                              )}
                            />
                          }
                          label={
                            agent.suspended_reason === "user"
                              ? t(locale, "agent.status.paused")
                              : codeLabel(locale, "agent_status", agent.status)
                          }
                        />
                      </div>
                    </div>

                    <div className={styles.cardInfo}>
                      <div className={styles.addressRow}>
                        {primaryAddress !== undefined ? (
                          <>
                            <span className={styles.primaryAddress}>
                              {primaryAddress}
                            </span>
                            {extraAddressCount > 0 && (
                              <button
                                type="button"
                                className={styles.moreAddresses}
                                aria-label={t(
                                  locale,
                                  "home.moreAddressesLabel",
                                  { count: extraAddressCount },
                                )}
                                onClick={() => setAddressListTarget(agent)}
                              >
                                +{extraAddressCount}
                              </button>
                            )}
                          </>
                        ) : (
                          <span className={styles.noAddress}>
                            {t(locale, "home.noAddress")}
                          </span>
                        )}
                      </div>

                      <div className={styles.activityBox}>
                        <span
                          className={cx(
                            styles.activityAction,
                            activity.muted && styles.activityActionMuted,
                          )}
                        >
                          {activity.action}
                        </span>
                        {activity.time !== null && (
                          <span className={styles.activityTime}>
                            {activity.time}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {isSuspended && (
                    <div className={styles.cardActions}>
                      {agent.plan_hold ? (
                        <PlanHold id={agent.agent_id} plan={agent.plan_hold} />
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          className={styles.resumeButton ?? ""}
                          icon={
                            <Play
                              size={13}
                              fill="currentColor"
                              strokeWidth={1.75}
                            />
                          }
                          onClick={() =>
                            // A pause the user made is undone at once. Any
                            // other stop shows its reason first.
                            agent.suspended_reason === "user"
                              ? void resumeNow(agent)
                              : setResumeTarget(agent)
                          }
                        >
                          {t(locale, "common.resume")}
                        </Button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {revokedAgents.length > 0 && (
          <div className={styles.revokedSection}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowRevoked((prev) => !prev)}
            >
              {t(locale, "home.revokedAgents", { count: revokedAgents.length })}
            </Button>
            {showRevoked && (
              <div className={styles.grid}>
                {revokedAgents.map((agent) => (
                  <div key={agent.agent_id} className={styles.revokedCard}>
                    <button
                      type="button"
                      className={styles.revokedMain}
                      onClick={() => navigate(`/agents/${agent.agent_id}`)}
                    >
                      <Text variant="sectionTitle" as="span" tone="muted">
                        {agent.name}
                      </Text>
                      <Text variant="caption" tone="muted">
                        {codeLabel(locale, "agent_status", agent.status)}
                      </Text>
                    </button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void hideAgent(agent)}
                    >
                      {t(locale, "home.hideAgent")}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <Popup
        open={resumeTarget !== null}
        onClose={() => setResumeTarget(null)}
        title={
          resumeTarget === null
            ? ""
            : t(locale, "home.resumePopup.title", { agent: resumeTarget.name })
        }
        size="sm"
        closeLabel={t(locale, "common.cancel")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setResumeTarget(null)}>
              {t(locale, "common.cancel")}
            </Button>
            <Button variant="primary" onClick={() => void confirmResume()}>
              {t(locale, "common.resume")}
            </Button>
          </>
        }
      >
        {resumeTarget !== null && (
          <div className={styles.resumePopupBody}>
            {resumeTarget.suspended_reason !== null && (
              <div className={styles.reasonBox}>
                <span className={styles.reasonLabel}>
                  {t(locale, "home.resumePopup.reasonLabel")}
                </span>
                <span className={styles.reasonValue}>
                  {codeLabel(
                    locale,
                    "suspended_reason",
                    resumeTarget.suspended_reason,
                  )}
                </span>
                {resumeTarget.suspended_reason === "anomaly" && (
                  <button
                    type="button"
                    className={styles.historyLink}
                    onClick={() => {
                      const targetId = resumeTarget.agent_id;
                      setResumeTarget(null);
                      navigate(`/settings?tab=activity&agent=${targetId}`);
                    }}
                  >
                    <span>{t(locale, "home.resumePopup.viewHistory")}</span>
                    <ArrowRight size={13} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </Popup>

      <Popup
        open={addressListTarget !== null}
        onClose={() => setAddressListTarget(null)}
        title={
          addressListTarget === null
            ? ""
            : t(locale, "home.addressesPopupTitle", {
                agent: addressListTarget.name,
              })
        }
        size="sm"
        closeLabel={t(locale, "common.close")}
        footer={
          <Button
            variant="primary"
            size="sm"
            onClick={() => setAddressListTarget(null)}
          >
            {t(locale, "common.close")}
          </Button>
        }
      >
        {addressListTarget !== null && (
          <ul className={styles.addressList}>
            {addressListTarget.addresses.map((address) => (
              <li key={address} className={styles.addressListItem}>
                {address}
              </li>
            ))}
          </ul>
        )}
      </Popup>
    </div>
  );
}
