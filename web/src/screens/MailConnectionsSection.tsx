import { PlanHold } from "../hosted/PlanHold";
// S06 Mail connections, the "Mail connections" section of Settings: connect a
// personal mailbox by forwarding in four steps, and see, re-issue, or
// disconnect each connection. While a connection waits for the mail service's
// confirmation, the list is fetched again every 10 seconds to show the code.
// Sending is connected by signing in with Google (`/auth/google/start`), which
// comes back here with `?send=ok` or `?send={message ID}`.
// See docs/04_design/02_internal/04_screen_detail.md「3-8. S06 メールの接続（S07 設定の「メール連携」タブ）」 and
// docs/04_design/01_external/01_screen_layout.md「S07 設定（S06 メール連携・S08 通知・S09 履歴を統合）」
import {
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Link2Off,
  RefreshCw,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { systemClock } from "../../../src/shared/clock";
import { FORWARD_SILENT_MS } from "../../../src/shared/config";
import type { ScreenMailConnection } from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { ServiceIcon } from "../components/ServiceIcon";
import { StatusTag } from "../components/StatusTag";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import { makeRequestKey } from "../lib/api";
import { codeLabel, msg, t, type Locale } from "../lib/i18n";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./MailConnectionsSection.module.css";

/** How often the list is fetched again while a code is awaited (internal design 9). */
export const CONFIRM_POLL_MS = 10_000;
/** How long to wait for the confirmation mail before E03 (screen detail 3-8). */
export const CONFIRM_TIMEOUT_MS = 15 * 60_000;

function serviceName(locale: Locale, c: ScreenMailConnection): string {
  return codeLabel(locale, "mail_service", c.mail_service);
}

function statusTag(locale: Locale, c: ScreenMailConnection) {
  const label = codeLabel(locale, "mail_connection_status", c.status);
  if (c.status === "connected")
    return (
      <StatusTag
        tone="accent"
        icon={<CheckCircle2 size={12} strokeWidth={1.75} />}
        label={label}
      />
    );
  if (c.status === "waiting_confirm")
    return (
      <StatusTag
        tone="warning"
        icon={<Clock size={12} strokeWidth={1.75} />}
        label={label}
      />
    );
  return (
    <StatusTag icon={<Link2Off size={12} strokeWidth={1.75} />} label={label} />
  );
}

/** What the Google sign-in came back with, read once from the address bar. */
type SendResult = { id: string; address_id: string | null } | null;

function readSendResult(): SendResult {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("send");
  if (id === null) return null;
  const addressId = params.get("address_id");
  // Drop it from the address bar, so a reload does not show it again.
  params.delete("send");
  params.delete("address_id");
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}?${params.toString()}`,
  );
  return { id, address_id: addressId };
}

/**
 * Open Gmail's confirm link in a new tab. The server shows only Gmail's own
 * "vf-" link here; the new tab gets no handle back to this page.
 */
function openConfirmLink(link: string): void {
  window.open(link, "_blank", "noopener,noreferrer");
}

/** Go to Google's sign-in to connect sending. A full page load, not the app router. */
function startSending(addressId: string): void {
  window.location.assign(
    `/auth/google/start?address_id=${encodeURIComponent(addressId)}`,
  );
}

export function MailConnectionsSection({
  onStartSending = startSending,
}: {
  onStartSending?: (addressId: string) => void;
} = {}) {
  const { locale, api, showToast, navigate } = useApp();
  const [sendResult] = useState<SendResult>(readSendResult);
  const [connections, setConnections] = useState<ScreenMailConnection[] | null>(
    null,
  );
  const [limit, setLimit] = useState<number | null>(null);
  const used =
    connections?.filter((c) => c.status !== "disconnected").length ?? 0;
  const full = limit !== null && used >= limit;
  const [loadError, setLoadError] = useState(false);
  const [address, setAddress] = useState("");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [disconnectTarget, setDisconnectTarget] =
    useState<ScreenMailConnection | null>(null);
  // When this screen started waiting for each connection's confirmation.
  const [waitingSince, setWaitingSince] = useState<Record<string, number>>({});
  const [justConnected, setJustConnected] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => systemClock.now());
  const previous = useRef<ScreenMailConnection[] | null>(null);

  const load = useCallback(async () => {
    const outcome = await api.call("list_mail_connections", {});
    if (outcome.kind !== "result" || outcome.result.data === undefined) {
      setLoadError(true);
      return;
    }
    setLimit(outcome.result.data.limit ?? null);
    const list = outcome.result.data.connections;
    const before = previous.current;
    if (before !== null) {
      const connectedNow = list
        .filter(
          (c) =>
            c.status === "connected" &&
            before.some(
              (b) =>
                b.connection_id === c.connection_id &&
                b.status === "waiting_confirm",
            ),
        )
        .map((c) => c.connection_id);
      if (connectedNow.length > 0)
        setJustConnected((s) => new Set([...s, ...connectedNow]));
    }
    previous.current = list;
    setLoadError(false);
    setConnections(list);
    setNow(systemClock.now());
    setWaitingSince((since) => {
      const next = { ...since };
      for (const c of list)
        if (
          c.status === "waiting_confirm" &&
          next[c.connection_id] === undefined
        )
          next[c.connection_id] = systemClock.now();
      return next;
    });
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const waiting = connections?.some((c) => c.status === "waiting_confirm");
  useEffect(() => {
    if (waiting !== true) return;
    const timer = setInterval(() => void load(), CONFIRM_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  function startWaiting(connectionId: string) {
    setWaitingSince((since) => ({
      ...since,
      [connectionId]: systemClock.now(),
    }));
  }

  async function connect(target: string) {
    setBusy(true);
    const outcome = await api.call("connect_mail", { address: target });
    setBusy(false);
    if (outcome.kind !== "result") {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
      return;
    }
    const data = outcome.result.data;
    if (outcome.result.status !== "ok" || data === undefined) {
      setAddressError(t(locale, "connections.invalidAddress"));
      return;
    }
    setAddress("");
    setAddressError(null);
    if (data.status === "waiting_confirm") startWaiting(data.connection_id);
    await load();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (address.trim() === "") return;
    void connect(address.trim());
  }

  async function regenerate(c: ScreenMailConnection) {
    const outcome = await api.call("regenerate_forward_address", {
      address_id: c.address_id,
    });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
      return;
    }
    startWaiting(c.connection_id);
    showToast({
      message: msg(locale, "I10", { mail_service: serviceName(locale, c) }),
    });
    await load();
  }

  async function confirmDisconnect() {
    if (disconnectTarget === null) return;
    setBusy(true);
    const outcome = await api.call("disconnect_mail", {
      address_id: disconnectTarget.address_id,
      request_key: makeRequestKey(),
    });
    setBusy(false);
    setDisconnectTarget(null);
    if (outcome.kind === "result" && outcome.result.status === "ok") {
      showToast({ message: msg(locale, outcome.result.message_id) });
      await load();
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  useEffect(() => {
    if (sendResult?.id === "ok") showToast({ message: msg(locale, "I05") });
  }, [sendResult, locale, showToast]);

  async function disconnectSending(c: ScreenMailConnection) {
    const outcome = await api.call("disconnect_sending", {
      address_id: c.address_id,
    });
    if (outcome.kind === "result" && outcome.result.status === "ok") {
      showToast({ message: msg(locale, outcome.result.message_id) });
      await load();
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  const sendError =
    sendResult === null || sendResult.id === "ok"
      ? null
      : sendResult.id === "E04"
        ? msg(locale, "E04", {
            address:
              connections?.find((c) => c.address_id === sendResult.address_id)
                ?.address ?? "",
          })
        : sendResult.id === "E05"
          ? msg(locale, "E05")
          : msg(locale, "E02");

  async function copy(text: string) {
    await navigator.clipboard?.writeText(text);
    showToast({ message: t(locale, "common.copied") });
  }

  return (
    <div className={styles.section}>
      <section className={styles.block}>
        <Text variant="sectionTitle">
          {t(locale, "connections.connectTitle")}
          {limit !== null && ` (${used} / ${limit})`}
        </Text>
        <Text variant="secondary" tone="secondary">
          {t(locale, "connections.connectHelp")}
        </Text>
        {full && (
          <>
            <Text variant="secondary">{msg(locale, "E12")}</Text>
            <button onClick={() => navigate("/settings?tab=plan")}>
              {locale === "ja" ? "プランを確認" : "View plan"}
            </button>
          </>
        )}
        <form className={styles.connectForm} onSubmit={onSubmit}>
          <Input
            id="personal-address"
            label={t(locale, "connections.addressLabel")}
            type="email"
            value={address}
            placeholder="you@gmail.com"
            onChange={(e) => {
              setAddress(e.target.value);
              setAddressError(null);
            }}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={full}
            isLoading={busy}
          >
            {t(locale, "connections.connect")}
          </Button>
        </form>
        {addressError !== null && <ErrorMessage message={addressError} />}
      </section>

      <section className={styles.block}>
        <Text variant="sectionTitle">{t(locale, "connections.listTitle")}</Text>
        {sendError !== null && <ErrorMessage message={sendError} />}
        {connections === null ? (
          loadError ? (
            <ErrorMessage
              message={msg(locale, "E02")}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void load()}
                >
                  {t(locale, "common.retry")}
                </Button>
              }
            />
          ) : (
            <Text variant="secondary" tone="muted">
              {t(locale, "common.loading")}
            </Text>
          )
        ) : connections.length === 0 ? (
          <EmptyState title={t(locale, "connections.empty")} />
        ) : (
          connections.map((c) =>
            c.plan_hold && c.status !== "disconnected" ? (
              <div className={styles.card} key={c.connection_id}>
                <strong>{c.address}</strong>
                <PlanHold
                  plan={c.plan_hold}
                  id={c.connection_id}
                  refresh={load}
                />
                <Button
                  variant="danger-ghost"
                  size="sm"
                  onClick={() => setDisconnectTarget(c)}
                >
                  {t(locale, "connections.disconnect")}
                </Button>
              </div>
            ) : (
              <ConnectionCard
                key={c.connection_id}
                connection={c}
                locale={locale}
                now={now}
                waitingSince={waitingSince[c.connection_id]}
                justConnected={justConnected.has(c.connection_id)}
                onCopy={(text) => void copy(text)}
                onRegenerate={() => void regenerate(c)}
                onDisconnect={() => setDisconnectTarget(c)}
                onReconnect={() => void connect(c.address)}
                onConnectSending={() => onStartSending(c.address_id)}
                onDisconnectSending={() => void disconnectSending(c)}
              />
            ),
          )
        )}
      </section>

      <ConfirmPopup
        open={disconnectTarget !== null}
        onClose={() => setDisconnectTarget(null)}
        onConfirm={() => void confirmDisconnect()}
        title={t(locale, "connections.disconnect")}
        message={
          disconnectTarget === null
            ? ""
            : msg(locale, "C04", {
                mail_service: serviceName(locale, disconnectTarget),
              })
        }
        confirmLabel={msg(locale, "C04", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
        tone="danger"
        isLoading={busy}
      />
    </div>
  );
}

function ConnectionCard({
  connection: c,
  locale,
  now,
  waitingSince,
  justConnected,
  onCopy,
  onRegenerate,
  onDisconnect,
  onReconnect,
  onConnectSending,
  onDisconnectSending,
}: {
  connection: ScreenMailConnection;
  locale: Locale;
  now: number;
  waitingSince: number | undefined;
  justConnected: boolean;
  onCopy: (text: string) => void;
  onRegenerate: () => void;
  onDisconnect: () => void;
  onReconnect: () => void;
  onConnectSending: () => void;
  onDisconnectSending: () => void;
}) {
  const service = serviceName(locale, c);
  const silent =
    c.status === "connected" &&
    c.last_received_at !== null &&
    now - Date.parse(c.last_received_at) > FORWARD_SILENT_MS;
  const timedOut =
    c.status === "waiting_confirm" &&
    c.confirm_code === null &&
    c.confirm_link === null &&
    waitingSince !== undefined &&
    now - waitingSince > CONFIRM_TIMEOUT_MS;

  return (
    <div className={styles.card}>
      <div className={styles.cardTop}>
        <div className={styles.cardIdentity}>
          <ServiceIcon
            {...(c.mail_service === "gmail" ? { brand: "gmail" } : {})}
            name={service}
            size="lg"
          />
          <Text variant="body" mono>
            {c.address}
          </Text>
        </div>
        {statusTag(locale, c)}
      </div>
      <dl className={styles.facts}>
        <dt>{t(locale, "connections.service")}</dt>
        <dd>{service}</dd>
        <dt>{t(locale, "connections.lastReceived")}</dt>
        <dd>
          {c.last_received_at === null
            ? t(locale, "common.none")
            : formatDateTime(c.last_received_at)}
        </dd>
        <dt>{t(locale, "connections.sending")}</dt>
        <dd>
          {codeLabel(locale, "send_status", c.send_status)}
          {c.send_account !== null ? ` · ${c.send_account}` : ""}
        </dd>
      </dl>

      {c.send_status === "expired" && (
        <WarningBanner
          message={msg(locale, "W08", { address: c.address })}
          action={
            <Button
              variant="secondary"
              size="sm"
              icon={
                <ServiceIcon
                  {...(c.mail_service === "gmail" ? { brand: "gmail" } : {})}
                  name={service}
                  bare
                  size="sm"
                />
              }
              onClick={onConnectSending}
            >
              {msg(locale, "W08", {}, "action")}
            </Button>
          }
        />
      )}

      {silent && (
        <WarningBanner
          message={msg(locale, "W02", {
            address: c.address,
            mail_service: service,
          })}
        />
      )}
      {justConnected && (
        <WarningBanner
          message={msg(locale, "W07", { mail_service: service })}
        />
      )}

      {c.status === "waiting_confirm" && (
        <ol className={styles.steps}>
          <li>
            <Text variant="secondary">
              {msg(locale, "I10", { mail_service: service })}
            </Text>
            <div className={styles.copyRow}>
              <code className={styles.value}>{c.forward_address}</code>
              <Button
                variant="secondary"
                size="sm"
                icon={<Copy size={14} strokeWidth={1.75} />}
                onClick={() => onCopy(c.forward_address)}
              >
                {t(locale, "common.copy")}
              </Button>
            </div>
          </li>
          <li>
            {c.confirm_link !== null ? (
              <>
                <Text variant="secondary">
                  {msg(locale, "I15", { mail_service: service })}
                </Text>
                <div className={styles.copyRow}>
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<ExternalLink size={14} strokeWidth={1.75} />}
                    onClick={() => openConfirmLink(c.confirm_link ?? "")}
                  >
                    {msg(locale, "I15", { mail_service: service }, "action")}
                  </Button>
                </div>
              </>
            ) : c.confirm_code === null ? (
              timedOut ? (
                <ErrorMessage
                  message={msg(locale, "E03", { mail_service: service })}
                />
              ) : (
                <Text variant="secondary" tone="muted">
                  {t(locale, "connections.waitingCode", {
                    mail_service: service,
                  })}
                </Text>
              )
            ) : (
              <>
                <Text variant="secondary">
                  {msg(locale, "I11", {
                    mail_service: service,
                    code: c.confirm_code,
                  })}
                </Text>
                <div className={styles.copyRow}>
                  <code className={styles.value}>{c.confirm_code}</code>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Copy size={14} strokeWidth={1.75} />}
                    onClick={() => onCopy(c.confirm_code ?? "")}
                  >
                    {t(locale, "common.copy")}
                  </Button>
                </div>
              </>
            )}
          </li>
          <li>
            <Text variant="secondary" tone="muted">
              {t(locale, "connections.waitingForward")}
            </Text>
          </li>
        </ol>
      )}

      <div className={styles.actions}>
        {c.status === "disconnected" ? (
          <Button variant="secondary" size="sm" onClick={onReconnect}>
            {t(locale, "connections.reconnect")}
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} strokeWidth={1.75} />}
              onClick={onRegenerate}
            >
              {t(locale, "connections.regenerate")}
            </Button>
            {c.send_status === "not_connected" ? (
              <Button
                variant="secondary"
                size="sm"
                icon={
                  <ServiceIcon
                    {...(c.mail_service === "gmail" ? { brand: "gmail" } : {})}
                    name={service}
                    bare
                    size="sm"
                  />
                }
                onClick={onConnectSending}
              >
                {t(locale, "connections.connectSending")}
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={onDisconnectSending}>
                {t(locale, "connections.disconnectSending")}
              </Button>
            )}
            <Button variant="danger-ghost" size="sm" onClick={onDisconnect}>
              {t(locale, "connections.disconnect")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
