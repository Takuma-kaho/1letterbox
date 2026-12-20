import { hosted } from "../hosted/client";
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
  ChevronRight,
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
import { SegmentedControl } from "../components/SegmentedControl";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { AddButton } from "../components/AddButton";
import { Popup } from "../components/Popup";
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
        tone="success"
        pill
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
  const [adding, setAdding] = useState(false);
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
    setConnections(
      [...list].sort(
        (a, b) =>
          Number(b.status === "waiting_confirm") -
          Number(a.status === "waiting_confirm"),
      ),
    );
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
      if (outcome.result.status === "address_limit") {
        await load();
        setAdding(true);
      } else setAddressError(t(locale, "connections.invalidAddress"));
      return;
    }
    setAdding(false);
    setAddress("");
    setAddressError(null);
    if (data.status === "waiting_confirm") startWaiting(data.connection_id);
    await load();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || full || address.trim() === "") return;
    if (
      connections?.some(
        (c) =>
          c.status !== "disconnected" &&
          c.address.toLowerCase() === address.trim().toLowerCase(),
      )
    ) {
      setAddressError(t(locale, "connections.duplicate"));
      return;
    }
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
    try {
      await navigator.clipboard.writeText(text);
      showToast({ message: t(locale, "common.copied") });
      return true;
    } catch {
      showToast({ message: t(locale, "guide.manual"), tone: "danger" });
      return false;
    }
  }

  function startAdding() {
    setAddress("");
    setAddressError(null);
    setAdding(true);
  }
  return (
    <div className={styles.section}>
      <Popup
        open={adding}
        onClose={() => {
          if (!busy) setAdding(false);
        }}
        title={t(
          locale,
          full ? "connections.limit" : "connections.connectTitle",
        )}
        closeLabel={t(locale, "common.close")}
        size="sm"
        footer={
          <>
            <Button onClick={() => setAdding(false)} disabled={busy}>
              {t(locale, "common.cancel")}
            </Button>
            {full ? (
              <Button
                variant="primary"
                onClick={() => navigate("/settings?tab=plan")}
              >
                {t(locale, "connections.viewPlan")}
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                form="add-gmail"
                disabled={!address.trim()}
                isLoading={busy}
              >
                {t(locale, "connections.connect")}
              </Button>
            )}
          </>
        }
      >
        {full ? (
          <div className={styles.block}>
            <Text variant="body">
              {msg(locale, "E12")} ({used} / {limit})
            </Text>
            <Text variant="secondary" tone="secondary">
              {t(locale, "connections.upgrade")}
              <br />
              US$7 {t(locale, "hostedPlan.perMonth")} · US$70{" "}
              {t(locale, "hostedPlan.perYear")}
            </Text>
          </div>
        ) : (
          <form id="add-gmail" className={styles.block} onSubmit={onSubmit}>
            <Input
              id="personal-address"
              label={t(locale, "connections.addressLabel")}
              type="email"
              value={address}
              placeholder="you@gmail.com"
              disabled={busy}
              onChange={(e) => {
                setAddress(e.target.value);
                setAddressError(null);
              }}
            />
            <Text variant="secondary" tone="secondary">
              {t(locale, "connections.connectHelp")}
            </Text>
            {addressError && <ErrorMessage message={addressError} />}
          </form>
        )}
      </Popup>
      <section className={styles.block}>
        <div className={styles.cardTop}>
          <Text variant="sectionTitle">
            Gmail{" "}
            {connections && (
              <span className={styles.count}>
                {used}
                {limit !== null && " / " + limit}
              </span>
            )}
          </Text>
          {connections && used > 0 && (
            <AddButton
              label={t(locale, "connections.connectTitle")}
              onClick={startAdding}
            />
          )}
        </div>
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
        ) : used === 0 ? (
          <div className={styles.empty}>
            <ServiceIcon brand="gmail" size="lg" />
            <Text variant="body">{t(locale, "connections.empty")}</Text>
            <Text variant="secondary" tone="secondary">
              {t(locale, "connections.connectHelp")}
            </Text>
            <Button variant="primary" onClick={startAdding}>
              {t(locale, "connections.connectTitle")}
            </Button>
          </div>
        ) : (
          connections
            .filter((c) => c.status !== "disconnected")
            .map((c) =>
              c.plan_hold ? (
                <div className={styles.card} key={c.connection_id}>
                  <strong>{c.address}</strong>
                  <PlanHold
                    plan={c.plan_hold}
                    id={c.connection_id}
                    refresh={load}
                  />
                  <Button
                    variant="secondary"
                    className={styles.disconnect ?? ""}
                    size="sm"
                    onClick={() => setDisconnectTarget(c)}
                  >
                    {t(locale, "connections.disconnect")}
                  </Button>
                </div>
              ) : (
                <ConnectionCard
                  key={c.forward_address}
                  showSend={sendResult?.address_id === c.address_id}
                  reload={load}
                  connection={c}
                  locale={locale}
                  now={now}
                  waitingSince={waitingSince[c.connection_id]}
                  justConnected={justConnected.has(c.connection_id)}
                  onCopy={copy}
                  onRegenerate={() => void regenerate(c)}
                  onDisconnect={() => setDisconnectTarget(c)}
                  onConnectSending={() => onStartSending(c.address_id)}
                  onDisconnectSending={() => void disconnectSending(c)}
                />
              ),
            )
        )}
        {hosted() &&
          connections?.some(
            (c) =>
              c.status !== "disconnected" &&
              c.status !== "connected" &&
              c.send_status !== "connected",
          ) && (
            <Text variant="secondary" tone="secondary">
              {t(locale, "connections.countHint")}
            </Text>
          )}
        {used > 0 && (
          <Text variant="secondary" tone="secondary">
            {t(locale, "connections.hint")}
          </Text>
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
            : disconnectTarget.address +
              " — " +
              msg(locale, "C04", {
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
  showSend,
  reload,
  locale,
  now,
  waitingSince,
  justConnected,
  onCopy,
  onRegenerate,
  onDisconnect,

  onConnectSending,
  onDisconnectSending,
}: {
  connection: ScreenMailConnection;
  showSend: boolean;
  reload: () => Promise<void>;
  locale: Locale;
  now: number;
  waitingSince: number | undefined;
  justConnected: boolean;
  onCopy: (text: string) => Promise<boolean>;
  onRegenerate: () => void;
  onDisconnect: () => void;

  onConnectSending: () => void;
  onDisconnectSending: () => void;
}) {
  const [showForward, setShowForward] = useState(false);
  const [tab, setTab] = useState<"receive" | "send">(
    showSend ? "send" : "receive",
  );
  const [step, setStep] = useState(0);
  const [checking, setChecking] = useState(false);
  const g = (key: string) => t(locale, "guide." + key);
  const proof = c.confirm_link ?? c.confirm_code;
  useEffect(() => {
    if (proof) setStep(2);
  }, [proof]);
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
          <div className={styles.identity}>
            <strong>{c.address}</strong>
            <span>
              {c.agent_names?.length
                ? t(locale, "connections.inUse", {
                    agents: c.agent_names.join(", "),
                  })
                : t(locale, "connections.unassigned")}
            </span>
          </div>
        </div>
        <Button
          variant="secondary"
          className={styles.disconnect ?? ""}
          size="sm"
          onClick={onDisconnect}
        >
          {t(locale, "connections.disconnect")}
        </Button>
      </div>
      <div className={styles.cardTop}>
        <SegmentedControl
          variant="rect"
          ariaLabel={c.address}
          value={tab}
          onChange={setTab}
          options={[
            { value: "receive", label: t(locale, "connections.receiving") },
            {
              value: "send",
              label: "Gmail " + t(locale, "connections.sending"),
            },
          ]}
        />
        {tab === "receive" ? (
          statusTag(locale, c)
        ) : (
          <StatusTag
            pill
            tone={
              c.send_status === "connected"
                ? "success"
                : c.send_status === "expired"
                  ? "warning"
                  : "neutral"
            }
            icon={
              c.send_status === "connected" ? (
                <CheckCircle2 size={12} />
              ) : (
                <Link2Off size={12} />
              )
            }
            label={codeLabel(locale, "send_status", c.send_status)}
          />
        )}
      </div>
      {tab === "send" ? (
        <div className={styles.block}>
          <Text variant="secondary">{g("sendHelp")}</Text>
          {c.send_account && c.send_account !== c.address && (
            <strong>{c.send_account}</strong>
          )}
          {c.send_status !== "expired" && (
            <div>
              <Button
                size="sm"
                variant={
                  c.send_status === "not_connected" ? "primary" : "secondary"
                }
                onClick={
                  c.send_status === "not_connected"
                    ? onConnectSending
                    : onDisconnectSending
                }
              >
                {t(
                  locale,
                  c.send_status === "not_connected"
                    ? "connections.connectSending"
                    : "connections.disconnectSending",
                )}
              </Button>
            </div>
          )}
        </div>
      ) : c.status === "connected" ? (
        <div className={styles.cardTop}>
          <Text variant="secondary">
            {t(locale, "connections.lastReceived")} ·{" "}
            {c.last_received_at ? formatDateTime(c.last_received_at) : "—"}
          </Text>
          <button
            type="button"
            className={styles.link}
            onClick={() => setShowForward(true)}
          >
            {t(locale, "connections.forward")} <ChevronRight size={13} />
          </button>
        </div>
      ) : null}
      <Popup
        open={showForward}
        onClose={() => setShowForward(false)}
        title={t(locale, "connections.forward")}
        closeLabel={t(locale, "common.close")}
        size="sm"
      >
        <div className={styles.block}>
          <strong>{c.address}</strong>
          <Text variant="secondary">
            {t(locale, "connections.lastReceived")} ·{" "}
            {c.last_received_at === null
              ? t(locale, "common.none")
              : formatDateTime(c.last_received_at)}
          </Text>
          <div className={styles.copyRow}>
            <code className={styles.value}>{c.forward_address}</code>
            <Button size="sm" onClick={() => void onCopy(c.forward_address)}>
              {t(locale, "common.copy")}
            </Button>
          </div>
          <Button
            size="sm"
            onClick={() => {
              setShowForward(false);
              onRegenerate();
            }}
          >
            {t(locale, "connections.regenerate")}
          </Button>
        </div>
      </Popup>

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

      {tab === "receive" && c.status === "waiting_confirm" && (
        <>
          <div className={styles.rail}>
            {[
              t(locale, "common.copy"),
              t(locale, "connections.forward"),
              g("approve"),
              g("confirm"),
            ].map((label, i) => (
              <button
                key={label}
                type="button"
                aria-current={i === step ? "step" : undefined}
                onClick={() => setStep(i)}
              >
                <span>{i + 1}</span>
                {label}
              </button>
            ))}
          </div>
          <section className={styles.steps}>
            <strong>
              {[g("copyTitle"), g("addTitle"), g("approve"), g("enable")][step]}
            </strong>
            {step === 0 && (
              <>
                <Text variant="secondary">
                  {msg(locale, "I10", { mail_service: service })}
                </Text>
                <div className={styles.copyRow}>
                  <code className={styles.value}>{c.forward_address}</code>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Copy size={14} />}
                    onClick={() =>
                      void onCopy(c.forward_address).then((ok) => {
                        if (ok) setStep(1);
                      })
                    }
                  >
                    {g("copyNext")}
                  </Button>
                </div>
              </>
            )}
            {step === 1 && (
              <>
                <Text variant="secondary">{g("addHelp")}</Text>
                <code className={styles.value}>{c.forward_address}</code>
              </>
            )}
            {step === 2 && (
              <>
                {" "}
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
                        onClick={() => {
                          openConfirmLink(c.confirm_link ?? "");
                          setStep(3);
                        }}
                      >
                        {msg(
                          locale,
                          "I15",
                          { mail_service: service },
                          "action",
                        )}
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
                        onClick={() =>
                          void onCopy(c.confirm_code ?? "").then((ok) => {
                            if (ok) setStep(3);
                          })
                        }
                      >
                        {t(locale, "common.copy")}
                      </Button>
                    </div>
                  </>
                )}
              </>
            )}
            {step === 3 && (
              <>
                <Text variant="secondary">{g("gmailHelp")}</Text>
                <Text variant="secondary">
                  {t(locale, "connections.waitingForward")}
                </Text>
              </>
            )}
            {(step === 1 || step === 3) && (
              <div className={styles.cardTop}>
                <a
                  className={styles.link}
                  href="https://mail.google.com/mail/#settings/fwdandpop"
                  target="_blank"
                  rel="noreferrer"
                >
                  {g("openGmail")} <ExternalLink size={13} />
                </a>
                {step === 1 ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setStep(2)}
                  >
                    {g("added")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    isLoading={checking}
                    onClick={() => {
                      setChecking(true);
                      void reload().finally(() => setChecking(false));
                    }}
                  >
                    {g("confirm")}
                  </Button>
                )}
              </div>
            )}
            {timedOut && step !== 2 && (
              <ErrorMessage
                message={msg(locale, "E03", { mail_service: service })}
              />
            )}
            <div className={styles.cardTop}>
              {step === 0 && (
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => setShowForward(true)}
                >
                  {t(locale, "connections.regenerate")}{" "}
                  <ChevronRight size={13} />
                </button>
              )}
              {step > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setStep(step - 1)}
                >
                  {t(locale, "common.prev")}
                </Button>
              )}
              <a
                className={styles.link}
                href="https://support.google.com/mail/answer/10957"
                target="_blank"
                rel="noreferrer"
              >
                {g("gmail")} <ExternalLink size={13} />
              </a>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
