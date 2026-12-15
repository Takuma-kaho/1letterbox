import { SendWarning } from "../components/SendWarning";
// S11 Mail screen: Inbox, Sent, Needs Action, All, and conditional Quarantine.
// Renders sanitized graphical HTML inside a script-free sandboxed iframe with
// clickable links, shows agent avatar pills, inline approval/quarantine bars,
// automatic read tracking on open, and undoable mail deletion.
// See docs/04_design/02_internal/04_screen_detail.md「3-3. S11 メール」「3-5. S05 隔離」
import {
  AlertTriangle,
  ChevronLeft,
  Copy,
  Eye,
  EyeOff,
  Link2,
  MoreHorizontal,
  Paperclip,
  Search,
  Send,
  Shield,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { MAIL_KINDS, type MailKind } from "../../../src/shared/codes";
import { AddressId, AgentId, MailId } from "../../../src/shared/ids";
import {
  AnyMailId,
  type MailScreenTab,
  type ScreenAddress,
  type ScreenAgentAvatar,
  type ScreenMailItem,
  type ScreenOutput,
} from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { cx } from "../components/cx";
import { EmptyState } from "../components/EmptyState";
import { Input } from "../components/Input";
import {
  SegmentedControl,
  type SegmentedOption,
} from "../components/SegmentedControl";
import { Popup } from "../components/Popup";
import { Select } from "../components/Select";
import { ServiceIcon } from "../components/ServiceIcon";
import { StatusTag } from "../components/StatusTag";
import { Text } from "../components/Text";
import { makeRequestKey } from "../lib/api";
import { codeLabel, msg, t } from "../lib/i18n";
import { screenSubject } from "../lib/subject";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./MailScreen.module.css";

export type MailScreenProps = {
  initialTab?: MailScreenTab;
  initialMailId?: string;
  initialAddressId?: string;
  onOpenAgent?: (agentId: string) => void;
};

const SEARCH_DEBOUNCE_MS = 500;
const DISMISSED_NOTICES_STORAGE_KEY = "1lb:dismissedMailNotices";
const PLAIN_URL_RE = /(https?:\/\/[^\s<>"']+)/g;
const TRAILING_PUNCT_RE = /[.,;:!?)}\]、。）」』】]+$/;

function loadDismissedNotices(): ReadonlySet<string> {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_NOTICES_STORAGE_KEY);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === "string"),
    );
  } catch {
    return new Set();
  }
}

function saveDismissedNotices(keys: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(
      DISMISSED_NOTICES_STORAGE_KEY,
      JSON.stringify([...keys]),
    );
  } catch {
    // Ignore storage unavailability (e.g. private browsing restrictions).
  }
}

type MailDetail = ScreenOutput<"read_any_mail">;

