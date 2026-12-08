// Command-palette style global search popup (Cmd/Ctrl+K or top bar search button).
// Fixed height with borderless top search bar, grouped results (Quick Actions,
// Agents, Addresses & Services, Mail), keyboard navigation, and a bottom
// pinned sliding-pill filter bar.
// See docs/04_design/01_external/11_ui_design.md「4. ポップアップ（モーダル）の共通規範」
import { AlertTriangle, Mail, Plus, Search, Settings, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { systemClock } from "../../../src/shared/clock";
import type {
  AgentSummary,
  ScreenAddress,
  ScreenMailItem,
} from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import { ModalShell } from "../components/ModalShell";
import { SegmentedControl } from "../components/SegmentedControl";
import { ServiceIcon } from "../components/ServiceIcon";
import { cx } from "../components/cx";
import { codeLabel, t } from "../lib/i18n";
import { screenSubject } from "../lib/subject";
import { formatRelativeTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./SearchPopup.module.css";

export type SearchPopupProps = {
  open: boolean;
  onClose: () => void;
  onOpenRegister?: () => void;
};

type SearchFilter = "all" | "agents" | "addresses" | "mails" | "actions";

type QuickActionItem = {
  id: string;
  title: string;
  subtitle: string;
  shortcut?: string;
  badge?: number;
  icon: "register" | "settings" | "mail" | "quarantine";
  keywords: string;
  run: () => void;
};

type FlatEntry =
  | { kind: "action"; key: string; item: QuickActionItem }
  | { kind: "agent"; key: string; item: AgentSummary }
  | { kind: "address"; key: string; item: ScreenAddress }
  | { kind: "mail"; key: string; item: ScreenMailItem };

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
}

export function SearchPopup({
  open,
  onClose,
  onOpenRegister,
}: SearchPopupProps) {
  const { locale, api, navigate, summary } = useApp();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [activeKey, setActiveKey] = useState<string>("");
  const [addresses, setAddresses] = useState<readonly ScreenAddress[]>([]);
  const [mails, setMails] = useState<readonly ScreenMailItem[]>([]);

  // Reset state and fetch addresses whenever the palette opens.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setFilter("all");
    requestAnimationFrame(() => inputRef.current?.focus());

    let cancelled = false;
    void api
      .call("list_addresses", { include_personal: true })
      .then((outcome) => {
        if (cancelled) return;
        if (
          outcome.kind === "result" &&
          outcome.result.status === "ok" &&
          outcome.result.data !== undefined
        ) {
          setAddresses(outcome.result.data.addresses);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, api]);

  // Fetch recent or matching mails (debounced when typing).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const trimmed = query.trim();
    const timer = window.setTimeout(
      () => {
        void api
          .call("list_all_mails", {
            tab: "all",
            limit: 8,
            ...(trimmed !== "" ? { query: trimmed } : {}),
          })
          .then((outcome) => {
            if (cancelled) return;
            if (
              outcome.kind === "result" &&
              outcome.result.status === "ok" &&
              outcome.result.data !== undefined
            ) {
              setMails(outcome.result.data.mails);
            }
          });
      },
      trimmed === "" ? 0 : 140,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, api]);

  const settingsShortcut = useMemo(
    () => (isMacPlatform() ? "⌘," : "Ctrl+,"),
    [],
  );

  const quickActions = useMemo<readonly QuickActionItem[]>(() => {
    const quarantined = summary?.quarantined_count ?? 0;
    return [
      {
        id: "act:register",
        title: t(locale, "home.registerAgent"),
        subtitle: t(locale, "search.action.registerSub"),
        icon: "register",
        keywords: "register agent oauth api key new エージェント 登録 追加",
        run: () => {
          onClose();
          if (onOpenRegister !== undefined) onOpenRegister();
          else navigate("/");
        },
      },
      {
        id: "act:settings",
        title: t(locale, "search.action.openSettings"),
        subtitle: t(locale, "search.action.settingsSub"),
        shortcut: settingsShortcut,
        icon: "settings",
        keywords:
          "settings preferences language notification gmail connections logs data 設定 言語 通知 連携 履歴",
        run: () => {
          onClose();
          navigate("/settings");
        },
      },
      {
        id: "act:mail",
        title: t(locale, "search.action.openMail"),
        subtitle: t(locale, "search.action.mailSub"),
        icon: "mail",
        keywords: "mail inbox sent messages メール 受信 送信",
        run: () => {
          onClose();
          navigate("/mail");
        },
      },
      ...(quarantined > 0
        ? [
            {
              id: "act:quarantine",
              title: t(locale, "search.action.openQuarantine"),
              subtitle: t(locale, "home.quarantineLink", {
                count: quarantined,
              }),
              badge: quarantined,
              icon: "quarantine" as const,
              keywords: "quarantine paused held mail 隔離 一時停止",
              run: () => {
                onClose();
                navigate("/quarantine");
              },
            },
          ]
        : []),
    ];
  }, [locale, summary, onClose, onOpenRegister, navigate, settingsShortcut]);

  const q = query.trim().toLowerCase();

  const matchedActions = useMemo(() => {
    if (filter !== "all" && filter !== "actions") return [];
    if (q === "") return quickActions;
    return quickActions.filter((a) =>
      `${a.title} ${a.subtitle} ${a.keywords}`.toLowerCase().includes(q),
    );
  }, [filter, q, quickActions]);

  const matchedAgents = useMemo(() => {
    if (filter !== "all" && filter !== "agents") return [];
    const list = (summary?.agents ?? []).filter((a) => a.status !== "revoked");
    if (q === "") return list;
    return list.filter((a) =>
      `${a.name} ${a.addresses.join(" ")}`.toLowerCase().includes(q),
    );
  }, [filter, q, summary]);

  const matchedAddresses = useMemo(() => {
    if (filter !== "all" && filter !== "addresses") return [];
    if (q === "") return addresses;
    return addresses.filter((addr) => {
      const hay = [
        addr.address,
        addr.owner_agent_name ?? "",
        ...addr.services.map((s) => s.name ?? ""),
        ...addr.services.flatMap((s) => s.domains),
        ...addr.shared_with.map((s) => s.name),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [filter, q, addresses]);

  const matchedMails = useMemo(() => {
    if (filter !== "all" && filter !== "mails") return [];
    if (q === "") return filter === "mails" ? mails : mails.slice(0, 4);
    return mails.filter((m) =>
      `${m.subject} ${m.from} ${m.to} ${m.sender_agent?.name ?? ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [filter, q, mails]);

  const flatEntries = useMemo<readonly FlatEntry[]>(() => {
    const out: FlatEntry[] = [];
    for (const item of matchedActions) {
      out.push({ kind: "action", key: item.id, item });
    }
    for (const item of matchedAgents) {
      out.push({ kind: "agent", key: `agt:${item.agent_id}`, item });
    }
    for (const item of matchedAddresses) {
      out.push({ kind: "address", key: `adr:${item.address_id}`, item });
    }
    for (const item of matchedMails) {
      out.push({ kind: "mail", key: `mail:${item.mail_id}`, item });
    }
    return out;
  }, [matchedActions, matchedAgents, matchedAddresses, matchedMails]);

  useEffect(() => {
    if (flatEntries.length === 0) {
      setActiveKey("");
      return;
    }
    if (!flatEntries.some((entry) => entry.key === activeKey)) {
      setActiveKey(flatEntries[0]?.key ?? "");
    }
  }, [flatEntries, activeKey]);

  function openAgent(agent: AgentSummary) {
    onClose();
    navigate(`/agents/${agent.agent_id}`);
  }

  function openAddressPrimary(addr: ScreenAddress) {
    onClose();
    if (addr.owner_agent_id !== null) {
      navigate(`/agents/${addr.owner_agent_id}?tab=addr:${addr.address_id}`);
    } else {
      navigate(`/mail?address=${addr.address_id}`);
    }
  }

  function openAddressMail(addr: ScreenAddress) {
    onClose();
    navigate(`/mail?address=${addr.address_id}`);
  }

  function openMail(mail: ScreenMailItem) {
    onClose();
    navigate(
      mail.status === "quarantined"
        ? `/quarantine/${mail.mail_id}`
        : `/mail/${mail.mail_id}`,
    );
  }

  function executeEntry(entry: FlatEntry) {
    if (entry.kind === "action") entry.item.run();
    else if (entry.kind === "agent") openAgent(entry.item);
    else if (entry.kind === "address") openAddressPrimary(entry.item);
    else openMail(entry.item);
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (flatEntries.length === 0) return;
    const currentIdx = flatEntries.findIndex((e) => e.key === activeKey);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = flatEntries[(currentIdx + 1) % flatEntries.length];
      if (next !== undefined) setActiveKey(next.key);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        flatEntries[(currentIdx - 1 + flatEntries.length) % flatEntries.length];
      if (next !== undefined) setActiveKey(next.key);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = currentIdx >= 0 ? flatEntries[currentIdx] : flatEntries[0];
      if (target !== undefined) executeEntry(target);
    }
  }

  function renderActionGlyph(icon: QuickActionItem["icon"]) {
    switch (icon) {
      case "register":
        return <Plus size={14} strokeWidth={1.9} aria-hidden="true" />;
      case "settings":
        return <Settings size={14} strokeWidth={1.75} aria-hidden="true" />;
      case "quarantine":
        return (
          <AlertTriangle size={14} strokeWidth={1.75} aria-hidden="true" />
        );
      case "mail":
        return <Mail size={14} strokeWidth={1.75} aria-hidden="true" />;
    }
  }

  const nowMs = systemClock.now();

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="command"
      ariaLabel={t(locale, "search.title")}
    >
      {/* Borderless Top Search Bar */}
      <div className={styles.searchHeader}>
        <Search
          size={16}
          strokeWidth={1.85}
          className={styles.searchIcon}
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="search"
          value={query}
          aria-label={t(locale, "search.title")}
          placeholder={t(locale, "search.placeholder")}
          className={styles.searchInput}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleInputKeyDown}
        />
        {query !== "" ? (
          <button
            type="button"
            aria-label={t(locale, "common.clear")}
            className={styles.clearBtn}
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            <X size={13} strokeWidth={1.9} aria-hidden="true" />
          </button>
        ) : (
          <kbd className={styles.escBadge}>Esc</kbd>
        )}
      </div>

      {/* Fixed-Height Scrollable Results */}
      <div
        className={styles.results}
        role="region"
        aria-label={t(locale, "search.title")}
      >
        {flatEntries.length === 0 ? (
          <div className={styles.emptyWrap}>
            <span className={styles.emptyTitle}>
              {t(locale, "search.empty")}
            </span>
          </div>
        ) : (
          <>
            {matchedActions.length > 0 && (
              <section className={styles.group}>
                <div className={styles.groupLabel}>
                  {t(locale, "search.group.actions")}
                </div>
                <div className={styles.groupList}>
                  {matchedActions.map((act) => {
                    const active = activeKey === act.id;
                    return (
                      <div
                        key={act.id}
                        className={cx(styles.row, active && styles.rowActive)}
                        onMouseEnter={() => setActiveKey(act.id)}
                      >
                        <button
                          type="button"
                          className={styles.rowMain}
                          onClick={act.run}
                        >
                          <span className={styles.actionBadge}>
                            {renderActionGlyph(act.icon)}
                          </span>
                          <span className={styles.rowCopy}>
                            <span className={styles.rowTitle}>{act.title}</span>
                            <span className={styles.rowSub}>
                              {act.subtitle}
                            </span>
                          </span>
                          {act.shortcut !== undefined ? (
                            <kbd className={styles.kbd}>{act.shortcut}</kbd>
                          ) : act.badge !== undefined ? (
                            <span className={styles.countPill}>
                              {act.badge}
                            </span>
                          ) : null}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {matchedAgents.length > 0 && (
              <section className={styles.group}>
                <div className={styles.groupLabel}>
                  {t(locale, "search.group.agents")}
                </div>
                <div className={styles.groupList}>
                  {matchedAgents.map((agent) => {
                    const key = `agt:${agent.agent_id}`;
                    const active = activeKey === key;
                    return (
                      <div
                        key={key}
                        className={cx(styles.row, active && styles.rowActive)}
                        onMouseEnter={() => setActiveKey(key)}
                      >
                        <button
                          type="button"
                          className={styles.rowMain}
                          onClick={() => openAgent(agent)}
                        >
                          <AgentAvatar
                            name={agent.name}
                            seed={agent.agent_id}
                            avatar={agent.avatar}
                            size="xs"
                          />
                          <span className={styles.rowCopy}>
                            <span className={styles.rowTitleLine}>
                              <span
                                className={cx(
                                  styles.statusDot,
                                  agent.status === "suspended"
                                    ? styles.dotDanger
                                    : styles.dotSuccess,
                                )}
                                aria-hidden="true"
                              />
                              <span className={styles.rowTitle}>
                                {agent.name}
                              </span>
                            </span>
                            <span className={cx(styles.rowSub, styles.mono)}>
                              {agent.addresses[0] ??
                                codeLabel(locale, "agent_status", agent.status)}
                            </span>
                          </span>
                          <span className={styles.rowRightMeta}>
                            {t(locale, "home.addressesCount", {
                              count: String(agent.address_count),
                            })}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {matchedAddresses.length > 0 && (
              <section className={styles.group}>
                <div className={styles.groupLabel}>
                  {t(locale, "search.group.addresses")}
                </div>
                <div className={styles.groupList}>
                  {matchedAddresses.map((addr) => {
                    const key = `adr:${addr.address_id}`;
                    const active = activeKey === key;
                    const primaryService = addr.services.find(
                      (s) => s.name !== null,
                    );
                    const serviceLabel = addr.services
                      .map((s) => s.name)
                      .filter((n): n is string => n !== null)
                      .join(", ");
                    return (
                      <div
                        key={key}
                        className={cx(styles.row, active && styles.rowActive)}
                        onMouseEnter={() => setActiveKey(key)}
                      >
                        <button
                          type="button"
                          className={styles.rowMain}
                          onClick={() => openAddressPrimary(addr)}
                        >
                          <ServiceIcon
                            {...(addr.kind === "personal"
                              ? { brand: "gmail" }
                              : {})}
                            name={primaryService?.name ?? addr.address}
                            {...(primaryService !== undefined
                              ? { domains: primaryService.domains }
                              : {})}
                            size="sm"
                          />
                          <span className={styles.rowCopy}>
                            <span className={styles.rowTitle}>
                              {serviceLabel !== ""
                                ? serviceLabel
                                : addr.address}
                            </span>
                            <span className={cx(styles.rowSub, styles.mono)}>
                              {addr.address}
                            </span>
                          </span>
                          {addr.owner_agent_name !== null && (
                            <span className={styles.rowRightMeta}>
                              {addr.owner_agent_name}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          className={styles.rowInlineAction}
                          onClick={() => openAddressMail(addr)}
                        >
                          {t(locale, "search.openMail")}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {matchedMails.length > 0 && (
              <section className={styles.group}>
                <div className={styles.groupLabel}>
                  {t(locale, "search.group.mails")}
                </div>
                <div className={styles.groupList}>
                  {matchedMails.map((mail) => {
                    const key = `mail:${mail.mail_id}`;
                    const active = activeKey === key;
                    return (
                      <div
                        key={key}
                        className={cx(styles.row, active && styles.rowActive)}
                        onMouseEnter={() => setActiveKey(key)}
                      >
                        <button
                          type="button"
                          className={styles.rowMain}
                          onClick={() => openMail(mail)}
                        >
                          <ServiceIcon name={mail.from} size="sm" />
                          <span className={styles.rowCopy}>
                            <span className={styles.rowTitle}>
                              {screenSubject(locale, mail.subject) ||
                                t(locale, "mail.noSubject")}
                            </span>
                            <span className={cx(styles.rowSub, styles.mono)}>
                              {mail.from}
                            </span>
                          </span>
                          <span className={styles.rowRightMeta}>
                            {formatRelativeTime(
                              mail.received_at,
                              nowMs,
                              locale,
                              t(locale, "time.justNow"),
                            )}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {/* Bottom Pinned Sliding Filter Bar */}
      <footer className={styles.footer}>
        <div className={styles.filterScroll}>
          <SegmentedControl
            ariaLabel={t(locale, "search.title")}
            variant="pill"
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t(locale, "common.all") },
              { value: "agents", label: t(locale, "search.tab.agents") },
              { value: "addresses", label: t(locale, "search.tab.addresses") },
              { value: "mails", label: t(locale, "search.tab.mails") },
              { value: "actions", label: t(locale, "search.tab.actions") },
            ]}
          />
        </div>
        <span className={styles.kbdHints} aria-hidden="true">
          <span>↑↓</span>
          <span>↵</span>
        </span>
      </footer>
    </ModalShell>
  );
}
