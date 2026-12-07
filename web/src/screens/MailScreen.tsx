// S11 Mail screen (stage 6: Inbox, Sent, All, and conditional Quarantine tab).
// Renders HTML bodies inside a strict empty-sandbox iframe.
// See docs/04_design/02_internal/04_screen_detail.md「3-3. S11 メール」「3-5. S05 隔離」
import { AlertTriangle, Paperclip, Search, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { MAIL_KINDS, type MailKind } from "../../../src/shared/codes";
import { AddressId, AgentId, MailId } from "../../../src/shared/ids";
import {
  AnyMailId,
  type MailScreenTab,
  type ScreenAddress,
  type ScreenMailItem,
  type ScreenOutput,
} from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { cx } from "../components/cx";
import { EmptyState } from "../components/EmptyState";
import { Input } from "../components/Input";
import { Select } from "../components/Select";
import { StatusTag } from "../components/StatusTag";
import { Tabs, type TabItem } from "../components/Tabs";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import { codeLabel, msg, t } from "../lib/i18n";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./MailScreen.module.css";

export type MailScreenProps = {
  initialTab?: MailScreenTab;
  initialMailId?: string;
  initialAddressId?: string;
};

const SEARCH_DEBOUNCE_MS = 500;

type MailDetail = ScreenOutput<"read_any_mail">;

function parseTab(value: string): MailScreenTab {
  return value === "sent" || value === "all" || value === "quarantine"
    ? value
    : "inbox";
}

function parseMailKind(value: string): MailKind | undefined {
  return MAIL_KINDS.find((k) => k === value);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MailScreen({
  initialTab,
  initialMailId,
  initialAddressId,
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
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialMailId ?? null,
  );
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [domainServiceId, setDomainServiceId] = useState("");
  const [confirmRelease, setConfirmRelease] = useState(false);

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
    async (mailIdText: string, allowExternalImages = false) => {
      const parsed = AnyMailId.safeParse(mailIdText);
      if (!parsed.success) {
        setDetail(null);
        return;
      }
      const res = await api.call("read_any_mail", {
        mail_id: parsed.data,
        allow_external_images: allowExternalImages,
      });
      if (
        res.kind === "result" &&
        res.result.status === "ok" &&
        res.result.data !== undefined
      ) {
        setDetail(res.result.data);
        setDomainServiceId(
          res.result.data.candidate_services[0]?.service_id ?? "",
        );
      } else {
        setDetail(null);
        // Say so, instead of leaving an empty pane that looks like nothing
        // was selected.
        if (res.kind === "network_error")
          showToast({ message: msg(locale, res.message_id) });
      }
    },
    [api, locale, showToast],
  );

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId, false);
  }, [selectedId, loadDetail]);

  const quarantinedCount = summary?.quarantined_count ?? 0;
  const tabItems: TabItem[] = [
    { id: "inbox", label: t(locale, "mail.tab.inbox") },
    { id: "sent", label: t(locale, "mail.tab.sent") },
    { id: "all", label: t(locale, "mail.tab.all") },
    ...(quarantinedCount > 0 || tab === "quarantine"
      ? [
          {
            id: "quarantine",
            label: t(locale, "mail.tab.quarantine"),
            count: quarantinedCount,
          },
        ]
      : []),
  ];

  async function handleDiscard() {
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

  async function handleRelease() {
    if (detail === null) return;
    const parsedMailId = MailId.safeParse(detail.mail_id);
    if (!parsedMailId.success) return;
    setConfirmRelease(false);
    const res = await api.call("release_quarantined", {
      mail_id: parsedMailId.data,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await Promise.all([
        loadDetail(detail.mail_id, false),
        loadMails(),
        refreshSummary(),
      ]);
    }
  }

  async function handleAddDomain() {
    if (detail === null) return;
    const parsedMailId = MailId.safeParse(detail.mail_id);
    if (!parsedMailId.success) return;
    const svc = detail.candidate_services.find(
      (s) => s.service_id === domainServiceId,
    );
    if (svc === undefined) return;
    const res = await api.call("add_service_domain", {
      mail_id: parsedMailId.data,
      service_id: svc.service_id,
    });
    if (res.kind === "result" && res.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await loadDetail(detail.mail_id, false);
    }
  }

  const agents = summary?.agents ?? [];

  function buildMailPath(mail: ScreenMailItem): string {
    if (tab === "quarantine" || mail.status === "quarantined") {
      return `/quarantine/${mail.mail_id}`;
    }
    const params = new URLSearchParams({ tab });
    if (addressFilter !== "") params.set("address", addressFilter);
    return `/mail/${mail.mail_id}?${params.toString()}`;
  }

  return (
    <div className={styles.page}>
      <div className={styles.toolbar}>
        <Tabs
          ariaLabel={t(locale, "nav.mail")}
          activeId={tab}
          onChange={(next) => {
            const nextTab = parseTab(next);
            setTab(nextTab);
            if (nextTab === "sent") setKindFilter("");
            setSelectedId(null);
            navigate(
              nextTab === "quarantine" ? "/quarantine" : `/mail?tab=${nextTab}`,
            );
          }}
          items={tabItems}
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
              ...agents.map((a) => ({ value: a.agent_id, label: a.name })),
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
            mails.map((item) => (
              <button
                key={item.mail_id}
                type="button"
                onClick={() => {
                  setSelectedId(item.mail_id);
                  navigate(buildMailPath(item));
                }}
                className={cx(
                  styles.mailRow,
                  selectedId === item.mail_id && styles.mailRowActive,
                )}
              >
                <div className={styles.rowTop}>
                  <Text variant="secondary" as="span">
                    {item.direction === "sent"
                      ? `${t(locale, "mail.to")}: ${item.to}`
                      : item.from}
                  </Text>
                  <Text variant="caption" mono tone="muted">
                    {formatDateTime(item.received_at)}
                  </Text>
                </div>
                <Text variant="body" as="span">
                  {item.subject}
                </Text>
                <div className={styles.rowTags}>
                  <Text variant="caption" mono tone="muted">
                    {item.direction === "sent" ? item.from : item.to}
                  </Text>
                  {item.direction === "sent" ? (
                    <>
                      {item.sender_agent !== null && (
                        <Text variant="caption" tone="muted">
                          {item.sender_agent.name}
                        </Text>
                      )}
                      {item.outgoing_status !== null && (
                        <StatusTag
                          tone={
                            item.outgoing_status === "waiting" ||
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
                    <Text variant="caption" tone="muted">
                      {codeLabel(locale, "mail_kind", item.kind)}
                    </Text>
                  )}
                  {item.has_attachments && (
                    <Paperclip
                      size={12}
                      strokeWidth={1.75}
                      aria-hidden="true"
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
              </button>
            ))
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
            <div className={styles.pad}>
              <EmptyState title={t(locale, "mail.selectPrompt")} />
            </div>
          ) : (
            <article className={styles.article}>
              <div className={styles.mobileBack}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedId(null)}
                >
                  {t(locale, "mail.backToList")}
                </Button>
              </div>
              <Text variant="pageTitle" as="h2">
                {detail.subject}
              </Text>
              <div className={styles.meta}>
                <Text
                  variant="secondary"
                  mono={detail.direction === "sent"}
                  tone="secondary"
                >
                  {t(locale, "mail.from")}: {detail.from}
                </Text>
                <Text variant="secondary" mono tone="secondary">
                  {t(locale, "mail.to")}: {detail.to}
                </Text>
                {detail.cc.length > 0 && (
                  <Text variant="secondary" mono tone="secondary">
                    {t(locale, "mail.cc")}: {detail.cc.join(", ")}
                  </Text>
                )}
                {detail.direction === "sent" ? (
                  <div className={styles.rowTags}>
                    <Text variant="caption" tone="muted">
                      {t(locale, "mail.sentBy")}:{" "}
                      {detail.sender_agent?.name ?? "—"}
                    </Text>
                    {detail.outgoing_status !== null && (
                      <StatusTag
                        tone={
                          detail.outgoing_status === "waiting" ||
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
                  </div>
                ) : (
                  <Text variant="caption" tone="muted">
                    {t(locale, "mail.readableAgents")}:{" "}
                    {detail.readable_agents.map((a) => a.name).join(", ") ||
                      "—"}
                  </Text>
                )}
              </div>

              {detail.direction === "received" && !detail.sender_verified && (
                <WarningBanner message={msg(locale, "W03")} />
              )}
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

              {detail.candidate_services.length > 0 && (
                <div className={styles.domainRow}>
                  <Select
                    ariaLabel={t(locale, "mail.addDomain")}
                    value={domainServiceId}
                    options={detail.candidate_services.map((s) => ({
                      value: s.service_id,
                      label: s.name,
                    }))}
                    onChange={setDomainServiceId}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleAddDomain()}
                  >
                    {t(locale, "mail.addDomain")}
                  </Button>
                </div>
              )}

              {detail.has_blocked_images && (
                <WarningBanner
                  message={t(locale, "mail.blockedImages")}
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void loadDetail(detail.mail_id, true)}
                    >
                      {t(locale, "mail.showImages")}
                    </Button>
                  }
                />
              )}

              {detail.sanitized_html !== null ? (
                <iframe
                  sandbox=""
                  referrerPolicy="no-referrer"
                  title={t(locale, "mail.htmlFrameTitle")}
                  srcDoc={detail.sanitized_html}
                  className={styles.htmlFrame}
                />
              ) : (
                <pre className={styles.plainBody}>{detail.text ?? ""}</pre>
              )}

              {detail.attachments.length > 0 && (
                <div className={styles.attachments}>
                  <Text variant="sectionTitle" as="h3">
                    {t(locale, "mail.attachments")}
                  </Text>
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
                      <Text variant="caption" mono tone="muted" as="span">
                        ({att.type}, {formatBytes(att.size)})
                      </Text>
                    </a>
                  ))}
                </div>
              )}

              {detail.status === "quarantined" && (
                <div className={styles.quarantineBar}>
                  <Button
                    variant="secondary"
                    onClick={() => void handleDiscard()}
                  >
                    {t(locale, "mail.quarantine.discard")}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => setConfirmRelease(true)}
                  >
                    {t(locale, "mail.quarantine.release")}
                  </Button>
                </div>
              )}
            </article>
          )}
        </div>
      </div>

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
