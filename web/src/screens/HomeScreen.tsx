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
import { useState } from "react";
import { systemClock } from "../../../src/shared/clock";
import type { AgentSummary } from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Popup } from "../components/Popup";
import { StatusTag } from "../components/StatusTag";
import { Text } from "../components/Text";
import { codeLabel, msg, t, type Locale } from "../lib/i18n";
import { formatRelativeTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./HomeScreen.module.css";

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
};

export function HomeScreen({ onOpenRegister }: HomeScreenProps) {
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

  return (
    <div className={styles.page}>
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <Text variant="sectionTitle">{t(locale, "home.waiting")}</Text>
          {summary.pending_approval_count > 0 && (
            <Text variant="secondary" tone="muted" mono>
              {summary.pending_approval_count}
            </Text>
          )}
        </div>

        {summary.approvals.length === 0 ? (
          <EmptyState title={t(locale, "approvals.empty")} />
        ) : (
          <div className={styles.list}>
            {summary.approvals.map((item) => (
              <button
                key={item.approval_id}
                type="button"
                className={styles.listRow}
                onClick={() => navigate(`/approvals/${item.approval_id}`)}
              >
                <div className={styles.rowMain}>
                  <Text variant="body">{item.agent_name}</Text>
                  <Text variant="secondary" tone="secondary">
                    {t(locale, `approvals.kind.${item.kind}`)}
                    {item.service !== null
                      ? ` · ${item.service}`
                      : item.kind === "send"
                        ? (() => {
                            const to = item.details.find(
                              (d) => d.name === "to",
                            )?.value;
                            return to !== undefined ? ` · ${to}` : "";
                          })()
                        : ""}
                  </Text>
                </div>
                <div className={styles.rowMeta}>
                  {item.sender_verified === false && (
                    <StatusTag
                      tone="warning"
                      icon={<AlertTriangle size={12} strokeWidth={1.75} />}
                      label={msg(locale, "W03")}
                    />
                  )}
                  <ChevronRight
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </div>
              </button>
            ))}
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
                      <AgentAvatar name={agent.name} size="lg" />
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
                          label={codeLabel(
                            locale,
                            "agent_status",
                            agent.status,
                          )}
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
                        onClick={() => setResumeTarget(agent)}
                      >
                        {t(locale, "common.resume")}
                      </Button>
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
                  <button
                    key={agent.agent_id}
                    type="button"
                    className={styles.revokedCard}
                    onClick={() => navigate(`/agents/${agent.agent_id}`)}
                  >
                    <Text variant="sectionTitle" as="span" tone="muted">
                      {agent.name}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {codeLabel(locale, "agent_status", agent.status)}
                    </Text>
                  </button>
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
            <Text variant="secondary" tone="secondary">
              {t(locale, "home.resumePopup.description")}
            </Text>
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