function parseMailKind(value: string): MailKind | undefined {
  return MAIL_KINDS.find((k) => k === value);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isTrustedForImages(item: {
  direction: "received" | "sent";
  status: string;
  sender_verified: boolean;
  risk: readonly string[];
}): boolean {
  return (
    item.direction === "received" &&
    item.status === "normal" &&
    item.sender_verified &&
    item.risk.length === 0
  );
}

/** Auto-linkify safe http(s) URLs in plain-text mail bodies without innerHTML. */
function renderLinkedText(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let keyIdx = 0;
  for (const match of text.matchAll(PLAIN_URL_RE)) {
    const raw = match[0];
    const start = match.index;
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    const trimmed = raw.replace(TRAILING_PUNCT_RE, "");
    const trailing = raw.slice(trimmed.length);
    if (trimmed.length > 0) {
      nodes.push(
        <a
          key={`url-${keyIdx}`}
          href={trimmed}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.plainLink}
        >
          {trimmed}
        </a>,
      );
      keyIdx += 1;
    }
    if (trailing.length > 0) {
      nodes.push(trailing);
    }
    lastIndex = start + raw.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MailScreen({
  initialTab,
  initialMailId,
  initialAddressId,
  onOpenAgent,
}: MailScreenProps) {
  const { locale, api, navigate, summary, refreshSummary, showToast } =
    useApp();
  const [tab, setTab] = useState<MailScreenTab>(initialTab ?? "inbox");
  const [agentFilter, setAgentFilter] = useState("");
  const [addressFilter, setAddressFilter] = useState(initialAddressId ?? "");
  const [kindFilter, setKindFilter] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [addresses, setAddresses] = useState<readonly ScreenAddress[]>([]);
  const [mails, setMails] = useState<readonly ScreenMailItem[]>([]);
  const mailsRef = useRef<readonly ScreenMailItem[]>([]);
  mailsRef.current = mails;

  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialMailId ?? null,
  );
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [domainServiceId, setDomainServiceId] = useState<string | null>(null);
  const [addingDomain, setAddingDomain] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [resolvingApproval, setResolvingApproval] = useState(false);
  const [allowRecipients, setAllowRecipients] = useState(false);
  const [togglingHidden, setTogglingHidden] = useState(false);
  const [dismissedNotices, setDismissedNotices] = useState<ReadonlySet<string>>(
    () => loadDismissedNotices(),
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreCoords, setMoreCoords] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const agents = useMemo(() => summary?.agents ?? [], [summary]);
  const avatarByAgentId = useMemo(() => {
    const map = new Map<string, ScreenAgentAvatar | null>();
    for (const ag of agents) map.set(ag.agent_id, ag.avatar);
    return map;
  }, [agents]);
  const avatarByAgentName = useMemo(() => {
    const map = new Map<string, ScreenAgentAvatar | null>();
    for (const ag of agents) map.set(ag.name, ag.avatar);
    return map;
  }, [agents]);

  useEffect(() => {
    setTab(initialTab ?? "inbox");
  }, [initialTab]);

  useEffect(() => {
    setAddressFilter(initialAddressId ?? "");
  }, [initialAddressId]);

  useEffect(() => {
    setSelectedId(initialMailId ?? null);
  }, [initialMailId]);

  useEffect(() => {
    void api.call("list_addresses", {}).then((res) => {
      if (
        res.kind === "result" &&
        res.result.status === "ok" &&
        res.result.data !== undefined
      ) {
        setAddresses(res.result.data.addresses);
      }
    });
  }, [api]);

  useEffect(() => {
    if (query === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);

  const buildFilterInput = useCallback(
    (cursor?: string) => {
      const parsedAgent = AgentId.safeParse(agentFilter);
      const parsedAddress = AddressId.safeParse(addressFilter);
      const kind = tab === "sent" ? undefined : parseMailKind(kindFilter);
      const trimmedQuery = debouncedQuery.trim();
      return {
        tab,
        ...(parsedAgent.success ? { agent_id: parsedAgent.data } : {}),
        ...(parsedAddress.success ? { address_id: parsedAddress.data } : {}),
        ...(kind !== undefined ? { kind } : {}),
        ...(trimmedQuery !== "" ? { query: trimmedQuery } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      };
    },
    [tab, agentFilter, addressFilter, kindFilter, debouncedQuery],
  );

  const loadMails = useCallback(async () => {
    const res = await api.call("list_all_mails", buildFilterInput());
    if (
      res.kind === "result" &&
      res.result.status === "ok" &&
      res.result.data !== undefined
    ) {
      setMails(res.result.data.mails);
      setNextCursor(res.result.data.next_cursor);
    }
  }, [api, buildFilterInput]);

  useEffect(() => {
    let cancelled = false;
    void api.call("list_all_mails", buildFilterInput()).then((res) => {
      if (cancelled) return;
      if (
        res.kind === "result" &&
        res.result.status === "ok" &&
        res.result.data !== undefined
      ) {
        setMails(res.result.data.mails);
        setNextCursor(res.result.data.next_cursor);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [api, buildFilterInput]);

  async function handleLoadMore() {
    if (nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    const res = await api.call("list_all_mails", buildFilterInput(nextCursor));
    setLoadingMore(false);
    if (
      res.kind === "result" &&
      res.result.status === "ok" &&
      res.result.data !== undefined
    ) {
      const { mails: page, next_cursor: next } = res.result.data;
      setMails((prev) => {
        const seen = new Set(prev.map((m) => m.mail_id));
        return [...prev, ...page.filter((m) => !seen.has(m.mail_id))];
      });
      setNextCursor(next);
    }
  }

  const loadDetail = useCallback(
    async (mailIdText: string, explicitAllowImages?: boolean) => {
      const parsed = AnyMailId.safeParse(mailIdText);
      if (!parsed.success) {
        setDetail(null);
        return;
      }
      const listMatch = mailsRef.current.find((m) => m.mail_id === parsed.data);
      const initialAllowImages =
        explicitAllowImages ??
        (listMatch !== undefined ? isTrustedForImages(listMatch) : false);

      const res = await api.call("read_any_mail", {
        mail_id: parsed.data,
        allow_external_images: initialAllowImages,
      });
      if (
        res.kind === "result" &&
        res.result.status === "ok" &&
        res.result.data !== undefined
      ) {
        const data = res.result.data;
        // Direct URL entry before list loaded: auto-load images for verified normal mail.
        if (
          explicitAllowImages === undefined &&
          !initialAllowImages &&
          data.has_blocked_images &&
          isTrustedForImages(data)
        ) {
          const reloaded = await api.call("read_any_mail", {
            mail_id: parsed.data,
            allow_external_images: true,
          });
          if (
            reloaded.kind === "result" &&
            reloaded.result.status === "ok" &&
            reloaded.result.data !== undefined
          ) {
            setDetail(reloaded.result.data);
            setAllowRecipients(false);
            setMails((prev) =>
              prev.map((m) =>
                m.mail_id === parsed.data ? { ...m, is_read: true } : m,
              ),
            );
            return;
          }
        }
        setDetail(data);
        setAllowRecipients(false);
        setMails((prev) =>
          prev.map((m) =>
            m.mail_id === parsed.data ? { ...m, is_read: true } : m,
          ),
        );
      } else {
        setDetail(null);
        if (res.kind === "network_error") {
          showToast({ message: msg(locale, res.message_id) });
        }
      }
    },
    [api, locale, showToast],
  );

  useEffect(() => {
    setMoreOpen(false);
    setDomainServiceId(null);
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const updateMoreCoords = useCallback(() => {
    const btn = moreBtnRef.current;
    if (btn === null) return;
    const rect = btn.getBoundingClientRect();
    setMoreCoords({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  }, []);

  useLayoutEffect(() => {
    if (!moreOpen) return;
    updateMoreCoords();
  }, [moreOpen, updateMoreCoords]);

  useEffect(() => {
    if (!moreOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (moreBtnRef.current?.contains(event.target)) return;
      if (moreMenuRef.current?.contains(event.target)) return;
      setMoreOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMoreOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", updateMoreCoords);
    window.addEventListener("scroll", updateMoreCoords, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", updateMoreCoords);
      window.removeEventListener("scroll", updateMoreCoords, true);
    };
  }, [moreOpen, updateMoreCoords]);

  const quarantinedCount = summary?.quarantined_count ?? 0;
  const mailApprovalCount = useMemo(
    () =>
      (summary?.approvals ?? []).filter(
        (ap) => ap.kind === "code" || ap.kind === "send",
      ).length,
    [summary],
  );
  const actionCount = quarantinedCount + mailApprovalCount;

  const tabOptions = useMemo<readonly SegmentedOption<MailScreenTab>[]>(
    () => [
      { value: "inbox", label: t(locale, "mail.tab.inbox") },
      { value: "sent", label: t(locale, "mail.tab.sent") },
      {
        value: "action",
        label: t(locale, "mail.tab.action"),
        ...(actionCount > 0
          ? { badge: String(actionCount), badgeTone: "accent" as const }
          : {}),
      },
      { value: "all", label: t(locale, "mail.tab.all") },
      { value: "trash", label: t(locale, "mail.tab.trash") },
      ...(tab === "quarantine"
        ? [
            {
              value: "quarantine" as const,
              label: t(locale, "mail.tab.quarantine"),
              ...(quarantinedCount > 0
                ? {
                    badge: String(quarantinedCount),
                    badgeTone: "accent" as const,
                  }
                : {}),
            },
          ]
        : []),
    ],
    [locale, actionCount, quarantinedCount, tab],
  );

  function openAgent(agentId: string) {
    if (onOpenAgent !== undefined) {
      onOpenAgent(agentId);
    } else {
      navigate(`/agents/${agentId}`);
    }
  }

  async function handleDiscardQuarantined() {
    if (detail === null) return;
    const parsedMailId = MailId.safeParse(detail.mail_id);
    if (!parsedMailId.success) return;
    const mailId = parsedMailId.data;
    const res = await api.call("discard_quarantined", { mail_id: mailId });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({
        message: msg(locale, "I12"),
        tone: "neutral",
        actionLabel: t(locale, "common.undo"),
        onAction: () => {
          void api
            .call("restore_quarantined", { mail_id: mailId })
            .then(async () => {
              await Promise.all([loadMails(), refreshSummary()]);
            });
        },
      });
      setSelectedId(null);
      await Promise.all([loadMails(), refreshSummary()]);
    }
  }

  async function handleDeleteMail() {
    if (detail === null) return;
    const mailId = detail.mail_id;
    const res = await api.call("delete_mail", { mail_id: mailId });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({
        message: t(locale, "mail.deleted"),
        tone: "neutral",
        actionLabel: t(locale, "common.undo"),
        onAction: () => {
          void api.call("restore_mail", { mail_id: mailId }).then(async () => {
            setSelectedId(mailId);
            await Promise.all([loadMails(), refreshSummary()]);
          });
        },
      });
      setSelectedId(null);
      await Promise.all([loadMails(), refreshSummary()]);
    }
  }

  /** Put a mail from the trash tab back where it was (I21). */
  async function handleRestoreMail() {
    if (detail === null) return;
    const res = await api.call("restore_mail", { mail_id: detail.mail_id });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, res.result.message_id) });
      setSelectedId(null);
      await Promise.all([loadMails(), refreshSummary()]);
    }
  }

  async function handleToggleHidden() {
    if (detail === null || togglingHidden) return;
    const parsedMailId = MailId.safeParse(detail.mail_id);
    if (!parsedMailId.success) return;
    const nextHidden = !(detail.hidden_from_agents === true);
    setTogglingHidden(true);
    const res = await api.call("set_mail_hidden", {
      mail_id: parsedMailId.data,
      hidden: nextHidden,
    });
    setTogglingHidden(false);
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({
        message: t(
          locale,
          nextHidden ? "mail.hiddenFromAgentsOn" : "mail.hiddenFromAgentsOff",
        ),
      });
      await Promise.all([
        loadDetail(detail.mail_id, isTrustedForImages(detail)),
        loadMails(),
      ]);
    }
  }

  async function handleChangeKind(kind: MailKind) {
    if (detail === null) return;
    setMoreOpen(false);
    const res = await api.call("set_sender_kind", {
      sender: detail.from,
      kind,
      request_key: makeRequestKey(),
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await Promise.all([
        loadDetail(detail.mail_id, isTrustedForImages(detail)),
        loadMails(),
      ]);
    }
  }

  async function handleCopySender() {
    if (detail === null) return;
    setMoreOpen(false);
    try {
      await navigator.clipboard.writeText(detail.from);
      showToast({ message: t(locale, "mail.copiedSender") });
    } catch {
      showToast({ message: t(locale, "mail.copiedSender") });
    }
  }

  async function handleApprovalDecision(decision: "approve" | "reject") {
    const pending = detail?.pending_approval;
    if (detail === null || pending === null || pending === undefined) return;
    if (resolvingApproval) return;
    setResolvingApproval(true);
    const res =
      decision === "approve"
        ? await api.call("approve", {
            approval_id: pending.approval_id,
            ...(allowRecipients ? { allow_recipients: true } : {}),
          })
        : await api.call("reject", { approval_id: pending.approval_id });
    setResolvingApproval(false);
    if (res.kind === "result") {
      const ok = res.result.status === "ok" || res.result.status === "rejected";
      showToast({
        message: msg(locale, res.result.message_id, res.result.message_params),
        tone:
          decision === "approve" && res.result.status === "ok"
            ? "success"
            : "neutral",
      });
      if (ok) {
        await Promise.all([
          loadDetail(detail.mail_id, isTrustedForImages(detail)),
          loadMails(),
          refreshSummary(),
        ]);
      }
    } else if (res.kind === "network_error") {
      showToast({ message: msg(locale, res.message_id) });
    }
  }

  async function handleRelease() {
    if (detail === null) return;
    const parsedMailId = MailId.safeParse(detail.mail_id);
    if (!parsedMailId.success) return;
    setConfirmRelease(false);
    const res = await api.call("release_quarantined", {
      mail_id: parsedMailId.data,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05"), tone: "success" });
      await Promise.all([
        loadDetail(detail.mail_id),
        loadMails(),
        refreshSummary(),
      ]);
    }
  }

  function closeDomainPopup() {
    if (addingDomain) return;
    setDomainServiceId(null);
    moreBtnRef.current?.focus();
  }

  async function handleAddDomain() {
    if (addingDomain || detail === null || detail.mail_id !== selectedId)
      return;
    const parsedMailId = MailId.safeParse(detail.mail_id);
    if (!parsedMailId.success) return;
    const svc = detail.candidate_services.find(
      (s) => s.service_id === domainServiceId,
    );
    if (svc === undefined) return;
    setAddingDomain(true);
    try {
      const res = await api.call("add_service_domain", {
        mail_id: parsedMailId.data,
        service_id: svc.service_id,
      });
      if (res.kind === "result") {
        showToast({
          message: msg(
            locale,
            res.result.message_id,
            res.result.message_params,
          ),
        });
        if (res.result.status === "ok") {
          setDomainServiceId(null);
          moreBtnRef.current?.focus();
          setDetail((current) =>
            current?.mail_id === detail.mail_id
              ? { ...current, candidate_services: [] }
              : current,
          );
        }
      } else if (res.kind === "network_error") {
        showToast({ message: msg(locale, res.message_id) });
      }
    } finally {
      setAddingDomain(false);
    }
  }

  function buildMailPath(mail: ScreenMailItem): string {
    if (tab === "quarantine") {
      return `/quarantine/${mail.mail_id}`;
    }
    const params = new URLSearchParams({ tab });
    if (addressFilter !== "") params.set("address", addressFilter);
    return `/mail/${mail.mail_id}?${params.toString()}`;
  }

  const dismissNotice = useCallback((key: string) => {
    setDismissedNotices((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      saveDismissedNotices(next);
      return next;
    });
  }, []);

  const canDeleteDetail =
    detail !== null &&
    (detail.direction === "received" || detail.outgoing_status !== "waiting");

  const unverifiedNoticeKey =
    detail === null ? "" : `${detail.mail_id}:unverified`;
  const blockedImagesNoticeKey =
    detail === null ? "" : `${detail.mail_id}:blockedImages`;
  const showUnverifiedNotice =
    detail !== null &&
    detail.direction === "received" &&
    !detail.sender_verified &&
    !dismissedNotices.has(unverifiedNoticeKey);
  const showBlockedImagesNotice =
    detail !== null &&
    detail.has_blocked_images &&
    !dismissedNotices.has(blockedImagesNoticeKey);
  const showNoticeStack =
    detail !== null &&
    (detail.risk.length > 0 || showUnverifiedNotice || showBlockedImagesNotice);
  const canAddDomain =
    detail?.direction === "received" &&
    detail.mail_id === selectedId &&
    detail.candidate_services.length > 0;

  const pendingApproval = detail?.pending_approval ?? null;
  const allowableRecipients =
    pendingApproval?.kind === "send" &&
    pendingApproval.from_personal !== true &&
    pendingApproval.allowable_recipients !== undefined &&
    pendingApproval.allowable_recipients.length > 0
      ? pendingApproval.allowable_recipients
      : [];

  return (
    <div className={styles.page}>
      <div
        className={cx(
          styles.toolbar,
          detail !== null && styles.toolbarHasDetail,
        )}
      >
        <SegmentedControl
          ariaLabel={t(locale, "nav.mail")}
          roleMode="tablist"
          variant="rect"
          size="lg"
          options={tabOptions}
          value={tab}
          onChange={(nextTab) => {
            setTab(nextTab);
            if (nextTab === "sent") setKindFilter("");
            setSelectedId(null);
            navigate(
              nextTab === "quarantine" ? "/quarantine" : `/mail?tab=${nextTab}`,
            );
          }}
        />
        <div className={styles.filters}>
          <Input
            type="search"
            value={query}
            placeholder={t(locale, "mail.searchPlaceholder")}
            ariaLabel={t(locale, "mail.searchPlaceholder")}
            prefixIcon={<Search size={14} strokeWidth={1.75} />}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            ariaLabel={t(locale, "mail.filterAgent")}
            value={agentFilter}
            options={[
              {
                value: "",
                label: `${t(locale, "mail.filterAgent")}: ${t(locale, "common.all")}`,
              },
              ...agents.map((a) => ({
                value: a.agent_id,
                label: a.name,
                icon: (
                  <AgentAvatar
                    name={a.name}
                    seed={a.agent_id}
                    avatar={a.avatar}
                    size="xs"
                  />
                ),
              })),
            ]}
            onChange={setAgentFilter}
          />
          <Select
            ariaLabel={t(locale, "mail.filterAddress")}
            value={addressFilter}
            options={[
              {
                value: "",
                label: `${t(locale, "mail.filterAddress")}: ${t(locale, "common.all")}`,
              },
              ...addresses.map((a) => ({
                value: a.address_id,
                label: a.address,
              })),
            ]}
            onChange={setAddressFilter}
          />
          {tab !== "sent" && (
            <Select
              ariaLabel={t(locale, "mail.filterKind")}
              value={kindFilter}
              options={[
                {
                  value: "",
                  label: `${t(locale, "mail.filterKind")}: ${t(locale, "common.all")}`,
                },
                ...MAIL_KINDS.map((k) => ({
                  value: k,
                  label: codeLabel(locale, "mail_kind", k),
                })),
              ]}
              onChange={setKindFilter}
            />
          )}
        </div>
      </div>

      <div className={cx(styles.panes, detail !== null && styles.hasDetail)}>
        <div className={styles.listPane}>
          {mails.length === 0 ? (
            <div className={styles.pad}>
              <EmptyState title={t(locale, "mail.empty")} />
            </div>
          ) : (
            mails.map((item) => {
              const unread =
                item.direction === "received" && item.is_read === false;
              const active = selectedId === item.mail_id;
              const iconTarget =
                item.direction === "sent" ? item.to : item.from;
              return (
                <button
                  key={item.mail_id}
                  type="button"
                  onClick={() => {
                    if (unread) {
                      setMails((prev) =>
                        prev.map((m) =>
                          m.mail_id === item.mail_id
                            ? { ...m, is_read: true }
                            : m,
                        ),
                      );
                    }
                    setSelectedId(item.mail_id);
                    navigate(buildMailPath(item));
                    // On a phone the opened mail replaces the list in the
                    // same page, so start it at the top, not where the list
                    // was scrolled to. Wide screens scroll each pane instead.
                    if (window.matchMedia?.("(max-width: 767px)").matches)
                      window.scrollTo({ top: 0 });
                  }}
                  className={cx(
                    styles.mailRow,
                    unread && styles.mailRowUnread,
                    active && styles.mailRowActive,
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cx(
                      styles.unreadDot,
                      unread && styles.unreadDotVisible,
                    )}
                  />
                  <ServiceIcon
                    name={iconTarget}
                    size="sm"
                    className={styles.rowIcon}
                  />
                  <div className={styles.rowBody}>
                    <div className={styles.rowTop}>
                      <span
                        className={cx(
                          styles.rowSender,
                          unread && styles.rowSenderUnread,
                        )}
                      >
                        {item.direction === "sent"
                          ? `${t(locale, "mail.to")}: ${item.to}`
                          : item.from}
                      </span>
                      <span
                        className={cx(
                          styles.rowTime,
                          unread && styles.rowTimeUnread,
                        )}
                      >
                        {formatDateTime(item.received_at)}
                      </span>
                    </div>
                    <span
                      className={cx(
                        styles.rowSubject,
                        unread && styles.rowSubjectUnread,
                      )}
                    >
                      {screenSubject(locale, item.subject)}
                    </span>
                    <div className={styles.rowTags}>
                      {item.has_pending_approval === true && (
                        <span className={styles.pendingPill}>
                          <span
                            className={styles.pendingDot}
                            aria-hidden="true"
                          />
                          {t(locale, "mail.badge.pendingApproval")}
                        </span>
                      )}
                      {item.status === "quarantined" && (
                        <span className={styles.quarantinePill}>
                          <span
                            className={styles.quarantineDot}
                            aria-hidden="true"
                          />
                          {t(locale, "mail.tab.quarantine")}
                        </span>
                      )}
                      {item.hidden_from_agents === true && (
                        <span className={styles.hiddenPill}>
                          {t(locale, "mail.badge.hidden")}
                        </span>
                      )}
                      <span className={styles.rowAddress}>
                        {item.direction === "sent" ? item.from : item.to}
                      </span>
                      {item.direction === "sent" ? (
                        <>
                          {item.sender_agent !== null && (
                            <span className={styles.rowKind}>
                              {item.sender_agent.name}
                            </span>
                          )}
                          {item.outgoing_status !== null &&
                            item.has_pending_approval !== true && (
                              <StatusTag
                                tone={
                                  item.outgoing_status === "waiting" ||
                                  item.outgoing_status === "unknown" ||
                                  item.outgoing_status === "failed"
                                    ? "warning"
                                    : "neutral"
                                }
                                icon={<Send size={11} strokeWidth={1.75} />}
                                label={codeLabel(
                                  locale,
                                  "outgoing_status",
                                  item.outgoing_status,
                                )}
                              />
                            )}
                        </>
                      ) : (
                        <span className={styles.rowKind}>
                          {codeLabel(locale, "mail_kind", item.kind)}
                        </span>
                      )}
                      {item.has_attachments && (
                        <Paperclip
                          size={12}
                          strokeWidth={1.75}
                          aria-hidden="true"
                          className={styles.rowAttachIcon}
                        />
                      )}
                      {item.risk.length > 0 && (
                        <StatusTag
                          tone="warning"
                          icon={<AlertTriangle size={11} strokeWidth={1.75} />}
                          label={codeLabel(locale, "risk", item.risk[0] ?? "")}
                        />
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
          {nextCursor !== null && (
            <div className={styles.loadMore}>
              <Button
                variant="secondary"
                size="sm"
                isLoading={loadingMore}
                onClick={() => void handleLoadMore()}
              >
                {t(locale, "mail.loadMore")}
              </Button>
            </div>
          )}
        </div>

        <div className={styles.detailPane}>
          {detail === null ? (
            <div className={styles.emptyDetail}>
              <EmptyState title={t(locale, "mail.selectPrompt")} />
            </div>
          ) : (
            <article key={detail.mail_id} className={styles.article}>
              <div className={styles.detailHeader}>
                <div className={styles.mobileBack}>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<ChevronLeft size={15} strokeWidth={1.75} />}
                    onClick={() => setSelectedId(null)}
                  >
                    {t(locale, "mail.backToList")}
                  </Button>
                </div>

                <div className={styles.subjectRow}>
                  <h2 className={styles.subject}>{detail.subject}</h2>
                  <div className={styles.actionGroup}>
                    {detail.direction === "received" &&
                      detail.status !== "discarded" && (
                        <button
                          type="button"
                          disabled={togglingHidden}
                          aria-label={t(
                            locale,
                            detail.hidden_from_agents === true
                              ? "mail.action.showToAgents"
                              : "mail.action.hideFromAgents",
                          )}
                          title={t(
                            locale,
                            detail.hidden_from_agents === true
                              ? "mail.action.showToAgents"
                              : "mail.action.hideFromAgents",
                          )}
                          onClick={() => void handleToggleHidden()}
                          className={cx(
                            styles.iconBtn,
                            detail.hidden_from_agents === true &&
                              styles.iconBtnActive,
                          )}
                        >
                          {detail.hidden_from_agents === true ? (
                            <EyeOff size={15} strokeWidth={1.75} />
                          ) : (
                            <Eye size={15} strokeWidth={1.75} />
                          )}
                        </button>
                      )}
                    {tab === "trash" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<RotateCcw size={13} strokeWidth={1.75} />}
                        onClick={() => void handleRestoreMail()}
                      >
                        {t(locale, "common.undo")}
                      </Button>
                    )}
                    {canDeleteDetail && tab !== "trash" && (
                      <button
                        type="button"
                        aria-label={t(locale, "mail.action.delete")}
                        title={t(locale, "mail.action.delete")}
                        onClick={() => void handleDeleteMail()}
                        className={cx(styles.iconBtn, styles.iconBtnDanger)}
                      >
                        <Trash2 size={15} strokeWidth={1.75} />
                      </button>
                    )}
                    <button
                      ref={moreBtnRef}
                      type="button"
                      aria-label={t(locale, "mail.action.more")}
                      title={t(locale, "mail.action.more")}
                      aria-haspopup="menu"
                      aria-expanded={moreOpen}
                      onClick={() => setMoreOpen((prev) => !prev)}
                      className={styles.iconBtn}
                    >
                      <MoreHorizontal size={15} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                <div className={styles.senderRow}>
                  <div className={styles.senderIdentity}>
                    <ServiceIcon
                      name={
                        detail.direction === "sent" ? detail.to : detail.from
                      }
                      size="sm"
                    />
                    <div className={styles.senderLines}>
                      <div className={styles.senderMain}>
                        <span className={styles.metaLabel}>
                          {t(locale, "mail.from")}:
                        </span>{" "}
                        <span className={styles.senderValue}>
                          {detail.from}
                        </span>
                      </div>
                      <div className={styles.recipientLine}>
                        <span>
                          {t(locale, "mail.to")}: {detail.to}
                        </span>
                        {detail.cc.length > 0 && (
                          <span>
                            {" · "}
                            {t(locale, "mail.cc")}: {detail.cc.join(", ")}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <span className={styles.detailTime}>
                    {formatDateTime(detail.received_at)}
                  </span>
                </div>

                <div className={styles.agentsRow}>
                  {detail.direction === "sent" ? (
                    <>
                      <span className={styles.agentsLabel}>
                        {t(locale, "mail.sentBy")}:
                      </span>
                      {detail.sender_agent !== null ? (
                        <button
                          type="button"
                          onClick={() =>
                            openAgent(detail.sender_agent?.agent_id ?? "")
                          }
                          className={styles.agentPill}
                        >
                          <AgentAvatar
                            name={detail.sender_agent.name}
                            seed={detail.sender_agent.agent_id}
                            avatar={
                              detail.sender_agent.avatar ??
                              avatarByAgentId.get(
                                detail.sender_agent.agent_id,
                              ) ??
                              null
                            }
                            size="xs"
                          />
                          <span>{detail.sender_agent.name}</span>
                        </button>
                      ) : (
                        <span className={styles.agentsNone}>—</span>
                      )}
                      {detail.outgoing_status === "unknown" && (
                        <span role="alert">{msg(locale, "E11")}</span>
                      )}
                      {detail.outgoing_status !== null &&
                        pendingApproval === null && (
                          <StatusTag
                            tone={
                              detail.outgoing_status === "waiting" ||
                              detail.outgoing_status === "unknown" ||
                              detail.outgoing_status === "failed"
                                ? "warning"
                                : "neutral"
                            }
                            icon={<Send size={11} strokeWidth={1.75} />}
                            label={codeLabel(
                              locale,
                              "outgoing_status",
                              detail.outgoing_status,
                            )}
                          />
                        )}
                    </>
                  ) : (
                    <>
                      <span className={styles.agentsLabel}>
                        {t(locale, "mail.readableAgents")}:
                      </span>
                      {detail.readable_agents.length > 0 ? (
                        detail.readable_agents.map((ag) => (
                          <button
                            key={ag.agent_id}
                            type="button"
                            onClick={() => openAgent(ag.agent_id)}
                            className={styles.agentPill}
                          >
                            <AgentAvatar
                              name={ag.name}
                              seed={ag.agent_id}
                              avatar={
                                ag.avatar ??
                                avatarByAgentId.get(ag.agent_id) ??
                                null
                              }
                              size="xs"
                            />
                            <span>{ag.name}</span>
                          </button>
                        ))
                      ) : (
                        <span className={styles.agentsNone}>—</span>
                      )}
                      {detail.hidden_from_agents === true && (
                        <span className={styles.hiddenActivePill}>
                          <EyeOff size={11} strokeWidth={2} />
                          {t(locale, "mail.hiddenBadge")}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {pendingApproval !== null && (
                <div className={styles.approvalBar}>
                  <div className={styles.approvalLead}>
                    <AgentAvatar
                      name={pendingApproval.agent_name}
                      avatar={
                        pendingApproval.agent_avatar ??
                        avatarByAgentName.get(pendingApproval.agent_name) ??
                        null
                      }
                      size="sm"
                    />
                    <div className={styles.approvalCopy}>
                      <div className={styles.approvalTitle}>
                        {pendingApproval.kind === "send"
                          ? t(locale, "mail.approval.sendTitle", {
                              agent: pendingApproval.agent_name,
                            })
                          : t(locale, "mail.approval.codeTitle", {
                              agent: pendingApproval.agent_name,
                            })}
                      </div>
                      <div className={styles.approvalDesc}>
                        {pendingApproval.kind === "send"
                          ? pendingApproval.from_personal === true &&
                            pendingApproval.address !== null
                            ? msg(locale, "W09", {
                                address: pendingApproval.address,
                              })
                            : `${t(locale, "mail.to")}: ${detail.to}`
                          : t(locale, "mail.approval.codeDesc", {
                              agent: pendingApproval.agent_name,
                            })}
                      </div>
                      <SendWarning current={pendingApproval} />
                      {!pendingApproval.send_blocked &&
                        allowableRecipients.length > 0 && (
                          <label className={styles.allowCheck}>
                            <input
                              type="checkbox"
                              checked={allowRecipients}
                              onChange={(e) =>
                                setAllowRecipients(e.target.checked)
                              }
                            />
                            <span>
                              {t(locale, "approvals.send.allowNextTime")} (
                              {allowableRecipients.join(", ")})
                            </span>
                          </label>
                        )}
                    </div>
                  </div>
                  <div className={styles.approvalActions}>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={resolvingApproval}
                      onClick={() => void handleApprovalDecision("reject")}
                    >
                      {t(locale, "approvals.reject")}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      isLoading={resolvingApproval}
                      disabled={!!pendingApproval.send_blocked}
                      onClick={() => void handleApprovalDecision("approve")}
                    >
                      {pendingApproval.kind === "send"
                        ? t(locale, "approvals.approveSend")
                        : t(locale, "approvals.approve")}
                    </Button>
                  </div>
                </div>
              )}

              {detail.status === "quarantined" && (
                <div className={styles.quarantineBanner}>
                  <div className={styles.quarantineCopy}>
                    <div className={styles.quarantineTitle}>
                      {t(locale, "mail.quarantine.title")}
                    </div>
                  </div>
                  <div className={styles.approvalActions}>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleDiscardQuarantined()}
                    >
                      {t(locale, "mail.quarantine.discard")}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setConfirmRelease(true)}
                    >
                      {t(locale, "mail.quarantine.release")}
                    </Button>
                  </div>
                </div>
              )}

              {showNoticeStack ? (
                <div className={styles.noticeStack}>
                  {detail.risk.length > 0 && (
                    <div className={styles.rowTags}>
                      {detail.risk.map((r) => (
                        <StatusTag
                          key={r}
                          tone="warning"
                          icon={<AlertTriangle size={12} strokeWidth={1.75} />}
                          label={codeLabel(locale, "risk", r)}
                        />
                      ))}
                    </div>
                  )}

                  {showUnverifiedNotice && (
                    <div className={styles.subtleNotice}>
                      <AlertTriangle
                        size={13}
                        strokeWidth={1.8}
                        aria-hidden="true"
                        className={styles.warnIcon}
                      />
                      <span className={styles.subtleNoticeText}>
                        {msg(locale, "W03")}
                      </span>
                      <button
                        type="button"
                        aria-label={t(locale, "common.close")}
                        title={t(locale, "common.close")}
                        onClick={() => dismissNotice(unverifiedNoticeKey)}
                        className={styles.noticeCloseBtn}
                      >
                        <X size={13} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {showBlockedImagesNotice && (
                    <div className={styles.subtleNotice}>
                      <Shield
                        size={13}
                        strokeWidth={1.8}
                        aria-hidden="true"
                        className={styles.shieldIcon}
                      />
                      <span className={styles.subtleNoticeText}>
                        {t(locale, "mail.blockedImages")}
                      </span>
                      <button
                        type="button"
                        onClick={() => void loadDetail(detail.mail_id, true)}
                        className={styles.inlineLinkBtn}
                      >
                        {t(locale, "mail.showImages")}
                      </button>
                      <button
                        type="button"
                        aria-label={t(locale, "common.close")}
                        title={t(locale, "common.close")}
                        onClick={() => dismissNotice(blockedImagesNoticeKey)}
                        className={styles.noticeCloseBtn}
                      >
                        <X size={13} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              ) : null}

              <div className={styles.bodyWrap}>
                {detail.sanitized_html !== null ? (
                  <iframe
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    referrerPolicy="no-referrer"
                    title={t(locale, "mail.htmlFrameTitle")}
                    {...(detail.html_frame_path !== undefined &&
                    detail.html_frame_path !== null &&
                    detail.html_frame_path !== ""
                      ? { src: detail.html_frame_path }
                      : { srcDoc: detail.sanitized_html })}
                    className={styles.htmlFrame}
                  />
                ) : (
                  <div className={styles.plainBody}>
                    {renderLinkedText(detail.text ?? "")}
                  </div>
                )}
              </div>

              {detail.attachments.length > 0 && (
                <div className={styles.attachments}>
                  <Text variant="caption" tone="muted" as="span">
                    {t(locale, "mail.attachments")}
                  </Text>
                  <div className={styles.attachmentList}>
                    {detail.attachments.map((att) => (
                      <a
                        key={att.attachment_id}
                        href={att.download_path}
                        download={att.name}
                        className={styles.attachmentLink}
                      >
                        <Paperclip
                          size={13}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span>{att.name}</span>
                        <span className={styles.attachmentMeta}>
                          {att.type}, {formatBytes(att.size)}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </article>
          )}
        </div>
      </div>

      {moreOpen &&
        detail !== null &&
        createPortal(
          <div
            ref={moreMenuRef}
            role="menu"
            className={styles.moreMenu}
            style={
              moreCoords === null
                ? undefined
                : { top: `${moreCoords.top}px`, right: `${moreCoords.right}px` }
            }
          >
            <button
              type="button"
              role="menuitem"
              className={styles.moreItem}
              onClick={() => void handleCopySender()}
            >
              <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{t(locale, "mail.action.copySender")}</span>
            </button>
            {canAddDomain && (
              <button
                type="button"
                role="menuitem"
                aria-haspopup="dialog"
                className={styles.moreItem}
                onClick={() => {
                  setMoreOpen(false);
                  setDomainServiceId("");
                }}
              >
                <Link2 size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>{t(locale, "mail.addDomain")}</span>
              </button>
            )}
            {detail.direction === "received" && (
              <>
                <div className={styles.moreDivider} />
                <div className={styles.moreSectionLabel}>
                  {t(locale, "mail.action.senderKind")}
                </div>
                <div className={styles.kindChipGrid}>
                  {MAIL_KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="menuitemradio"
                      aria-checked={detail.kind === k}
                      onClick={() => void handleChangeKind(k)}
                      className={cx(
                        styles.kindChip,
                        detail.kind === k && styles.kindChipActive,
                      )}
                    >
                      {codeLabel(locale, "mail_kind", k)}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>,
          document.body,
        )}

      {canAddDomain && domainServiceId !== null && (
        <Popup
          open
          size="sm"
          title={t(locale, "mail.addDomain")}
          closeLabel={t(locale, "common.close")}
          onClose={closeDomainPopup}
          footer={
            <>
              <Button
                variant="secondary"
                onClick={closeDomainPopup}
                disabled={addingDomain}
              >
                {t(locale, "common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!domainServiceId}
                isLoading={addingDomain}
                onClick={() => void handleAddDomain()}
              >
                {t(locale, "common.add")}
              </Button>
            </>
          }
        >
          <Text
            variant="secondary"
            tone="secondary"
            className={cx(styles.domainHelp)}
          >
            {t(locale, "mail.domainHelp", { domain: detail.sender_domain })}
          </Text>
          {!detail.sender_verified && (
            <Text variant="secondary" tone="danger">
              {msg(locale, "W03")}
            </Text>
          )}
          <Select
            label={t(locale, "agent.service.nameLabel")}
            placeholder={t(locale, "mail.chooseService")}
            value={domainServiceId}
            options={detail.candidate_services.map((s) => ({
              value: s.service_id,
              label: s.name,
            }))}
            disabled={addingDomain}
            onChange={setDomainServiceId}
          />
        </Popup>
      )}

      <ConfirmPopup
        open={confirmRelease}
        title={t(locale, "mail.quarantine.release")}
        message={msg(locale, "C08", {
          agent: detail?.readable_agents[0]?.name ?? "",
        })}
        confirmLabel={msg(locale, "C08", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
        tone="primary"
        onClose={() => setConfirmRelease(false)}
        onConfirm={() => void handleRelease()}
      />
    </div>
  );
}
