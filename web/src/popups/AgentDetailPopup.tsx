// S03 Agent Detail popup (stages 5-6 scope: Addresses, Read scope, Sending,
// Auth codes, Other). Stage 7 personal sending & stage 8 activity come later.
// See docs/04_design/02_internal/04_screen_detail.md「3-7. S03 エージェント」
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  CONFIRM_MODES,
  LINK_MODES,
  MAIL_KINDS,
  SEND_ATTACHMENT_MODES,
  type ConfirmMode,
  type LinkMode,
  type MailKind,
  type SendAttachmentMode,
} from "../../../src/shared/codes";
import {
  DAILY_SEND_LIMIT_MAX,
  DAILY_SEND_LIMIT_MIN,
} from "../../../src/shared/config";
import { AgentId } from "../../../src/shared/ids";
import {
  SendRuleRecipient,
  type ScreenAddress,
  type ScreenOutput,
} from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import {
  DropdownMenu,
  type DropdownMenuItem,
} from "../components/DropdownMenu";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { Popup } from "../components/Popup";
import { Select } from "../components/Select";
import { StatusTag } from "../components/StatusTag";
import { Switch } from "../components/Switch";
import { Table } from "../components/Table";
import { Tabs } from "../components/Tabs";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import { makeRequestKey } from "../lib/api";
import { codeLabel, msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./AgentDetailPopup.module.css";
import { PersonalSendingSection } from "./PersonalSendingSection";

export type AgentDetailPopupProps = {
  agentId: string | undefined;
  initialTab?: string;
  onClose: () => void;
};

type AgentDetail = ScreenOutput<"get_agent">;
type AgentTab = "addresses" | "view_rules" | "sending" | "codes" | "other";
type ConfirmKind =
  | { kind: "revoke" }
  | { kind: "resume" }
  | { kind: "show_auth" }
  | { kind: "delete_address"; address: ScreenAddress };

function normalizeAgentTab(value: string | undefined): AgentTab {
  if (
    value === "addresses" ||
    value === "view_rules" ||
    value === "sending" ||
    value === "codes" ||
    value === "other"
  ) {
    return value;
  }
  return "addresses";
}

function parseConfirmMode(value: string): ConfirmMode | null {
  return CONFIRM_MODES.find((m) => m === value) ?? null;
}

function parseLinkMode(value: string): LinkMode | null {
  return LINK_MODES.find((m) => m === value) ?? null;
}

function parseSendAttachmentMode(value: string): SendAttachmentMode | null {
  return SEND_ATTACHMENT_MODES.find((m) => m === value) ?? null;
}

function parseMailKind(value: string): MailKind | null {
  return MAIL_KINDS.find((k) => k === value) ?? null;
}

export function AgentDetailPopup({
  agentId,
  initialTab,
  onClose,
}: AgentDetailPopupProps) {
  const { locale, api, navigate, summary, refreshSummary, showToast } =
    useApp();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [addresses, setAddresses] = useState<readonly ScreenAddress[]>([]);
  const [nameInput, setNameInput] = useState("");
  const [tab, setTab] = useState<AgentTab>(() => normalizeAgentTab(initialTab));
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const [newSender, setNewSender] = useState("");
  const [newKind, setNewKind] = useState("");
  const [newSendRecipient, setNewSendRecipient] = useState("");
  const [sendRuleError, setSendRuleError] = useState<string | null>(null);
  const [dailyLimitInput, setDailyLimitInput] = useState("");

  const parsedId = agentId === undefined ? null : AgentId.safeParse(agentId);
  const validId = parsedId !== null && parsedId.success ? parsedId.data : null;

  const load = useCallback(async () => {
    if (validId === null) return;
    const [agentRes, addrRes] = await Promise.all([
      api.call("get_agent", { agent_id: validId }),
      api.call("list_addresses", { agent_id: validId }),
    ]);
    if (
      agentRes.kind === "result" &&
      agentRes.result.status === "ok" &&
      agentRes.result.data !== undefined
    ) {
      setAgent(agentRes.result.data);
      setNameInput(agentRes.result.data.name);
      setDailyLimitInput(String(agentRes.result.data.daily_send_limit));
    }
    if (
      addrRes.kind === "result" &&
      addrRes.result.status === "ok" &&
      addrRes.result.data !== undefined
    ) {
      setAddresses(addrRes.result.data.addresses);
    }
  }, [api, validId]);

  useEffect(() => {
    setTab(normalizeAgentTab(initialTab));
  }, [initialTab]);

  useEffect(() => {
    if (validId === null) {
      setAgent(null);
      setAddresses([]);
      return;
    }
    void load();
  }, [validId, load]);

  if (agentId === undefined) return null;

  const otherAgents = (summary?.agents ?? []).filter(
    (a) => a.agent_id !== validId && a.status !== "revoked",
  );

  async function saveName() {
    if (validId === null || nameInput.trim().length === 0) return;
    const res = await api.call("rename_agent", {
      agent_id: validId,
      name: nameInput.trim(),
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, res.result.message_id) });
      await Promise.all([load(), refreshSummary()]);
    }
  }

  async function runConfirm() {
    if (confirm === null || validId === null) return;
    const current = confirm;
    setConfirm(null);
    if (current.kind === "revoke") {
      const res = await api.call("revoke_agent", { agent_id: validId });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, res.result.message_id) });
        await Promise.all([load(), refreshSummary()]);
      }
    } else if (current.kind === "resume") {
      const res = await api.call("resume_agent", { agent_id: validId });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, res.result.message_id) });
        await Promise.all([load(), refreshSummary()]);
      }
    } else if (current.kind === "show_auth") {
      const res = await api.call("change_agent_permission", {
        agent_id: validId,
        item: "auth_mails",
        action: "set",
        value: { mode: "shown" },
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, res.result.message_id) });
        await load();
      }
    } else {
      const res = await api.call("delete_address", {
        address_id: current.address.address_id,
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, res.result.message_id) });
        await Promise.all([load(), refreshSummary()]);
      }
    }
  }

  async function addViewRule() {
    if (validId === null) return;
    const sender = newSender.trim();
    const mailKind = parseMailKind(newKind);
    if (sender === "" && mailKind === null) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "view_rule",
      action: "add",
      value: {
        ...(sender !== "" ? { sender } : {}),
        ...(mailKind !== null ? { mail_kind: mailKind } : {}),
      },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      setNewSender("");
      setNewKind("");
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    }
  }

  async function addSendRule() {
    if (validId === null) return;
    const parsed = SendRuleRecipient.safeParse(newSendRecipient);
    if (!parsed.success) {
      setSendRuleError(t(locale, "agent.sending.recipientInvalid"));
      return;
    }
    setSendRuleError(null);
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "send_rule",
      action: "add",
      value: { scope: "dedicated", recipient: parsed.data },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      setNewSendRecipient("");
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    }
  }

  async function saveDailyLimit() {
    if (validId === null || agent === null) return;
    const parsed = Number.parseInt(dailyLimitInput.trim(), 10);
    if (
      !Number.isInteger(parsed) ||
      parsed < DAILY_SEND_LIMIT_MIN ||
      parsed > DAILY_SEND_LIMIT_MAX
    ) {
      setDailyLimitInput(String(agent.daily_send_limit));
      return;
    }
    if (parsed === agent.daily_send_limit) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "daily_send_limit",
      action: "set",
      value: { limit: parsed },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    }
  }

  function addressMenuItems(row: ScreenAddress): DropdownMenuItem[] {
    const items: DropdownMenuItem[] = [
      {
        id: "mail",
        label: t(locale, "agent.address.viewMail"),
        onSelect: () => {
          onClose();
          navigate(`/mail?address=${row.address_id}`);
        },
      },
    ];
    if (row.status === "active") {
      items.push({
        id: "pause",
        label: t(locale, "agent.address.pause"),
        onSelect: () => {
          void api
            .call("pause_address", {
              address_id: row.address_id,
              request_key: makeRequestKey(),
            })
            .then(async (res) => {
              if (res.kind === "result" && res.result.status === "ok") {
                showToast({
                  message: msg(locale, "I01"),
                  tone: "neutral",
                  actionLabel: t(locale, "common.undo"),
                  onAction: () => {
                    void api
                      .call("resume_address", {
                        address_id: row.address_id,
                        request_key: makeRequestKey(),
                      })
                      .then(() => load());
                  },
                });
                await load();
              }
            });
        },
      });
    } else {
      items.push({
        id: "resume",
        label: t(locale, "agent.address.resume"),
        onSelect: () => {
          void api
            .call("resume_address", {
              address_id: row.address_id,
              request_key: makeRequestKey(),
            })
            .then(async () => {
              showToast({ message: msg(locale, "I05") });
              await load();
            });
        },
      });
    }
    const target = otherAgents[0];
    if (target !== undefined) {
      items.push({
        id: "share",
        label: `${t(locale, "agent.address.share")} (${target.name})`,
        onSelect: () => {
          void api
            .call("share_address", {
              address_id: row.address_id,
              to_agent_id: target.agent_id,
            })
            .then(async () => {
              showToast({ message: msg(locale, "I05") });
              await load();
            });
        },
      });
      items.push({
        id: "transfer",
        label: `${t(locale, "agent.address.transfer")} (${target.name})`,
        onSelect: () => {
          void api
            .call("transfer_address", {
              address_id: row.address_id,
              to_agent_id: target.agent_id,
            })
            .then(async () => {
              showToast({ message: msg(locale, "I05") });
              await Promise.all([load(), refreshSummary()]);
            });
        },
      });
    }
    if (row.shared_with.length > 0) {
      items.push({
        id: "unshare",
        label: t(locale, "agent.address.unshare"),
        onSelect: () => {
          void api
            .call("unshare_agent_address", { address_id: row.address_id })
            .then(async () => {
              showToast({ message: msg(locale, "I05") });
              await load();
            });
        },
      });
    }
    const reported = row.services.find((s) => s.source === "reported");
    if (reported !== undefined) {
      items.push({
        id: "unregister",
        label: t(locale, "agent.address.unregister"),
        onSelect: () => {
          void api
            .call("unregister_service", {
              entry_id: reported.entry_id,
              request_key: makeRequestKey(),
            })
            .then(async () => {
              showToast({ message: msg(locale, "I05") });
              await load();
            });
        },
      });
    }
    items.push({
      id: "delete",
      label: t(locale, "agent.address.delete"),
      tone: "danger",
      onSelect: () => setConfirm({ kind: "delete_address", address: row }),
    });
    return items;
  }

  return (
    <Popup
      open
      onClose={onClose}
      title={agent?.name ?? t(locale, "common.loading")}
      size="lg"
      closeLabel={t(locale, "common.close")}
    >
      {agent === null ? (
        <Text variant="secondary" tone="muted">
          {t(locale, "common.loading")}
        </Text>
      ) : (
        <>
          <div className={styles.topRow}>
            <div className={styles.nameForm}>
              <Input
                label={t(locale, "agent.name")}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={
                  nameInput.trim() === agent.name || nameInput.trim() === ""
                }
                onClick={() => void saveName()}
              >
                {t(locale, "common.save")}
              </Button>
            </div>
            {agent.status !== "revoked" && (
              <Button
                variant="danger-ghost"
                size="sm"
                onClick={() => setConfirm({ kind: "revoke" })}
              >
                {t(locale, "agent.revoke")}
              </Button>
            )}
          </div>

          {agent.status === "suspended" && (
            <WarningBanner
              message={msg(locale, "W05", { agent: agent.name })}
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setConfirm({ kind: "resume" })}
                >
                  {t(locale, "common.resume")}
                </Button>
              }
            />
          )}

          <Tabs
            ariaLabel={agent.name}
            activeId={tab}
            onChange={(next) => {
              const normalized = normalizeAgentTab(next);
              setTab(normalized);
              navigate(`/agents/${agent.agent_id}?tab=${normalized}`);
            }}
            items={[
              { id: "addresses", label: t(locale, "agent.tab.addresses") },
              { id: "view_rules", label: t(locale, "agent.tab.viewRules") },
              { id: "sending", label: t(locale, "agent.tab.sending") },
              { id: "codes", label: t(locale, "agent.tab.codes") },
              { id: "other", label: t(locale, "agent.tab.other") },
            ]}
          />

          {tab === "addresses" &&
            (addresses.length === 0 ? (
              <EmptyState title={t(locale, "agent.address.empty")} />
            ) : (
              <Table
                columns={[
                  {
                    key: "address",
                    label: t(locale, "agent.address.colAddress"),
                  },
                  {
                    key: "service",
                    label: t(locale, "agent.address.colService"),
                  },
                  {
                    key: "status",
                    label: t(locale, "agent.address.colStatus"),
                  },
                  {
                    key: "shared",
                    label: t(locale, "agent.address.colShared"),
                  },
                  { key: "actions", label: "", align: "right" },
                ]}
                rows={addresses}
                rowKey={(r) => r.address_id}
                renderCell={(r, key) => {
                  if (key === "address") {
                    return (
                      <Text variant="secondary" mono>
                        {r.address}
                      </Text>
                    );
                  }
                  if (key === "service") {
                    const names = r.services
                      .map((s) => s.name)
                      .filter((n): n is string => n !== null);
                    return names.length === 0 ? "—" : names.join(", ");
                  }
                  if (key === "status") {
                    return (
                      <StatusTag
                        tone={r.status === "paused" ? "warning" : "neutral"}
                        icon={
                          r.status === "paused" ? (
                            <AlertTriangle size={12} strokeWidth={1.75} />
                          ) : (
                            <CheckCircle2 size={12} strokeWidth={1.75} />
                          )
                        }
                        label={codeLabel(locale, "address_status", r.status)}
                      />
                    );
                  }
                  if (key === "shared") {
                    return r.shared_with.length === 0
                      ? "—"
                      : r.shared_with.map((s) => s.name).join(", ");
                  }
                  return (
                    <DropdownMenu
                      triggerLabel={r.address}
                      items={addressMenuItems(r)}
                    />
                  );
                }}
              />
            ))}

          {tab === "view_rules" && (
            <div className={styles.stack}>
              <Switch
                label={t(locale, "agent.viewRules.authMails")}
                checked={agent.auth_mails === "shown"}
                onChange={(checked) => {
                  if (checked) {
                    setConfirm({ kind: "show_auth" });
                  } else if (validId !== null) {
                    void api
                      .call("change_agent_permission", {
                        agent_id: validId,
                        item: "auth_mails",
                        action: "set",
                        value: { mode: "hidden" },
                      })
                      .then(async () => {
                        showToast({ message: msg(locale, "I05") });
                        await load();
                      });
                  }
                }}
              />

              <div className={styles.inlineForm}>
                <Input
                  label={t(locale, "agent.viewRules.sender")}
                  value={newSender}
                  placeholder="news@example.com"
                  onChange={(e) => setNewSender(e.target.value)}
                />
                <Select
                  label={t(locale, "agent.viewRules.kind")}
                  value={newKind}
                  options={[
                    { value: "", label: t(locale, "common.none") },
                    ...MAIL_KINDS.map((k) => ({
                      value: k,
                      label: codeLabel(locale, "mail_kind", k),
                    })),
                  ]}
                  onChange={setNewKind}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={newSender.trim() === "" && newKind === ""}
                  onClick={() => void addViewRule()}
                >
                  {t(locale, "common.add")}
                </Button>
              </div>

              {agent.view_rules.length === 0 ? (
                <EmptyState title={t(locale, "agent.viewRules.empty")} />
              ) : (
                <div className={styles.ruleList}>
                  {agent.view_rules.map((rule) => (
                    <div key={rule.rule_id} className={styles.ruleRow}>
                      <Text variant="secondary" mono>
                        {[
                          rule.address,
                          rule.sender,
                          rule.service,
                          rule.mail_kind,
                        ]
                          .filter((v): v is string => v !== null)
                          .join(" · ")}
                      </Text>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          if (validId === null) return;
                          void api
                            .call("change_agent_permission", {
                              agent_id: validId,
                              item: "view_rule",
                              action: "remove",
                              value: { rule_id: rule.rule_id },
                            })
                            .then(async () => {
                              showToast({ message: msg(locale, "I05") });
                              await load();
                            });
                        }}
                      >
                        {t(locale, "common.remove")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "sending" && (
            <div className={styles.stack}>
              {validId !== null && (
                <PersonalSendingSection
                  agentId={validId}
                  agent={agent}
                  onChanged={load}
                />
              )}
              <Text variant="sectionTitle" as="h3">
                {t(locale, "agent.sending.rulesTitle")}
              </Text>
              <div className={styles.inlineForm}>
                <Input
                  label={t(locale, "agent.sending.recipient")}
                  value={newSendRecipient}
                  placeholder={t(locale, "agent.sending.recipientPlaceholder")}
                  onChange={(e) => {
                    setNewSendRecipient(e.target.value);
                    if (sendRuleError !== null) setSendRuleError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addSendRule();
                    }
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={newSendRecipient.trim() === ""}
                  onClick={() => void addSendRule()}
                >
                  {t(locale, "common.add")}
                </Button>
              </div>
              {sendRuleError !== null && (
                <ErrorMessage message={sendRuleError} />
              )}

              {agent.send_rules.filter((r) => r.scope === "dedicated")
                .length === 0 ? (
                <EmptyState title={t(locale, "agent.sending.rulesEmpty")} />
              ) : (
                <div className={styles.ruleList}>
                  {agent.send_rules
                    .filter((r) => r.scope === "dedicated")
                    .map((rule) => (
                      <div key={rule.rule_id} className={styles.ruleRow}>
                        <Text variant="secondary" mono>
                          {rule.recipient}
                        </Text>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            if (validId === null) return;
                            void api
                              .call("change_agent_permission", {
                                agent_id: validId,
                                item: "send_rule",
                                action: "remove",
                                value: { rule_id: rule.rule_id },
                              })
                              .then(async () => {
                                showToast({ message: msg(locale, "I05") });
                                await load();
                              });
                          }}
                        >
                          {t(locale, "common.remove")}
                        </Button>
                      </div>
                    ))}
                </div>
              )}

              <Input
                type="number"
                min={DAILY_SEND_LIMIT_MIN}
                max={DAILY_SEND_LIMIT_MAX}
                label={t(locale, "agent.sending.dailyLimit")}
                value={dailyLimitInput}
                onChange={(e) => setDailyLimitInput(e.target.value)}
                onBlur={() => void saveDailyLimit()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveDailyLimit();
                  }
                }}
              />

              <Select
                label={t(locale, "agent.sending.attachmentMode")}
                value={agent.send_attachment}
                options={SEND_ATTACHMENT_MODES.map((m) => ({
                  value: m,
                  label: codeLabel(locale, "send_attachment_mode", m),
                }))}
                onChange={(nextValue) => {
                  const mode = parseSendAttachmentMode(nextValue);
                  if (validId === null || mode === null) return;
                  void api
                    .call("change_agent_permission", {
                      agent_id: validId,
                      item: "send_attachment",
                      action: "set",
                      value: { mode },
                    })
                    .then(async () => {
                      showToast({ message: msg(locale, "I05") });
                      await load();
                    });
                }}
              />
            </div>
          )}

          {tab === "codes" &&
            (agent.confirm_settings.length === 0 ? (
              <EmptyState title={t(locale, "agent.codes.empty")} />
            ) : (
              <div className={styles.stack}>
                {agent.confirm_settings.map((setting) => (
                  <div key={setting.service_id} className={styles.ruleRow}>
                    <Text variant="body">{setting.service}</Text>
                    <Select
                      ariaLabel={setting.service}
                      value={setting.mode}
                      options={CONFIRM_MODES.map((m) => ({
                        value: m,
                        label: codeLabel(locale, "confirm_mode", m),
                      }))}
                      onChange={(nextValue) => {
                        const mode = parseConfirmMode(nextValue);
                        if (validId === null || mode === null) return;
                        void api
                          .call("change_agent_permission", {
                            agent_id: validId,
                            item: "confirm",
                            action: "set",
                            value: { service_id: setting.service_id, mode },
                          })
                          .then(async () => {
                            showToast({ message: msg(locale, "I05") });
                            await load();
                          });
                      }}
                    />
                  </div>
                ))}
              </div>
            ))}

          {tab === "other" && (
            <Select
              label={t(locale, "agent.other.links")}
              value={agent.links}
              options={LINK_MODES.map((m) => ({
                value: m,
                label: codeLabel(locale, "link_mode", m),
              }))}
              onChange={(nextValue) => {
                const mode = parseLinkMode(nextValue);
                if (validId === null || mode === null) return;
                void api
                  .call("change_agent_permission", {
                    agent_id: validId,
                    item: "links",
                    action: "set",
                    value: { mode },
                  })
                  .then(async () => {
                    showToast({ message: msg(locale, "I05") });
                    await load();
                  });
              }}
            />
          )}

          <ConfirmPopup
            open={confirm !== null}
            title={
              confirm === null
                ? ""
                : confirm.kind === "revoke"
                  ? t(locale, "agent.revoke")
                  : confirm.kind === "resume"
                    ? t(locale, "common.resume")
                    : confirm.kind === "show_auth"
                      ? t(locale, "agent.viewRules.authMails")
                      : t(locale, "agent.address.delete")
            }
            message={
              confirm === null
                ? ""
                : confirm.kind === "revoke"
                  ? msg(locale, "C03", { agent: agent.name })
                  : confirm.kind === "resume"
                    ? msg(locale, "C10", {
                        agent: agent.name,
                        reason:
                          agent.suspended_reason === null
                            ? ""
                            : codeLabel(
                                locale,
                                "suspended_reason",
                                agent.suspended_reason,
                              ),
                      })
                    : confirm.kind === "show_auth"
                      ? msg(locale, "C09", { agent: agent.name })
                      : msg(locale, "C01")
            }
            confirmLabel={
              confirm === null
                ? ""
                : confirm.kind === "revoke"
                  ? msg(locale, "C03", undefined, "confirm")
                  : confirm.kind === "resume"
                    ? msg(locale, "C10", undefined, "confirm")
                    : confirm.kind === "show_auth"
                      ? msg(locale, "C09", undefined, "confirm")
                      : msg(locale, "C01", undefined, "confirm")
            }
            cancelLabel={t(locale, "common.cancel")}
            tone={
              confirm?.kind === "resume" || confirm?.kind === "show_auth"
                ? "primary"
                : "danger"
            }
            onClose={() => setConfirm(null)}
            onConfirm={() => void runConfirm()}
          />
        </>
      )}
    </Popup>
  );
}
