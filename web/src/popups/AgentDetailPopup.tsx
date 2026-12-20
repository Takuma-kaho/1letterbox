import { PlanHold } from "../hosted/PlanHold";
// S03 Agent Detail popup: persistent top Agent Card identity header (with
// clickable Avatar picker and inline rename), left sidebar separating individual
// addresses and agent-wide settings, and hairline-grouped minimal controls.
// See docs/04_design/02_internal/04_screen_detail.md「3-7. S03 エージェント」
import {
  Camera,
  ChevronRight,
  Copy,
  ExternalLink,
  Mail,
  Pencil,
  Play,
  Plus,
  Send,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { systemClock } from "../../../src/shared/clock";
import {
  ATTACHMENT_MODES,
  MAIL_KINDS,
  type AttachmentMode,
  type ConfirmMode,
  type LinkMode,
  type MailKind,
  type SendAttachmentMode,
} from "../../../src/shared/codes";
import {
  DAILY_SEND_LIMIT_MAX,
  DAILY_SEND_LIMIT_MIN,
} from "../../../src/shared/config";
import {
  AgentId,
  type AddressId,
  type LedgerEntryId,
} from "../../../src/shared/ids";
import {
  AttachmentSender,
  SendRuleRecipient,
  ServiceDomainInput,
  type AgentAvatarInput,
  type ScreenAddress,
  type ScreenMailConnection,
  type ScreenOutput,
} from "../../../src/shared/screen-api";
import { AddButton } from "../components/AddButton";
import { Popup } from "../components/Popup";
import { Input } from "../components/Input";
import { AgentAvatar } from "../components/AgentAvatar";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModalShell } from "../components/ModalShell";
import { SegmentedControl } from "../components/SegmentedControl";
import { Select } from "../components/Select";
import { ServiceIcon } from "../components/ServiceIcon";
import { Switch } from "../components/Switch";
import { cx } from "../components/cx";
import { makeRequestKey } from "../lib/api";
import { codeLabel, msg, t } from "../lib/i18n";
import { formatRelativeTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import { AgentAvatarPicker } from "./AgentAvatarPicker";
import styles from "./AgentDetailPopup.module.css";

export type AgentDetailPopupProps = {
  agentId: string | undefined;
  initialTab?: string;
  onClose: () => void;
};

type AgentDetail = ScreenOutput<"get_agent">;
type NavKey = `addr:${string}` | "sending" | "security" | "manage";

type ConfirmKind =
  | { kind: "revoke" }
  | { kind: "resume" }
  | { kind: "show_auth" }
  | { kind: "delete_address"; address: ScreenAddress }
  | {
      kind: "transfer_address";
      address: ScreenAddress;
      targetId: AgentId;
      targetName: string;
    }
  | { kind: "allow_personal_send"; addressId: AddressId; address: string }
  | {
      kind: "widen_personal_send";
      addressId: AddressId;
      address: string;
      recipient: string;
    };

function parseMailKind(value: string): MailKind | null {
  return MAIL_KINDS.find((k) => k === value) ?? null;
}

function shortenAddress(address: string): string {
  const at = address.indexOf("@");
  if (at === -1 || address.length <= 22) return address;
  const local = address.slice(0, at);
  return `${local}@…`;
}

function formatDate(iso: string, locale: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  try {
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 10);
  }
}

function parseDomainsText(
  raw: string,
): { ok: true; domains: string[] } | { ok: false } {
  const parts = raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const domains: string[] = [];
  for (const part of parts) {
    const parsed = ServiceDomainInput.safeParse(part);
    if (!parsed.success) return { ok: false };
    if (!domains.includes(parsed.data)) domains.push(parsed.data);
  }
  return { ok: true, domains };
}

function initialNavFor(
  tab: string | undefined,
  addresses: readonly ScreenAddress[],
): NavKey {
  if (tab === "sending") return "sending";
  if (tab === "security" || tab === "view_rules" || tab === "other") {
    return "security";
  }
  if (tab === "manage") return "manage";
  if (tab !== undefined && tab.startsWith("addr:")) {
    const targetId = tab.slice(5);
    if (addresses.some((a) => a.address_id === targetId)) {
      return `addr:${targetId}`;
    }
  }
  const first = addresses[0];
  return first !== undefined ? `addr:${first.address_id}` : "sending";
}

