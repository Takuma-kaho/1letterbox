// The personal-address part of the "Send" tab in the agent popup (S03): a
// switch per connected personal address (on asks C11 first, off stops it), and
// for an allowed address, the recipients it may send to without approval
// (adding one asks C12 first).
// See docs/04_design/02_internal/04_screen_detail.md「3-7. S03 エージェント（大きめポップアップ）」
import { useCallback, useEffect, useState } from "react";
import type { AgentId } from "../../../src/shared/ids";
import {
  SendRuleRecipient,
  type ScreenMailConnection,
  type ScreenOutput,
} from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { Switch } from "../components/Switch";
import { Text } from "../components/Text";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./AgentDetailPopup.module.css";

type AgentDetail = ScreenOutput<"get_agent">;
type Pending =
  | {
      kind: "allow";
      address_id: ScreenMailConnection["address_id"];
      address: string;
    }
  | {
      kind: "widen";
      address_id: ScreenMailConnection["address_id"];
      address: string;
      recipient: string;
    };

export function PersonalSendingSection({
  agentId,
  agent,
  onChanged,
}: {
  agentId: AgentId;
  agent: AgentDetail;
  onChanged: () => Promise<void>;
}) {
  const { locale, api, showToast } = useApp();
  const [connections, setConnections] = useState<
    readonly ScreenMailConnection[]
  >([]);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    const res = await api.call("list_mail_connections", {});
    if (res.kind === "result" && res.result.data !== undefined)
      setConnections(
        res.result.data.connections.filter((c) => c.status !== "disconnected"),
      );
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  if (connections.length === 0) return null;

  async function done(ok: boolean) {
    showToast({
      message: msg(locale, ok ? "I05" : "E02"),
      tone: ok ? "success" : "danger",
    });
    await onChanged();
  }

  async function stop(addressId: ScreenMailConnection["address_id"]) {
    const res = await api.call("change_agent_permission", {
      agent_id: agentId,
      item: "personal_sender",
      action: "remove",
      value: { address_id: addressId },
    });
    await done(res.kind === "result" && res.result.status === "ok");
  }

  async function confirmPending() {
    if (pending === null) return;
    const current = pending;
    setPending(null);
    const res =
      current.kind === "allow"
        ? await api.call("allow_personal_sender", {
            agent_id: agentId,
            address_id: current.address_id,
          })
        : await api.call("add_personal_send_rule", {
            agent_id: agentId,
            address_id: current.address_id,
            recipient: current.recipient,
          });
    await done(res.kind === "result" && res.result.status === "ok");
  }

  async function removeRule(
    ruleId: AgentDetail["send_rules"][number]["rule_id"],
  ) {
    const res = await api.call("change_agent_permission", {
      agent_id: agentId,
      item: "send_rule",
      action: "remove",
      value: { rule_id: ruleId },
    });
    await done(res.kind === "result" && res.result.status === "ok");
  }

  const id = pending?.kind === "allow" ? "C11" : "C12";
  return (
    <div className={styles.stack}>
      <Text variant="sectionTitle" as="h3">
        {t(locale, "agent.sending.personalTitle")}
      </Text>
      {connections.map((c) => {
        const allowed = agent.personal_senders.some(
          (p) => p.address_id === c.address_id,
        );
        return (
          <div key={c.address_id} className={styles.stack}>
            <Switch
              checked={allowed}
              label={c.address}
              onChange={(next) => {
                if (next)
                  setPending({
                    kind: "allow",
                    address_id: c.address_id,
                    address: c.address,
                  });
                else void stop(c.address_id);
              }}
            />
            {allowed && (
              <PersonalRange
                rules={agent.send_rules.filter(
                  (r) =>
                    r.scope === "personal" && r.address_id === c.address_id,
                )}
                onAdd={(recipient) =>
                  setPending({
                    kind: "widen",
                    address_id: c.address_id,
                    address: c.address,
                    recipient,
                  })
                }
                onRemove={(ruleId) => void removeRule(ruleId)}
              />
            )}
          </div>
        );
      })}
      <ConfirmPopup
        open={pending !== null}
        title={
          pending?.kind === "widen"
            ? t(locale, "agent.sending.personalWiden")
            : t(locale, "agent.sending.personalAllow")
        }
        message={
          pending === null
            ? ""
            : msg(locale, id, { agent: agent.name, address: pending.address })
        }
        confirmLabel={msg(locale, id, undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
        onClose={() => setPending(null)}
        onConfirm={() => void confirmPending()}
      />
    </div>
  );
}

/** The recipients one personal address may send to without approval. */
function PersonalRange({
  rules,
  onAdd,
  onRemove,
}: {
  rules: AgentDetail["send_rules"];
  onAdd: (recipient: string) => void;
  onRemove: (ruleId: AgentDetail["send_rules"][number]["rule_id"]) => void;
}) {
  const { locale } = useApp();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  function add() {
    const parsed = SendRuleRecipient.safeParse(input);
    if (!parsed.success) {
      setError(t(locale, "agent.sending.recipientInvalid"));
      return;
    }
    setError(null);
    setInput("");
    onAdd(parsed.data);
  }

  return (
    <div className={styles.stack}>
      <Text variant="secondary" tone="muted">
        {rules.length === 0
          ? t(locale, "agent.sending.personalRangeEmpty")
          : t(locale, "agent.sending.personalRange")}
      </Text>
      {rules.length > 0 && (
        <div className={styles.ruleList}>
          {rules.map((rule) => (
            <div key={rule.rule_id} className={styles.ruleRow}>
              <Text variant="secondary" mono>
                {rule.recipient}
              </Text>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onRemove(rule.rule_id)}
              >
                {t(locale, "common.remove")}
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className={styles.inlineForm}>
        <Input
          label={t(locale, "agent.sending.recipient")}
          value={input}
          placeholder={t(locale, "agent.sending.recipientPlaceholder")}
          onChange={(e) => {
            setInput(e.target.value);
            if (error !== null) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={input.trim() === ""}
          onClick={add}
        >
          {t(locale, "common.add")}
        </Button>
      </div>
      {error !== null && <ErrorMessage message={error} />}
    </div>
  );
}
