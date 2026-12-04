// S10 Home screen: waiting approvals + quarantine link above a responsive
// agent card grid (suspended first, revoked collapsed below).
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Plus,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import type { AgentSummary } from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { CountBadge } from "../components/CountBadge";
import { cx } from "../components/cx";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { StatusTag } from "../components/StatusTag";
import { Text } from "../components/Text";
import { codeLabel, msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./HomeScreen.module.css";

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
              return (
                <div
                  key={agent.agent_id}
                  className={cx(
                    styles.card,
                    isSuspended && styles.cardSuspended,
                  )}
                >
                  <button
                    type="button"
                    className={styles.cardBody}
                    onClick={() => navigate(`/agents/${agent.agent_id}`)}
                  >
                    <div className={styles.cardTop}>
                      <Text variant="sectionTitle" as="span">
                        {agent.name}
                      </Text>
                      <StatusTag
                        tone={isSuspended ? "danger" : "neutral"}
                        icon={
                          isSuspended ? (
                            <ShieldAlert size={12} strokeWidth={1.75} />
                          ) : (
                            <CheckCircle2 size={12} strokeWidth={1.75} />
                          )
                        }
                        label={codeLabel(locale, "agent_status", agent.status)}
                      />
                    </div>
                    {isSuspended && agent.suspended_reason !== null && (
                      <Text variant="caption" tone="danger">
                        {codeLabel(
                          locale,
                          "suspended_reason",
                          agent.suspended_reason,
                        )}
                      </Text>
                    )}
                    <div className={styles.cardMeta}>
                      <Text variant="caption" tone="muted">
                        {codeLabel(
                          locale,
                          "credential_method",
                          agent.credential_method,
                        )}
                      </Text>
                      <Text variant="caption" tone="muted">
                        {t(locale, "home.addressesCount", {
                          count: agent.address_count,
                        })}
                      </Text>
                      {agent.pending_approval_count > 0 && (
                        <CountBadge count={agent.pending_approval_count} />
                      )}
                    </div>
                  </button>
                  {isSuspended && (
                    <div className={styles.cardActions}>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => setResumeTarget(agent)}
                      >
                        {t(locale, "common.resume")}
                      </Button>
                    </div>
                  )}
                </div>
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
                    className={cx(styles.card, styles.cardBody)}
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

      <ConfirmPopup
        open={resumeTarget !== null}
        title={t(locale, "common.resume")}
        message={
          resumeTarget === null
            ? ""
            : msg(locale, "C10", {
                agent: resumeTarget.name,
                reason:
                  resumeTarget.suspended_reason === null
                    ? ""
                    : codeLabel(
                        locale,
                        "suspended_reason",
                        resumeTarget.suspended_reason,
                      ),
              })
        }
        confirmLabel={msg(locale, "C10", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
        tone="primary"
        onClose={() => setResumeTarget(null)}
        onConfirm={() => void confirmResume()}
      />
    </div>
  );
}