export function AgentDetailPopup({
  agentId,
  initialTab,
  onClose,
}: AgentDetailPopupProps) {
  const { locale, api, navigate, summary, refreshSummary, showToast } =
    useApp();
  const titleId = useId();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [addresses, setAddresses] = useState<readonly ScreenAddress[]>([]);
  const [connections, setConnections] = useState<
    readonly ScreenMailConnection[]
  >([]);
  const [activeNav, setActiveNav] = useState<NavKey>("sending");
  const [navInitialized, setNavInitialized] = useState(false);

  // Header edits
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  // Confirm modal
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);

  // Per-address UI states
  const [addingService, setAddingService] = useState(false);
  const [editingServiceEntryId, setEditingServiceEntryId] =
    useState<LedgerEntryId | null>(null);
  const [svcNameInput, setSvcNameInput] = useState("");
  const [svcDomainsInput, setSvcDomainsInput] = useState("");
  const [svcError, setSvcError] = useState<string | null>(null);

  const [pendingFilterFor, setPendingFilterFor] = useState<
    Record<string, boolean>
  >({});
  const [addingFilter, setAddingFilter] = useState(false);
  const [filterSender, setFilterSender] = useState("");
  const [filterKind, setFilterKind] = useState("");

  const [addressDialog, setAddressDialog] = useState<
    "issue" | "gmail" | "stop" | null
  >(null);
  const [issueService, setIssueService] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState("");
  const [shareTargetId, setShareTargetId] = useState("");
  const [transferTargetId, setTransferTargetId] = useState("");

  // Connected-account sending add form
  const [addingConnRecipient, setAddingConnRecipient] = useState(false);
  const [connRecipientInput, setConnRecipientInput] = useState("");
  const [connRecipientError, setConnRecipientError] = useState<string | null>(
    null,
  );

  // Dedicated sending policy form
  const [addingAttachmentSender, setAddingAttachmentSender] = useState(false);
  const [attachmentSenderInput, setAttachmentSenderInput] = useState("");
  const [attachmentSenderError, setAttachmentSenderError] = useState<
    string | null
  >(null);
  const [addingDedRecipient, setAddingDedRecipient] = useState(false);
  const [dedRecipientInput, setDedRecipientInput] = useState("");
  const [dedRecipientError, setDedRecipientError] = useState<string | null>(
    null,
  );
  const [dailyLimitInput, setDailyLimitInput] = useState("");

  const parsedId = agentId === undefined ? null : AgentId.safeParse(agentId);
  const validId = parsedId !== null && parsedId.success ? parsedId.data : null;

  const load = useCallback(async () => {
    if (validId === null) return;
    const [agentRes, addrRes, connRes] = await Promise.all([
      api.call("get_agent", { agent_id: validId }),
      api.call("list_addresses", { agent_id: validId, include_personal: true }),
      api.call("list_mail_connections", {}),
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
    let nextAddresses: readonly ScreenAddress[] = [];
    if (
      addrRes.kind === "result" &&
      addrRes.result.status === "ok" &&
      addrRes.result.data !== undefined
    ) {
      const dedicated = addrRes.result.data.addresses.filter(
        (a) => a.kind === "dedicated",
      );
      const personal = addrRes.result.data.addresses.filter(
        (a) => a.kind === "personal",
      );
      nextAddresses = [...dedicated, ...personal];
      setAddresses(nextAddresses);
    }
    if (
      connRes.kind === "result" &&
      connRes.result.status === "ok" &&
      connRes.result.data !== undefined
    ) {
      setConnections(
        connRes.result.data.connections.filter(
          (c) => c.status !== "disconnected",
        ),
      );
    }
    return nextAddresses;
  }, [api, validId]);

  useEffect(() => {
    setNavInitialized(false);
    setEditingName(false);
    setPickerOpen(false);
    setAddingService(false);
    setEditingServiceEntryId(null);
    setAddingFilter(false);
    setAddingConnRecipient(false);
    setAddingDedRecipient(false);
    setPendingFilterFor({});
    setAddressDialog(null);
    if (validId === null) {
      setAgent(null);
      setAddresses([]);
      setConnections([]);
      return;
    }
    void load().then((loaded) => {
      const list = (loaded ?? []).filter(
        (a) => a.kind === "dedicated" || initialTab === "addr:" + a.address_id,
      );
      setActiveNav(initialNavFor(initialTab, list));
      setNavInitialized(true);
    });
  }, [validId, initialTab, load]);

  // If the selected address was deleted or transferred, keep nav valid.
  useEffect(() => {
    if (!navInitialized) return;
    if (activeNav.startsWith("addr:")) {
      const id = activeNav.slice(5);
      if (!addresses.some((a) => a.address_id === id)) {
        const first = addresses.find((a) => a.kind === "dedicated");
        setActiveNav(
          first !== undefined ? `addr:${first.address_id}` : "sending",
        );
      }
    }
  }, [activeNav, addresses, navInitialized]);

  // Escape closes layered dialogs cleanly (picker -> name edit -> popup).
  useEffect(() => {
    if (agentId === undefined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (confirm !== null || addressDialog !== null) return;
      if (pickerOpen) {
        setPickerOpen(false);
      } else if (editingName) {
        setEditingName(false);
        if (agent !== null) setNameInput(agent.name);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    agentId,
    addressDialog,
    confirm,
    pickerOpen,
    editingName,
    agent,
    onClose,
  ]);

  const otherAgents = useMemo(
    () =>
      (summary?.agents ?? []).filter(
        (a) => a.agent_id !== validId && a.status !== "revoked",
      ),
    [summary, validId],
  );

  useEffect(() => {
    const first = otherAgents[0];
    if (first === undefined) {
      setShareTargetId("");
      setTransferTargetId("");
      return;
    }
    if (!otherAgents.some((a) => a.agent_id === shareTargetId)) {
      setShareTargetId(first.agent_id);
    }
    if (!otherAgents.some((a) => a.agent_id === transferTargetId)) {
      setTransferTargetId(first.agent_id);
    }
  }, [otherAgents, shareTargetId, transferTargetId]);

  if (agentId === undefined) return null;

  const isRevoked = agent?.status === "revoked";

  function selectNav(next: NavKey) {
    setActiveNav(next);
    setAddingService(false);
    setEditingServiceEntryId(null);
    setSvcError(null);
    setAddingFilter(false);
    setAddingConnRecipient(false);
    setConnRecipientError(null);
    setAddingDedRecipient(false);
    setDedRecipientError(null);
    if (agent !== null && !next.startsWith("addr:")) {
      navigate(`/agents/${agent.agent_id}?tab=${next}`);
    }
  }

  const dedicated = addresses.filter((a) => a.kind === "dedicated");
  const gmail = addresses.filter(
    (a) =>
      a.kind === "personal" &&
      connections.some(
        (c) =>
          c.address_id === a.address_id &&
          !c.plan_hold &&
          (c.status === "connected" || c.send_status === "connected"),
      ),
  );
  function assigned(id: AddressId) {
    return (
      agent?.view_rules.some((r) => r.address_id === id) ||
      agent?.personal_senders.some((r) => r.address_id === id)
    );
  }
  const visibleGmail = addresses.filter(
    (a) =>
      a.kind === "personal" &&
      (assigned(a.address_id) || activeNav === "addr:" + a.address_id) &&
      connections.some((c) => !c.plan_hold && c.address_id === a.address_id),
  );
  function openConnections() {
    setAddressDialog(null);
    navigate("/settings?tab=connections");
  }
  async function issueAddress() {
    if (issuing || !validId || issueService.trim().length > 100) return;
    setIssuing(true);
    setIssueError("");
    const service = issueService.trim();
    const outcome = await api.call("create_agent_address", {
      agent_id: validId,
      ...(service ? { service } : {}),
    });
    if (
      outcome.kind === "result" &&
      outcome.result.status === "ok" &&
      outcome.result.data
    ) {
      const created = outcome.result.data;
      const updated = await load();
      setAddressDialog(null);
      if (updated?.some((addr) => addr.address_id === created.address_id))
        selectNav(`addr:${created.address_id}`);
      else showToast({ message: created.address });
      void refreshSummary();
    } else {
      setIssueError(
        outcome.kind === "result" && outcome.result.status === "address_limit"
          ? t(locale, "agent.address.limit")
          : msg(locale, "E02"),
      );
    }
    setIssuing(false);
  }

  async function saveName() {
    if (validId === null || agent === null) return;
    const trimmed = nameInput.trim();
    if (trimmed.length === 0 || trimmed === agent.name) {
      setEditingName(false);
      setNameInput(agent.name);
      return;
    }
    const res = await api.call("rename_agent", {
      agent_id: validId,
      name: trimmed,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      setEditingName(false);
      showToast({ message: msg(locale, res.result.message_id) });
      await Promise.all([load(), refreshSummary()]);
    }
  }

  async function saveAvatar(next: AgentAvatarInput) {
    if (validId === null) return;
    setSavingAvatar(true);
    const res = await api.call("set_agent_avatar", {
      agent_id: validId,
      avatar: next,
    });
    setSavingAvatar(false);
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, res.result.message_id) });
      await Promise.all([load(), refreshSummary()]);
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  async function copyAddress(address: string) {
    await navigator.clipboard?.writeText(address);
    showToast({ message: t(locale, "common.copied") });
  }

  async function toggleAddressPause(addr: ScreenAddress) {
    if (addr.status === "active") {
      const res = await api.call("pause_address", {
        address_id: addr.address_id,
        request_key: makeRequestKey(),
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({
          message: msg(locale, "I01"),
          tone: "neutral",
          actionLabel: t(locale, "common.undo"),
          onAction: () => {
            void api
              .call("resume_address", {
                address_id: addr.address_id,
                request_key: makeRequestKey(),
              })
              .then(() => load());
          },
        });
        await load();
      }
    } else {
      const res = await api.call("resume_address", {
        address_id: addr.address_id,
        request_key: makeRequestKey(),
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, "I05") });
        await load();
      }
    }
  }

  async function saveNewService(addrId: AddressId) {
    if (validId === null) return;
    const trimmed = svcNameInput.trim();
    if (trimmed === "") return;
    const parsedDomains = parseDomainsText(svcDomainsInput);
    if (!parsedDomains.ok) {
      setSvcError(t(locale, "agent.service.invalidDomain"));
      return;
    }
    setSvcError(null);
    const res = await api.call("add_address_service", {
      agent_id: validId,
      address_id: addrId,
      name: trimmed,
      domains: parsedDomains.domains,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      setAddingService(false);
      setSvcNameInput("");
      setSvcDomainsInput("");
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  async function saveEditedService(entryId: LedgerEntryId) {
    const trimmed = svcNameInput.trim();
    if (trimmed === "") return;
    const parsedDomains = parseDomainsText(svcDomainsInput);
    if (!parsedDomains.ok) {
      setSvcError(t(locale, "agent.service.invalidDomain"));
      return;
    }
    setSvcError(null);
    const res = await api.call("update_address_service", {
      entry_id: entryId,
      name: trimmed,
      domains: parsedDomains.domains,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      setEditingServiceEntryId(null);
      setSvcNameInput("");
      setSvcDomainsInput("");
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  async function removeService(entryId: LedgerEntryId) {
    const res = await api.call("remove_address_service", { entry_id: entryId });
    if (res.kind === "result" && res.result.status === "ok") {
      setEditingServiceEntryId(null);
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  async function setServiceConfirmMode(
    serviceId: NonNullable<ScreenAddress["services"][number]["service_id"]>,
    mode: ConfirmMode,
  ) {
    if (validId === null) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "confirm",
      action: "set",
      value: { service_id: serviceId, mode },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  async function toggleAddressRead(addr: ScreenAddress, nextChecked: boolean) {
    if (validId === null || agent === null) return;
    const addrRules = agent.view_rules.filter(
      (r) => r.address_id === addr.address_id,
    );
    if (nextChecked) {
      if (addrRules.length === 0) {
        const res = await api.call("change_agent_permission", {
          agent_id: validId,
          item: "view_rule",
          action: "add",
          value: { address_id: addr.address_id },
        });
        if (res.kind === "result" && res.result.status === "ok") {
          setPendingFilterFor((prev) => ({
            ...prev,
            [addr.address_id]: false,
          }));
          showToast({ message: msg(locale, "I05") });
          await load();
        }
      }
    } else {
      for (const rule of addrRules) {
        await api.call("change_agent_permission", {
          agent_id: validId,
          item: "view_rule",
          action: "remove",
          value: { rule_id: rule.rule_id },
        });
      }
      setPendingFilterFor((prev) => ({ ...prev, [addr.address_id]: false }));
      setAddingFilter(false);
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  async function setAddressReadMode(
    addr: ScreenAddress,
    mode: "all" | "filtered",
  ) {
    if (validId === null || agent === null) return;
    const addrRules = agent.view_rules.filter(
      (r) => r.address_id === addr.address_id,
    );
    const unrestricted = addrRules.filter(
      (r) => r.sender === null && r.service_id === null && r.mail_kind === null,
    );
    const filtered = addrRules.filter(
      (r) => r.sender !== null || r.service_id !== null || r.mail_kind !== null,
    );

    if (mode === "all") {
      setPendingFilterFor((prev) => ({ ...prev, [addr.address_id]: false }));
      setAddingFilter(false);
      if (unrestricted.length === 0) {
        await api.call("change_agent_permission", {
          agent_id: validId,
          item: "view_rule",
          action: "add",
          value: { address_id: addr.address_id },
        });
      }
      for (const rule of filtered) {
        await api.call("change_agent_permission", {
          agent_id: validId,
          item: "view_rule",
          action: "remove",
          value: { rule_id: rule.rule_id },
        });
      }
      showToast({ message: msg(locale, "I05") });
      await load();
    } else {
      setPendingFilterFor((prev) => ({ ...prev, [addr.address_id]: true }));
      if (filtered.length > 0 && unrestricted.length > 0) {
        for (const rule of unrestricted) {
          await api.call("change_agent_permission", {
            agent_id: validId,
            item: "view_rule",
            action: "remove",
            value: { rule_id: rule.rule_id },
          });
        }
        showToast({ message: msg(locale, "I05") });
        await load();
      }
    }
  }

  async function addAddressFilterRule(addr: ScreenAddress) {
    if (validId === null || agent === null) return;
    const sender = filterSender.trim();
    const mailKind = parseMailKind(filterKind);
    if (sender === "" && mailKind === null) return;

    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "view_rule",
      action: "add",
      value: {
        address_id: addr.address_id,
        ...(sender !== "" ? { sender } : {}),
        ...(mailKind !== null ? { mail_kind: mailKind } : {}),
      },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      // Remove any unrestricted rule on this address so filtering takes effect.
      const unrestricted = agent.view_rules.filter(
        (r) =>
          r.address_id === addr.address_id &&
          r.sender === null &&
          r.service_id === null &&
          r.mail_kind === null,
      );
      for (const rule of unrestricted) {
        await api.call("change_agent_permission", {
          agent_id: validId,
          item: "view_rule",
          action: "remove",
          value: { rule_id: rule.rule_id },
        });
      }
      setFilterSender("");
      setFilterKind("");
      setAddingFilter(false);
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    }
  }

  /**
   * Tell the user a removal is done (I22, I23), with Undo that puts the same
   * thing back. Removals that are easy to undo run without a confirm.
   */
  function showUndoToast(
    messageId: "I22" | "I23",
    undo: () => Promise<unknown>,
  ) {
    showToast({
      message: msg(locale, messageId),
      tone: "neutral",
      actionLabel: t(locale, "common.undo"),
      onAction: () => {
        void undo().then(() => load());
      },
    });
  }

  async function removeViewRule(rule: AgentDetail["view_rules"][number]) {
    if (validId === null) return;
    const agentId = validId;
    const res = await api.call("change_agent_permission", {
      agent_id: agentId,
      item: "view_rule",
      action: "remove",
      value: { rule_id: rule.rule_id },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showUndoToast("I22", () =>
        api.call("change_agent_permission", {
          agent_id: agentId,
          item: "view_rule",
          action: "add",
          value: {
            ...(rule.address_id !== null && { address_id: rule.address_id }),
            ...(rule.sender !== null && { sender: rule.sender }),
            ...(rule.service_id !== null && { service_id: rule.service_id }),
            ...(rule.mail_kind !== null && { mail_kind: rule.mail_kind }),
          },
        }),
      );
      await load();
    }
  }

  async function addDedicatedSendRule() {
    if (validId === null) return;
    const parsed = SendRuleRecipient.safeParse(dedRecipientInput);
    if (!parsed.success) {
      setDedRecipientError(t(locale, "agent.sending.recipientInvalid"));
      return;
    }
    setDedRecipientError(null);
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "send_rule",
      action: "add",
      value: { scope: "dedicated", recipient: parsed.data },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      setDedRecipientInput("");
      setAddingDedRecipient(false);
      showToast({ message: msg(locale, res.result.message_id) });
      await load();
    }
  }

  async function setAttachmentRule(sender: string, mode: AttachmentMode) {
    if (validId === null) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "attachment",
      action: "set",
      value: { sender, mode },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  async function addAttachmentRule() {
    const parsed = AttachmentSender.safeParse(attachmentSenderInput);
    if (!parsed.success) {
      setAttachmentSenderError(t(locale, "agent.sending.recipientInvalid"));
      return;
    }
    setAttachmentSenderError(null);
    await setAttachmentRule(parsed.data, "provide");
    setAttachmentSenderInput("");
    setAddingAttachmentSender(false);
  }

  async function removeAttachmentRule(
    rule: AgentDetail["attachment_rules"][number],
  ) {
    if (validId === null) return;
    const agentId = validId;
    const res = await api.call("change_agent_permission", {
      agent_id: agentId,
      item: "attachment",
      action: "remove",
      value: { sender: rule.sender },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showUndoToast("I22", () =>
        api.call("change_agent_permission", {
          agent_id: agentId,
          item: "attachment",
          action: "set",
          value: { sender: rule.sender, mode: rule.mode },
        }),
      );
      await load();
    }
  }

  async function removeSendRule(rule: AgentDetail["send_rules"][number]) {
    if (validId === null) return;
    const agentId = validId;
    const res = await api.call("change_agent_permission", {
      agent_id: agentId,
      item: "send_rule",
      action: "remove",
      value: { rule_id: rule.rule_id },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showUndoToast("I22", () =>
        api.call("change_agent_permission", {
          agent_id: agentId,
          item: "send_rule",
          action: "add",
          value: { scope: "dedicated", recipient: rule.recipient },
        }),
      );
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

  async function setAttachmentMode(mode: SendAttachmentMode) {
    if (validId === null) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "send_attachment",
      action: "set",
      value: { mode },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  async function setLinkMode(mode: LinkMode) {
    if (validId === null) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "links",
      action: "set",
      value: { mode },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  async function shareWithSelectedAgent(addr: ScreenAddress) {
    const parsedTarget = AgentId.safeParse(shareTargetId);
    if (!parsedTarget.success) return;
    const res = await api.call("share_agent_address", {
      address_id: addr.address_id,
      to_agent_id: parsedTarget.data,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  async function unshareSingleAgent(addr: ScreenAddress, targetId: AgentId) {
    const res = await api.call("unshare_agent_address", {
      address_id: addr.address_id,
      agent_id: targetId,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showUndoToast("I23", () =>
        api.call("share_agent_address", {
          address_id: addr.address_id,
          to_agent_id: targetId,
        }),
      );
      await load();
    }
  }

  async function stopAccess() {
    if (!validId || !selectedAddress || selectedAddress.kind !== "personal")
      return;
    setAddressDialog(null);
    const result = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "personal_access",
      action: "remove",
      value: { address_id: selectedAddress.address_id },
    });
    if (result.kind !== "result" || result.result.status !== "ok") {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
      return;
    }
    selectNav(initialNavFor(undefined, dedicated));
    await load();
    showToast({ message: msg(locale, "I05") });
  }

  async function stopPersonalSend(addressId: AddressId) {
    if (validId === null) return;
    const res = await api.call("change_agent_permission", {
      agent_id: validId,
      item: "personal_sender",
      action: "remove",
      value: { address_id: addressId },
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  function requestAddConnectedRecipient(addr: ScreenAddress) {
    const parsed = SendRuleRecipient.safeParse(connRecipientInput);
    if (!parsed.success) {
      setConnRecipientError(t(locale, "agent.sending.recipientInvalid"));
      return;
    }
    setConnRecipientError(null);
    setConfirm({
      kind: "widen_personal_send",
      addressId: addr.address_id,
      address: addr.address,
      recipient: parsed.data,
    });
  }

  async function pauseAgent() {
    if (validId === null) return;
    const res = await api.call("pause_agent", { agent_id: validId });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, res.result.message_id) });
      await Promise.all([load(), refreshSummary()]);
    }
  }

  async function resumeAgent() {
    if (validId === null) return;
    const res = await api.call("resume_agent", { agent_id: validId });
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
      await resumeAgent();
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
    } else if (current.kind === "delete_address") {
      const res = await api.call("delete_address", {
        address_id: current.address.address_id,
        request_key: makeRequestKey(),
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, res.result.message_id) });
        await Promise.all([load(), refreshSummary()]);
      }
    } else if (current.kind === "transfer_address") {
      const res = await api.call("transfer_agent_address", {
        address_id: current.address.address_id,
        to_agent_id: current.targetId,
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, res.result.message_id) });
        await Promise.all([load(), refreshSummary()]);
      }
    } else if (current.kind === "allow_personal_send") {
      const res = await api.call("allow_personal_sender", {
        agent_id: validId,
        address_id: current.addressId,
      });
      if (res.kind === "result" && res.result.status === "ok") {
        showToast({ message: msg(locale, "I05") });
        await load();
      } else {
        showToast({ message: msg(locale, "E02"), tone: "danger" });
      }
    } else {
      const res = await api.call("add_personal_send_rule", {
        agent_id: validId,
        address_id: current.addressId,
        recipient: current.recipient,
      });
      if (res.kind === "result" && res.result.status === "ok") {
        setConnRecipientInput("");
        setAddingConnRecipient(false);
        showToast({ message: msg(locale, "I05") });
        await load();
      } else {
        showToast({ message: msg(locale, "E02"), tone: "danger" });
      }
    }
  }

  const selectedAddress = activeNav.startsWith("addr:")
    ? (addresses.find((a) => a.address_id === activeNav.slice(5)) ?? null)
    : null;

  const globalViewRules = (agent?.view_rules ?? []).filter(
    (r) => r.address_id === null,
  );
  const dedicatedSendRules = (agent?.send_rules ?? []).filter(
    (r) => r.scope === "dedicated",
  );

  function renderAddressPane(addr: ScreenAddress) {
    if (agent === null) return null;
    const isConnected = addr.kind === "personal";
    const isOwned = !isConnected && addr.owner_agent_id === validId;
    const connection = isConnected
      ? connections.find((c) => c.address_id === addr.address_id)
      : undefined;
    const providerLabel =
      connection !== undefined
        ? codeLabel(locale, "mail_service", connection.mail_service)
        : t(locale, "approvals.connectedAccount");

    const visibleServices = addr.services.filter(
      (
        s,
      ): s is typeof s & {
        service_id: NonNullable<typeof s.service_id>;
        name: string;
      } => s.service_id !== null && s.name !== null,
    );

    const addrViewRules = agent.view_rules.filter(
      (r) => r.address_id === addr.address_id,
    );
    const unrestrictedRules = addrViewRules.filter(
      (r) => r.sender === null && r.service_id === null && r.mail_kind === null,
    );
    const filterRules = addrViewRules.filter(
      (r) => r.sender !== null || r.service_id !== null || r.mail_kind !== null,
    );
    const readEnabled = addrViewRules.length > 0;
    const readMode: "all" | "filtered" =
      pendingFilterFor[addr.address_id] === true ||
      (unrestrictedRules.length === 0 && filterRules.length > 0)
        ? "filtered"
        : "all";

    const personalSendAllowed = agent.personal_senders.some(
      (p) => p.address_id === addr.address_id,
    );
    const personalSendRules = agent.send_rules.filter(
      (r) => r.scope === "personal" && r.address_id === addr.address_id,
    );

    const shareableAgents = otherAgents.filter(
      (other) => !addr.shared_with.some((s) => s.agent_id === other.agent_id),
    );
    const effectiveShareTarget = shareableAgents.some(
      (a) => a.agent_id === shareTargetId,
    )
      ? shareTargetId
      : (shareableAgents[0]?.agent_id ?? "");

    return (
      <div className={styles.paneStack}>
        {/* Address Header Bar */}
        <div className={styles.addrTopBar}>
          <div className={styles.addrTopMain}>
            <span className={styles.addrTitleMono}>{addr.address}</span>
            <button
              type="button"
              aria-label={t(locale, "common.copy")}
              title={t(locale, "common.copy")}
              className={styles.subtleIconBtn}
              onClick={() => void copyAddress(addr.address)}
            >
              <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
            </button>
            {isConnected ? (
              <span className={styles.pillConnected}>
                {connection?.mail_service === "gmail" && (
                  <ServiceIcon brand="gmail" bare size="xs" />
                )}
                <span>{providerLabel}</span>
              </span>
            ) : addr.status === "paused" ? (
              <span className={styles.pillPaused}>
                {codeLabel(locale, "address_status", "paused")}
              </span>
            ) : null}
          </div>

          <div className={styles.addrTopActions}>
            <button
              type="button"
              className={styles.linkActionBtn}
              onClick={() => {
                onClose();
                navigate(`/mail?address=${addr.address_id}`);
              }}
            >
              <span>{t(locale, "agent.address.viewMail")}</span>
              <ExternalLink size={12} strokeWidth={1.8} aria-hidden="true" />
            </button>
            {addr.plan_hold && addr.kind === "dedicated" ? (
              <PlanHold
                id={addr.address_id}
                plan={addr.plan_hold}
                refresh={load}
              />
            ) : (
              isOwned &&
              !isRevoked && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void toggleAddressPause(addr)}
                >
                  {addr.status === "active"
                    ? t(locale, "agent.address.pause")
                    : t(locale, "agent.address.resume")}
                </Button>
              )
            )}
          </div>
        </div>

        {/* Section 1: Services & Verification Codes */}
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionHeading}>
              {t(locale, "agent.section.services")}
            </h3>
            {!isRevoked && !addingService && (isOwned || isConnected) && (
              <button
                type="button"
                className={styles.sectionAddBtn}
                onClick={() => {
                  setAddingService(true);
                  setEditingServiceEntryId(null);
                  setSvcNameInput("");
                  setSvcDomainsInput("");
                  setSvcError(null);
                }}
              >
                <Plus size={12} strokeWidth={2} aria-hidden="true" />
                <span>{t(locale, "common.add")}</span>
              </button>
            )}
          </div>

          <div className={styles.card}>
            {visibleServices.length === 0 && !addingService ? (
              <div className={styles.emptyRow}>
                {t(locale, "agent.service.empty")}
              </div>
            ) : (
              visibleServices.map((svc) => {
                const isEditing = editingServiceEntryId === svc.entry_id;
                const currentConfirmMode: ConfirmMode =
                  agent.confirm_settings.find(
                    (c) => c.service_id === svc.service_id,
                  )?.mode ?? "always";

                if (isEditing) {
                  return (
                    <div key={svc.entry_id} className={styles.inlineEditPanel}>
                      <div className={styles.inlineEditGrid}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>
                            {t(locale, "agent.service.nameLabel")}
                          </span>
                          <input
                            type="text"
                            className={styles.textInput}
                            value={svcNameInput}
                            onChange={(e) => setSvcNameInput(e.target.value)}
                          />
                        </label>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>
                            {t(locale, "agent.service.domainsLabel")}
                          </span>
                          <input
                            type="text"
                            className={cx(styles.textInput, styles.mono)}
                            value={svcDomainsInput}
                            placeholder="mail.example.com"
                            onChange={(e) => {
                              setSvcDomainsInput(e.target.value);
                              if (svcError !== null) setSvcError(null);
                            }}
                          />
                        </label>
                      </div>
                      {svcError !== null && <ErrorMessage message={svcError} />}
                      <div className={styles.inlineEditFoot}>
                        <button
                          type="button"
                          className={styles.dangerTextBtn}
                          onClick={() => void removeService(svc.entry_id)}
                        >
                          <Trash2
                            size={12}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span>{t(locale, "agent.address.delete")}</span>
                        </button>
                        <div className={styles.inlineBtnGroup}>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingServiceEntryId(null);
                              setSvcError(null);
                            }}
                          >
                            {t(locale, "common.cancel")}
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={svcNameInput.trim() === ""}
                            onClick={() => void saveEditedService(svc.entry_id)}
                          >
                            {t(locale, "common.save")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={svc.entry_id} className={styles.settingRow}>
                    <div className={styles.serviceIdentity}>
                      <ServiceIcon
                        name={svc.name}
                        domains={svc.domains}
                        size="md"
                      />
                      <div className={styles.settingCopy}>
                        <div
                          className={cx(styles.settingTitle, styles.oneLine)}
                          title={svc.name}
                        >
                          {svc.name}
                        </div>
                        {svc.domains.length > 0 && (
                          <div
                            className={cx(
                              styles.settingDesc,
                              styles.mono,
                              styles.oneLine,
                            )}
                            title={svc.domains.join(", ")}
                          >
                            {svc.domains.join(", ")}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className={styles.serviceControls}>
                      <SegmentedControl
                        ariaLabel={svc.name}
                        size="sm"
                        disabled={isRevoked}
                        value={currentConfirmMode}
                        onChange={(mode) =>
                          void setServiceConfirmMode(svc.service_id, mode)
                        }
                        options={[
                          {
                            value: "always",
                            label: codeLabel(locale, "confirm_mode", "always"),
                          },
                          {
                            value: "none",
                            label: codeLabel(locale, "confirm_mode", "none"),
                          },
                        ]}
                      />
                      {!isRevoked && (isOwned || isConnected) && (
                        <button
                          type="button"
                          aria-label={t(locale, "agent.service.edit")}
                          title={t(locale, "agent.service.edit")}
                          className={styles.subtleIconBtn}
                          onClick={() => {
                            setAddingService(false);
                            setEditingServiceEntryId(svc.entry_id);
                            setSvcNameInput(svc.name);
                            setSvcDomainsInput(svc.domains.join(", "));
                            setSvcError(null);
                          }}
                        >
                          <Pencil
                            size={13}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {addingService && (
              <div className={styles.inlineEditPanel}>
                <div className={styles.inlineEditGrid}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>
                      {t(locale, "agent.service.nameLabel")}
                    </span>
                    <input
                      type="text"
                      className={styles.textInput}
                      placeholder={t(locale, "agent.service.namePlaceholder")}
                      value={svcNameInput}
                      onChange={(e) => setSvcNameInput(e.target.value)}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>
                      {t(locale, "agent.service.domainsOptional")}
                    </span>
                    <input
                      type="text"
                      className={cx(styles.textInput, styles.mono)}
                      placeholder="mail.example.com"
                      value={svcDomainsInput}
                      onChange={(e) => {
                        setSvcDomainsInput(e.target.value);
                        if (svcError !== null) setSvcError(null);
                      }}
                    />
                  </label>
                </div>
                {svcError !== null && <ErrorMessage message={svcError} />}
                <div className={styles.inlineEditFootEnd}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAddingService(false);
                      setSvcError(null);
                    }}
                  >
                    {t(locale, "common.cancel")}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={svcNameInput.trim() === ""}
                    onClick={() => void saveNewService(addr.address_id)}
                  >
                    {t(locale, "common.add")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Section 2: Read Access */}
        <section className={styles.section}>
          <h3 className={styles.sectionHeading}>
            {t(locale, "agent.section.readAccess")}
          </h3>
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <Switch
                className={styles.fullSwitch}
                label={t(locale, "agent.read.allow")}
                checked={readEnabled}
                disabled={isRevoked}
                onChange={(checked) => void toggleAddressRead(addr, checked)}
              />
            </div>

            <div
              className={cx(
                styles.collapsible,
                readEnabled && styles.collapsibleOpen,
              )}
            >
              <div className={styles.collapsibleInner}>
                <div className={cx(styles.settingRow, styles.rowDivider)}>
                  <div className={styles.settingCopy}>
                    <div className={styles.settingTitle}>
                      {t(locale, "agent.read.scope")}
                    </div>
                  </div>
                  <SegmentedControl
                    ariaLabel={t(locale, "agent.read.scope")}
                    disabled={isRevoked}
                    value={readMode}
                    onChange={(next) => void setAddressReadMode(addr, next)}
                    options={[
                      { value: "all", label: t(locale, "common.all") },
                      {
                        value: "filtered",
                        label: t(locale, "agent.read.filtered"),
                      },
                    ]}
                  />
                </div>

                <div
                  className={cx(
                    styles.collapsible,
                    readMode === "filtered" && styles.collapsibleOpen,
                  )}
                >
                  <div className={styles.collapsibleInner}>
                    <div className={styles.filterTray}>
                      <div className={styles.chipWrap}>
                        {filterRules.length === 0 ? (
                          <span className={styles.mutedCaption}>
                            {t(locale, "agent.read.filterPending")}
                          </span>
                        ) : (
                          filterRules.map((rule) => (
                            <span key={rule.rule_id} className={styles.chip}>
                              {rule.sender !== null && (
                                <span className={styles.mono}>
                                  {rule.sender}
                                </span>
                              )}
                              {rule.sender !== null &&
                                rule.mail_kind !== null && (
                                  <span className={styles.chipSep}>·</span>
                                )}
                              {rule.mail_kind !== null && (
                                <span>
                                  {codeLabel(
                                    locale,
                                    "mail_kind",
                                    rule.mail_kind,
                                  )}
                                </span>
                              )}
                              {rule.service !== null && (
                                <span>{rule.service}</span>
                              )}
                              {!isRevoked && (
                                <button
                                  type="button"
                                  aria-label={t(locale, "common.remove")}
                                  className={styles.chipRemove}
                                  onClick={() => void removeViewRule(rule)}
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          ))
                        )}
                        {!addingFilter && !isRevoked && (
                          <button
                            type="button"
                            className={styles.dashedChipBtn}
                            onClick={() => setAddingFilter(true)}
                          >
                            <Plus
                              size={11}
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                            <span>{t(locale, "agent.read.addFilter")}</span>
                          </button>
                        )}
                      </div>

                      {addingFilter && (
                        <div className={styles.inlineAddBar}>
                          <input
                            type="text"
                            className={cx(
                              styles.textInput,
                              styles.mono,
                              styles.flexGrow,
                            )}
                            aria-label={t(locale, "agent.viewRules.sender")}
                            placeholder={t(
                              locale,
                              "agent.read.senderPlaceholder",
                            )}
                            value={filterSender}
                            onChange={(e) => setFilterSender(e.target.value)}
                          />
                          <div className={styles.compactSelect}>
                            <Select
                              ariaLabel={t(locale, "agent.viewRules.kind")}
                              value={filterKind}
                              options={[
                                {
                                  value: "",
                                  label: t(locale, "agent.read.kindOptional"),
                                },
                                ...MAIL_KINDS.map((k) => ({
                                  value: k,
                                  label: codeLabel(locale, "mail_kind", k),
                                })),
                              ]}
                              onChange={setFilterKind}
                            />
                          </div>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={
                              filterSender.trim() === "" && filterKind === ""
                            }
                            onClick={() => void addAddressFilterRule(addr)}
                          >
                            {t(locale, "common.add")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setAddingFilter(false)}
                          >
                            {t(locale, "common.close")}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
        {isOwned && !isRevoked && (
          <section className={styles.section}>
            <h3 className={styles.sectionHeading}>
              {t(locale, "agent.address.advanced")}
            </h3>
            <div className={styles.card}>
              {/* Share */}
              <div className={styles.settingRow}>
                <div className={styles.settingCopy}>
                  <div className={styles.settingTitleSm}>
                    {t(locale, "agent.address.shareTitle")}
                  </div>
                  <div className={styles.chipWrapSm}>
                    {addr.shared_with.length === 0 ? (
                      <span className={styles.mutedCaption}>
                        {t(locale, "agent.address.notShared")}
                      </span>
                    ) : (
                      addr.shared_with.map((shared) => (
                        <span key={shared.agent_id} className={styles.chip}>
                          <span>{shared.name}</span>
                          <button
                            type="button"
                            aria-label={t(locale, "agent.address.unshare")}
                            className={styles.chipRemove}
                            onClick={() =>
                              void unshareSingleAgent(addr, shared.agent_id)
                            }
                          >
                            ×
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </div>
                {shareableAgents.length > 0 && (
                  <div className={styles.inlineBtnGroup}>
                    <div className={styles.compactSelect}>
                      <Select
                        ariaLabel={t(locale, "agent.address.share")}
                        value={effectiveShareTarget}
                        options={shareableAgents.map((other) => ({
                          value: other.agent_id,
                          label: other.name,
                        }))}
                        onChange={setShareTargetId}
                      />
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const target = shareableAgents.find(
                          (a) => a.agent_id === effectiveShareTarget,
                        );
                        if (target !== undefined) {
                          setShareTargetId(target.agent_id);
                          void api
                            .call("share_agent_address", {
                              address_id: addr.address_id,
                              to_agent_id: target.agent_id,
                            })
                            .then(async (res) => {
                              if (
                                res.kind === "result" &&
                                res.result.status === "ok"
                              ) {
                                showToast({
                                  message: msg(locale, "I05"),
                                });
                                await load();
                              }
                            });
                        } else {
                          void shareWithSelectedAgent(addr);
                        }
                      }}
                    >
                      {t(locale, "agent.address.share")}
                    </Button>
                  </div>
                )}
              </div>

              {/* Transfer */}
              {otherAgents.length > 0 && (
                <div className={cx(styles.settingRow, styles.rowDivider)}>
                  <div className={styles.settingCopy}>
                    <div className={styles.settingTitleSm}>
                      {t(locale, "agent.address.transferTitle")}
                    </div>
                  </div>
                  <div className={styles.inlineBtnGroup}>
                    <div className={styles.compactSelect}>
                      <Select
                        ariaLabel={t(locale, "agent.address.transfer")}
                        value={transferTargetId}
                        options={otherAgents.map((other) => ({
                          value: other.agent_id,
                          label: other.name,
                        }))}
                        onChange={setTransferTargetId}
                      />
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const target = otherAgents.find(
                          (a) => a.agent_id === transferTargetId,
                        );
                        if (target !== undefined) {
                          setConfirm({
                            kind: "transfer_address",
                            address: addr,
                            targetId: target.agent_id,
                            targetName: target.name,
                          });
                        }
                      }}
                    >
                      {t(locale, "agent.address.transfer")}
                    </Button>
                  </div>
                </div>
              )}

              {/* Delete */}
              <div className={cx(styles.settingRow, styles.rowDivider)}>
                <div className={styles.settingCopy}>
                  <div className={cx(styles.settingTitleSm, styles.dangerText)}>
                    {t(locale, "agent.address.deleteTitle")}
                  </div>
                  <div className={styles.settingDesc}>
                    {t(locale, "agent.address.deleteDesc")}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.dangerOutlineBtn}
                  onClick={() =>
                    setConfirm({
                      kind: "delete_address",
                      address: addr,
                    })
                  }
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {t(locale, "agent.address.delete")}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Section 3 (Connected Accounts Only): Sending from this Account */}
        {isConnected && (
          <section className={styles.section}>
            <h3 className={styles.sectionHeading}>
              {t(locale, "agent.section.connectedSending")}
            </h3>
            <div className={styles.card}>
              <div className={styles.settingRow}>
                <Switch
                  className={styles.fullSwitch}
                  label={t(locale, "agent.sending.allowConnected")}
                  checked={personalSendAllowed}
                  disabled={
                    isRevoked ||
                    (!personalSendAllowed &&
                      connection?.send_status !== "connected")
                  }
                  onChange={(next) => {
                    if (next) {
                      setConfirm({
                        kind: "allow_personal_send",
                        addressId: addr.address_id,
                        address: addr.address,
                      });
                    } else {
                      void stopPersonalSend(addr.address_id);
                    }
                  }}
                />
              </div>

              {connection?.send_status !== "connected" && (
                <div className={cx(styles.settingRow, styles.rowDivider)}>
                  <Button size="sm" onClick={openConnections}>
                    {t(locale, "connections.open")}
                  </Button>
                </div>
              )}
              <div
                className={cx(
                  styles.collapsible,
                  personalSendAllowed && styles.collapsibleOpen,
                )}
              >
                <div className={styles.collapsibleInner}>
                  <div className={cx(styles.chipSection, styles.rowDivider)}>
                    <div className={styles.chipSectionHead}>
                      <div>
                        <div className={styles.settingTitle}>
                          {t(locale, "agent.sending.autoApproveRecipients")}
                        </div>
                      </div>
                      {!addingConnRecipient && !isRevoked && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setAddingConnRecipient(true)}
                        >
                          <Plus size={12} strokeWidth={2} aria-hidden="true" />
                          <span>{t(locale, "common.add")}</span>
                        </Button>
                      )}
                    </div>

                    <div className={styles.chipWrap}>
                      {personalSendRules.length === 0 ? (
                        <span className={styles.mutedCaption}>
                          {t(locale, "agent.sending.personalRangeEmpty")}
                        </span>
                      ) : (
                        personalSendRules.map((rule) => (
                          <span
                            key={rule.rule_id}
                            className={cx(styles.chip, styles.chipMuted)}
                          >
                            <span className={styles.mono}>
                              {rule.recipient}
                            </span>
                            {!isRevoked && (
                              <button
                                type="button"
                                aria-label={t(locale, "common.remove")}
                                className={styles.chipRemove}
                                onClick={() => void removeSendRule(rule)}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))
                      )}
                    </div>

                    {addingConnRecipient && (
                      <div className={styles.inlineAddStack}>
                        <div className={styles.inlineAddBar}>
                          <input
                            type="text"
                            className={cx(
                              styles.textInput,
                              styles.mono,
                              styles.flexGrow,
                            )}
                            aria-label={t(locale, "agent.sending.recipient")}
                            placeholder={t(
                              locale,
                              "agent.sending.recipientPlaceholder",
                            )}
                            value={connRecipientInput}
                            onChange={(e) => {
                              setConnRecipientInput(e.target.value);
                              if (connRecipientError !== null) {
                                setConnRecipientError(null);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                requestAddConnectedRecipient(addr);
                              }
                            }}
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={connRecipientInput.trim() === ""}
                            onClick={() => requestAddConnectedRecipient(addr)}
                          >
                            {t(locale, "common.add")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setAddingConnRecipient(false);
                              setConnRecipientError(null);
                            }}
                          >
                            {t(locale, "common.close")}
                          </Button>
                        </div>
                        {connRecipientError !== null && (
                          <ErrorMessage message={connRecipientError} />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}
        {isConnected && assigned(addr.address_id) && !isRevoked && (
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <div className={styles.settingDesc}>
                  {t(locale, "connections.stopHelp")}
                </div>
              </div>
              <Button size="sm" onClick={() => setAddressDialog("stop")}>
                {t(locale, "connections.stop")}
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderSendingPane() {
    if (agent === null) return null;
    return (
      <div className={styles.paneStack}>
        <section className={styles.section}>
          <h3 className={styles.sectionHeading}>
            {t(locale, "agent.sending.rulesTitle")}
          </h3>
          <div className={styles.card}>
            <div className={styles.chipSection}>
              <div className={styles.chipSectionHead}>
                <div>
                  <div className={styles.settingTitle}>
                    {t(locale, "agent.sending.autoApproveRecipients")}
                  </div>
                </div>
                {!addingDedRecipient && !isRevoked && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setAddingDedRecipient(true)}
                  >
                    <Plus size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{t(locale, "common.add")}</span>
                  </Button>
                )}
              </div>

              <div className={styles.chipWrap}>
                {dedicatedSendRules.length === 0 ? (
                  <span className={styles.mutedCaption}>
                    {t(locale, "agent.sending.rulesEmpty")}
                  </span>
                ) : (
                  dedicatedSendRules.map((rule) => (
                    <span
                      key={rule.rule_id}
                      className={cx(styles.chip, styles.chipMuted)}
                    >
                      <span className={styles.mono}>{rule.recipient}</span>
                      {!isRevoked && (
                        <button
                          type="button"
                          aria-label={t(locale, "common.remove")}
                          className={styles.chipRemove}
                          onClick={() => void removeSendRule(rule)}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))
                )}
              </div>

              {addingDedRecipient && (
                <div className={styles.inlineAddStack}>
                  <div className={styles.inlineAddBar}>
                    <input
                      type="text"
                      className={cx(
                        styles.textInput,
                        styles.mono,
                        styles.flexGrow,
                      )}
                      aria-label={t(locale, "agent.sending.recipient")}
                      placeholder={t(
                        locale,
                        "agent.sending.recipientPlaceholder",
                      )}
                      value={dedRecipientInput}
                      onChange={(e) => {
                        setDedRecipientInput(e.target.value);
                        if (dedRecipientError !== null) {
                          setDedRecipientError(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void addDedicatedSendRule();
                        }
                      }}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={dedRecipientInput.trim() === ""}
                      onClick={() => void addDedicatedSendRule()}
                    >
                      {t(locale, "common.add")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setAddingDedRecipient(false);
                        setDedRecipientError(null);
                      }}
                    >
                      {t(locale, "common.close")}
                    </Button>
                  </div>
                  {dedRecipientError !== null && (
                    <ErrorMessage message={dedRecipientError} />
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <h3 className={styles.sectionHeading}>
            {t(locale, "agent.sending.limitsSection")}
          </h3>
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <label
                  htmlFor="agent-daily-limit"
                  className={styles.settingTitle}
                >
                  {t(locale, "agent.sending.dailyLimit")}
                </label>
              </div>
              <div className={styles.limitWrap}>
                <input
                  id="agent-daily-limit"
                  type="number"
                  min={DAILY_SEND_LIMIT_MIN}
                  max={DAILY_SEND_LIMIT_MAX}
                  disabled={isRevoked}
                  value={dailyLimitInput}
                  className={styles.limitInput}
                  onChange={(e) => setDailyLimitInput(e.target.value)}
                  onBlur={() => void saveDailyLimit()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveDailyLimit();
                    }
                  }}
                />
                <span className={styles.limitUnit}>
                  {t(locale, "agent.sending.perDay")}
                </span>
              </div>
            </div>

            <div className={cx(styles.settingRow, styles.rowDivider)}>
              <div className={styles.settingCopy}>
                <div className={styles.settingTitle}>
                  {t(locale, "agent.sending.attachmentMode")}
                </div>
              </div>
              <SegmentedControl
                ariaLabel={t(locale, "agent.sending.attachmentMode")}
                disabled={isRevoked}
                value={agent.send_attachment}
                onChange={(mode) => void setAttachmentMode(mode)}
                options={[
                  {
                    value: "always",
                    label: t(locale, "agent.sending.attachAlways"),
                  },
                  {
                    value: "within_range",
                    label: t(locale, "agent.sending.attachAllowed"),
                  },
                ]}
              />
            </div>
          </div>
        </section>
      </div>
    );
  }

  function renderSecurityPane() {
    if (agent === null) return null;
    return (
      <div className={styles.paneStack}>
        <section className={styles.section}>
          <h3 className={styles.sectionHeading}>
            {t(locale, "agent.security.protectionTitle")}
          </h3>
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <div className={styles.settingTitle}>
                  {t(locale, "agent.other.links")}
                </div>
              </div>
              <SegmentedControl
                ariaLabel={t(locale, "agent.other.links")}
                disabled={isRevoked}
                value={agent.links}
                onChange={(mode) => void setLinkMode(mode)}
                options={[
                  {
                    value: "verified_only",
                    label: t(locale, "agent.security.linksVerified"),
                  },
                  {
                    value: "all",
                    label: t(locale, "common.all"),
                  },
                ]}
              />
            </div>

            <div className={cx(styles.settingRow, styles.rowDivider)}>
              <Switch
                className={styles.fullSwitch}
                label={t(locale, "agent.viewRules.authMails")}
                checked={agent.auth_mails === "shown"}
                disabled={isRevoked}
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
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <h3 className={styles.sectionHeading}>
            {t(locale, "agent.security.attachmentsTitle")}
          </h3>
          <div className={styles.card}>
            <div className={styles.chipSection}>
              <div className={styles.chipSectionHead}>
                <div>
                  <div className={styles.settingTitle}>
                    {t(locale, "agent.security.attachmentRules")}
                  </div>
                </div>
                {!addingAttachmentSender && !isRevoked && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setAddingAttachmentSender(true)}
                  >
                    <Plus size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{t(locale, "agent.security.addSender")}</span>
                  </Button>
                )}
              </div>

              {addingAttachmentSender && (
                <div className={styles.inlineAddStack}>
                  <div className={styles.inlineAddBar}>
                    <input
                      type="text"
                      className={cx(
                        styles.textInput,
                        styles.mono,
                        styles.flexGrow,
                      )}
                      aria-label={t(locale, "agent.security.sender")}
                      placeholder={t(
                        locale,
                        "agent.sending.recipientPlaceholder",
                      )}
                      value={attachmentSenderInput}
                      onChange={(e) => {
                        setAttachmentSenderInput(e.target.value);
                        if (attachmentSenderError !== null) {
                          setAttachmentSenderError(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void addAttachmentRule();
                        }
                      }}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={attachmentSenderInput.trim() === ""}
                      onClick={() => void addAttachmentRule()}
                    >
                      {t(locale, "common.add")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setAddingAttachmentSender(false);
                        setAttachmentSenderError(null);
                      }}
                    >
                      {t(locale, "common.close")}
                    </Button>
                  </div>
                  {attachmentSenderError !== null && (
                    <ErrorMessage message={attachmentSenderError} />
                  )}
                </div>
              )}
            </div>
            {agent.attachment_rules.map((rule) => (
              <div
                key={rule.sender}
                className={cx(styles.settingRow, styles.rowDivider)}
              >
                <div className={cx(styles.settingTitle, styles.mono)}>
                  {rule.sender}
                </div>
                <div className={styles.ruleControls}>
                  <SegmentedControl
                    ariaLabel={rule.sender}
                    disabled={isRevoked}
                    value={rule.mode}
                    onChange={(mode) =>
                      void setAttachmentRule(rule.sender, mode)
                    }
                    options={ATTACHMENT_MODES.map((mode) => ({
                      value: mode,
                      label: codeLabel(locale, "attachment_mode", mode),
                    }))}
                  />
                  {!isRevoked && (
                    <button
                      type="button"
                      aria-label={t(locale, "common.remove")}
                      className={styles.chipRemove}
                      onClick={() => void removeAttachmentRule(rule)}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {globalViewRules.length > 0 && (
          <section className={styles.section}>
            <h3 className={styles.sectionHeading}>
              {t(locale, "agent.security.globalRulesTitle")}
            </h3>
            <div className={styles.card}>
              {globalViewRules.map((rule, index) => (
                <div
                  key={rule.rule_id}
                  className={cx(
                    styles.settingRow,
                    index > 0 && styles.rowDivider,
                  )}
                >
                  <div className={styles.chipWrap}>
                    {rule.sender !== null && (
                      <span className={cx(styles.chip, styles.mono)}>
                        {rule.sender}
                      </span>
                    )}
                    {rule.mail_kind !== null && (
                      <span className={styles.chip}>
                        {codeLabel(locale, "mail_kind", rule.mail_kind)}
                      </span>
                    )}
                    {rule.service !== null && (
                      <span className={styles.chip}>{rule.service}</span>
                    )}
                  </div>
                  {!isRevoked && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void removeViewRule(rule)}
                    >
                      {t(locale, "common.remove")}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  function renderManagePane() {
    if (agent === null) return null;
    const lastUsedText =
      agent.last_used_at === null
        ? t(locale, "home.activity.none")
        : formatRelativeTime(
            agent.last_used_at,
            systemClock.now(),
            locale,
            t(locale, "time.justNow"),
          );

    return (
      <div className={styles.paneStack}>
        <section className={styles.section}>
          <h3 className={styles.sectionHeading}>
            {t(locale, "agent.manage.connectionTitle")}
          </h3>
          <div className={styles.card}>
            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>
                {t(locale, "agent.manage.method")}
              </span>
              <span className={styles.infoValue}>
                {codeLabel(
                  locale,
                  "credential_method",
                  agent.credential_method,
                )}
              </span>
            </div>
            {agent.app_name !== null && (
              <div className={cx(styles.infoRow, styles.rowDivider)}>
                <span className={styles.infoLabel}>
                  {t(locale, "agent.manage.app")}
                </span>
                <span className={styles.infoValue}>{agent.app_name}</span>
              </div>
            )}
            <div className={cx(styles.infoRow, styles.rowDivider)}>
              <span className={styles.infoLabel}>
                {t(locale, "agent.manage.createdAt")}
              </span>
              <span className={cx(styles.infoValue, styles.mono)}>
                {formatDate(agent.created_at, locale)}
              </span>
            </div>
            <div className={cx(styles.infoRow, styles.rowDivider)}>
              <span className={styles.infoLabel}>
                {t(locale, "home.activity.lastUsed")}
              </span>
              <span className={styles.infoValue}>{lastUsedText}</span>
            </div>
          </div>
        </section>

        {agent.status !== "revoked" && (
          <section className={styles.section}>
            <div className={styles.card}>
              <div className={styles.settingRow}>
                {agent.status === "active" ? (
                  <>
                    <div className={styles.settingCopy}>
                      <div className={styles.settingTitle}>
                        {t(locale, "agent.pause")}
                      </div>
                      <div className={styles.settingDesc}>
                        {t(locale, "agent.manage.pauseDesc")}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void pauseAgent()}
                    >
                      {t(locale, "agent.pause")}
                    </Button>
                  </>
                ) : (
                  <>
                    <div className={styles.settingCopy}>
                      <div className={styles.settingTitle}>
                        {agent.suspended_reason === "user"
                          ? t(locale, "agent.status.paused")
                          : codeLabel(locale, "agent_status", "suspended")}
                      </div>
                      {agent.suspended_reason !== null &&
                        agent.suspended_reason !== "user" && (
                          <div className={styles.settingDesc}>
                            {codeLabel(
                              locale,
                              "suspended_reason",
                              agent.suspended_reason,
                            )}
                          </div>
                        )}
                    </div>
                    {agent.plan_hold ? (
                      <PlanHold
                        id={agent.agent_id}
                        plan={agent.plan_hold}
                        refresh={load}
                      />
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        icon={
                          <Play
                            size={13}
                            fill="currentColor"
                            strokeWidth={1.75}
                          />
                        }
                        onClick={() =>
                          // A pause the user made is undone at once. Any other
                          // stop shows its reason first (C10).
                          agent.suspended_reason === "user"
                            ? void resumeAgent()
                            : setConfirm({ kind: "resume" })
                        }
                      >
                        {t(locale, "common.resume")}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {agent.status !== "revoked" && (
          <section className={styles.section}>
            <h3 className={cx(styles.sectionHeading, styles.dangerText)}>
              {t(locale, "data.dangerZone")}
            </h3>
            <div className={cx(styles.card, styles.dangerCard)}>
              <div className={styles.settingRow}>
                <div className={styles.settingCopy}>
                  <div className={styles.settingTitle}>
                    {t(locale, "agent.revoke")}
                  </div>
                  <div className={styles.settingDesc}>
                    {t(locale, "agent.manage.revokeDesc")}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.dangerOutlineBtn}
                  onClick={() => setConfirm({ kind: "revoke" })}
                >
                  {t(locale, "agent.revoke")}
                </button>
              </div>
            </div>
          </section>
        )}
      </div>
    );
  }

  return (
    <ModalShell
      open
      onClose={onClose}
      size="panel"
      ariaLabelledBy={titleId}
      closeOnEscape={false}
    >
      {agent === null ? (
        <div className={styles.loadingWrap}>
          <span id={titleId} className={styles.mutedCaption}>
            {t(locale, "common.loading")}
          </span>
        </div>
      ) : (
        <>
          {/* Persistent Top Agent Card Header */}
          <header className={styles.header}>
            <div className={styles.identity}>
              <button
                type="button"
                disabled={isRevoked}
                aria-label={t(locale, "agent.avatar.title")}
                title={t(locale, "agent.avatar.title")}
                className={styles.avatarBtn}
                onClick={() => setPickerOpen(true)}
              >
                <AgentAvatar
                  name={agent.name}
                  seed={agent.agent_id}
                  avatar={agent.avatar}
                  size="md"
                />
                {!isRevoked && (
                  <>
                    <span className={styles.avatarScrim} aria-hidden="true">
                      <Camera size={15} strokeWidth={1.8} />
                    </span>
                    <span
                      className={styles.avatarCornerBadge}
                      aria-hidden="true"
                    >
                      <Pencil size={10} strokeWidth={1.9} />
                    </span>
                  </>
                )}
              </button>

              <div className={styles.identityCopy}>
                <div className={styles.nameRow}>
                  {editingName ? (
                    <>
                      <input
                        type="text"
                        aria-label={t(locale, "agent.name")}
                        value={nameInput}
                        className={styles.nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void saveName();
                          } else if (e.key === "Escape") {
                            setEditingName(false);
                            setNameInput(agent.name);
                          }
                        }}
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={
                          nameInput.trim() === "" ||
                          nameInput.trim() === agent.name
                        }
                        onClick={() => void saveName()}
                      >
                        {t(locale, "common.save")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingName(false);
                          setNameInput(agent.name);
                        }}
                      >
                        {t(locale, "common.cancel")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={isRevoked}
                        title={t(locale, "agent.rename")}
                        className={styles.nameBtn}
                        onClick={() => setEditingName(true)}
                      >
                        <h2 id={titleId} className={styles.agentTitle}>
                          {agent.name}
                        </h2>
                        {!isRevoked && (
                          <Pencil
                            size={12}
                            strokeWidth={1.8}
                            className={styles.nameEditIcon}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                      {agent.status === "active" ? (
                        <span className={styles.statusActive}>
                          <span
                            className={styles.statusDot}
                            aria-hidden="true"
                          />
                          {codeLabel(locale, "agent_status", "active")}
                        </span>
                      ) : agent.status === "suspended" ? (
                        <span className={styles.pillPaused}>
                          {agent.suspended_reason === "user"
                            ? t(locale, "agent.status.paused")
                            : codeLabel(locale, "agent_status", "suspended")}
                        </span>
                      ) : (
                        <span className={styles.pillMuted}>
                          {codeLabel(locale, "agent_status", "revoked")}
                        </span>
                      )}
                    </>
                  )}
                </div>

                <div className={styles.metaLine}>
                  <span>
                    {agent.app_name === null
                      ? codeLabel(
                          locale,
                          "credential_method",
                          agent.credential_method,
                        )
                      : t(locale, "agent.manage.methodWithApp", {
                          method: codeLabel(
                            locale,
                            "credential_method",
                            agent.credential_method,
                          ),
                          app: agent.app_name,
                        })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {agent.last_used_at === null
                      ? t(locale, "home.activity.none")
                      : `${t(locale, "home.activity.lastUsed")} ${formatRelativeTime(
                          agent.last_used_at,
                          systemClock.now(),
                          locale,
                          t(locale, "time.justNow"),
                        )}`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t(locale, "home.addressesCount", {
                      count: String(addresses.length),
                    })}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              aria-label={t(locale, "common.close")}
              className={styles.closeBtn}
              onClick={onClose}
            >
              <X size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </header>

          {/* Below Header: Left Sidebar + Right Settings Canvas */}
          <div className={styles.split}>
            <nav aria-label={agent.name} className={styles.sidebar}>
              <div className={styles.navGroup}>
                <div className={styles.addressHeading}>
                  <span>{t(locale, "agent.address.dedicated")}</span>
                  {agent.status === "active" && !agent.plan_hold && (
                    <AddButton
                      label={t(locale, "agent.address.issue")}
                      onClick={() => {
                        setIssueService("");
                        setIssueError("");
                        setAddressDialog("issue");
                      }}
                    />
                  )}
                </div>
                {dedicated.length === 0 ? (
                  <div className={styles.navEmpty}>
                    {t(locale, "agent.address.empty")}
                  </div>
                ) : (
                  <div className={styles.navList}>
                    {dedicated.map((addr) => {
                      const navKey: NavKey = `addr:${addr.address_id}`;
                      const active = activeNav === navKey;
                      const serviceNames = addr.services
                        .map((s) => s.name)
                        .filter((n): n is string => n !== null);
                      const subtitle =
                        serviceNames.length > 0
                          ? serviceNames.join(", ")
                          : t(locale, "agent.service.emptyShort");

                      return (
                        <button
                          key={addr.address_id}
                          type="button"
                          aria-current={active ? "page" : undefined}
                          className={cx(
                            styles.navItem,
                            active && styles.navItemActive,
                          )}
                          onClick={() => selectNav(navKey)}
                        >
                          <span
                            className={cx(
                              styles.navIcon,
                              active && styles.navIconActive,
                            )}
                            aria-hidden="true"
                          >
                            <Mail size={14} strokeWidth={1.75} />
                          </span>
                          <span className={styles.navCopy}>
                            <span className={styles.navLabel}>
                              {shortenAddress(addr.address)}
                            </span>
                            <span className={styles.navSub}>{subtitle}</span>
                          </span>
                          {addr.status === "paused" && (
                            <span
                              className={cx(
                                styles.pillPaused,
                                styles.navPaused,
                              )}
                            >
                              {codeLabel(locale, "address_status", "paused")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className={styles.navGroup}>
                <div className={styles.navGroupLabel}>Gmail</div>
                <div className={styles.navList}>
                  {visibleGmail.map((a) => (
                    <button
                      type="button"
                      key={a.address_id}
                      title={a.address}
                      className={cx(
                        styles.navItem,
                        activeNav === "addr:" + a.address_id &&
                          styles.navItemActive,
                      )}
                      aria-current={
                        activeNav === "addr:" + a.address_id
                          ? "page"
                          : undefined
                      }
                      onClick={() => selectNav(`addr:${a.address_id}`)}
                    >
                      <ServiceIcon brand="gmail" bare size="sm" />
                      <span className={styles.navLabel}>{a.address}</span>
                    </button>
                  ))}
                  {!isRevoked && (
                    <button
                      type="button"
                      className={cx(styles.navItem, styles.gmailAction)}
                      onClick={() =>
                        gmail.length
                          ? setAddressDialog("gmail")
                          : openConnections()
                      }
                    >
                      {t(
                        locale,
                        gmail.length
                          ? "connections.select"
                          : "connections.open",
                      )}
                      <ChevronRight size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              <div className={styles.navGroup}>
                <div className={styles.navGroupLabel}>
                  {t(locale, "nav.settings")}
                </div>
                <div className={styles.navList}>
                  <button
                    type="button"
                    aria-current={activeNav === "sending" ? "page" : undefined}
                    className={cx(
                      styles.navItem,
                      activeNav === "sending" && styles.navItemActive,
                    )}
                    onClick={() => selectNav("sending")}
                  >
                    <span
                      className={cx(
                        styles.navIcon,
                        activeNav === "sending" && styles.navIconActive,
                      )}
                      aria-hidden="true"
                    >
                      <Send size={14} strokeWidth={1.75} />
                    </span>
                    <span className={styles.navLabel}>
                      {t(locale, "agent.tab.sending")}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-current={activeNav === "security" ? "page" : undefined}
                    className={cx(
                      styles.navItem,
                      activeNav === "security" && styles.navItemActive,
                    )}
                    onClick={() => selectNav("security")}
                  >
                    <span
                      className={cx(
                        styles.navIcon,
                        activeNav === "security" && styles.navIconActive,
                      )}
                      aria-hidden="true"
                    >
                      <Shield size={14} strokeWidth={1.75} />
                    </span>
                    <span className={styles.navLabel}>
                      {t(locale, "agent.nav.security")}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-current={activeNav === "manage" ? "page" : undefined}
                    className={cx(
                      styles.navItem,
                      activeNav === "manage" && styles.navItemActive,
                    )}
                    onClick={() => selectNav("manage")}
                  >
                    <span
                      className={cx(
                        styles.navIcon,
                        activeNav === "manage" && styles.navIconActive,
                      )}
                      aria-hidden="true"
                    >
                      <SlidersHorizontal size={14} strokeWidth={1.75} />
                    </span>
                    <span className={styles.navLabel}>
                      {t(locale, "agent.nav.manage")}
                    </span>
                  </button>
                </div>
              </div>
            </nav>

            <main key={activeNav} className={styles.content}>
              {selectedAddress !== null
                ? renderAddressPane(selectedAddress)
                : activeNav === "sending"
                  ? renderSendingPane()
                  : activeNav === "security"
                    ? renderSecurityPane()
                    : renderManagePane()}
            </main>
          </div>

          <Popup
            open={addressDialog === "issue"}
            title={t(locale, "agent.address.issue")}
            size="sm"
            closeLabel={t(locale, "common.close")}
            onClose={() => {
              if (!issuing) setAddressDialog(null);
            }}
            footer={
              <>
                <Button
                  disabled={issuing}
                  onClick={() => setAddressDialog(null)}
                >
                  {t(locale, "common.cancel")}
                </Button>
                <Button
                  variant="primary"
                  form="issue-address"
                  type="submit"
                  isLoading={issuing}
                  disabled={issueService.trim().length > 100}
                >
                  {t(locale, "agent.address.issue")}
                </Button>
              </>
            }
          >
            <form
              className={styles.paneStack}
              id="issue-address"
              onSubmit={(e) => {
                e.preventDefault();
                void issueAddress();
              }}
            >
              <span className={styles.settingDesc}>
                {t(locale, "agent.address.issueHelp", { agent: agent.name })}
              </span>
              <Input
                label={t(locale, "agent.address.optionalService")}
                placeholder={t(locale, "agent.service.namePlaceholder")}
                value={issueService}
                disabled={issuing}
                onChange={(e) => setIssueService(e.target.value)}
              />
              {issueError && <ErrorMessage message={issueError} />}
            </form>
          </Popup>
          <Popup
            open={addressDialog === "gmail"}
            title={t(locale, "connections.select")}
            size="sm"
            closeLabel={t(locale, "common.close")}
            onClose={() => setAddressDialog(null)}
            footer={
              <Button size="sm" onClick={openConnections}>
                {t(locale, "connections.open")}
              </Button>
            }
          >
            <div className={styles.card}>
              {gmail.map((a) => (
                <button
                  type="button"
                  key={a.address_id}
                  className={styles.navItem}
                  onClick={() => {
                    selectNav(`addr:${a.address_id}`);
                    setAddressDialog(null);
                  }}
                >
                  <ServiceIcon brand="gmail" size="md" />
                  <span className={styles.gmailName}>{a.address}</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              ))}
            </div>
          </Popup>

          <ConfirmPopup
            open={addressDialog === "stop"}
            title={t(locale, "connections.stop")}
            message={
              (selectedAddress?.address ?? "") +
              " — " +
              t(locale, "connections.stopHelp")
            }
            confirmLabel={t(locale, "connections.stop")}
            cancelLabel={t(locale, "common.cancel")}
            onConfirm={() => void stopAccess()}
            onClose={() => setAddressDialog(null)}
          />
          <AgentAvatarPicker
            open={pickerOpen}
            agentName={agent.name}
            agentSeed={agent.agent_id}
            currentAvatar={agent.avatar}
            saving={savingAvatar}
            onClose={() => setPickerOpen(false)}
            onSave={saveAvatar}
          />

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
                      : confirm.kind === "delete_address"
                        ? t(locale, "agent.address.delete")
                        : confirm.kind === "transfer_address"
                          ? t(locale, "agent.address.transferTitle")
                          : confirm.kind === "allow_personal_send"
                            ? t(locale, "agent.sending.personalAllow")
                            : t(locale, "agent.sending.personalWiden")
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
                      : confirm.kind === "delete_address"
                        ? confirm.address.address + " — " + msg(locale, "C01")
                        : confirm.kind === "transfer_address"
                          ? t(locale, "agent.address.transferConfirm", {
                              address: confirm.address.address,
                              agent: confirm.targetName,
                            })
                          : confirm.kind === "allow_personal_send"
                            ? msg(locale, "C11", {
                                agent: agent.name,
                                address: confirm.address,
                              })
                            : msg(locale, "C12", {
                                agent: agent.name,
                                address: confirm.address,
                              })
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
                      : confirm.kind === "delete_address"
                        ? msg(locale, "C01", undefined, "confirm")
                        : confirm.kind === "transfer_address"
                          ? t(locale, "agent.address.transfer")
                          : confirm.kind === "allow_personal_send"
                            ? msg(locale, "C11", undefined, "confirm")
                            : msg(locale, "C12", undefined, "confirm")
            }
            cancelLabel={t(locale, "common.cancel")}
            tone={
              confirm?.kind === "revoke" || confirm?.kind === "delete_address"
                ? "danger"
                : "primary"
            }
            onClose={() => setConfirm(null)}
            onConfirm={() => void runConfirm()}
          />
        </>
      )}
    </ModalShell>
  );
}
