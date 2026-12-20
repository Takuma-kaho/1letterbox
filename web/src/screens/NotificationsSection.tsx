// S08 Notifications, the "Notifications" section of Settings: where notices
// go. This browser, Discord, or Telegram can be added, tried, and removed.
// Secrets (the push subscription, the webhook URL, the bot token) are sent
// once and never shown again.
// See docs/04_design/02_internal/04_screen_detail.md「3-10. S08 通知の設定（S07 設定の「通知」タブ）」 and
// docs/04_design/01_external/01_screen_layout.md「S07 設定（S06 メール連携・S08 通知・S09 履歴を統合）」
import { Bell, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MAX_NOTIFICATION_TARGETS } from "../../../src/shared/config";
import {
  SCREEN_API,
  type ScreenInput,
  type ScreenNotificationTarget,
} from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { Popup } from "../components/Popup";
import { ServiceIcon } from "../components/ServiceIcon";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import { deviceLabel } from "../lib/device";
import { codeLabel, msg, t } from "../lib/i18n";
import {
  subscribeThisBrowser,
  type BrowserSubscribeOutcome,
} from "../lib/push";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./NotificationsSection.module.css";

type AddInput = ScreenInput<"add_notification_target">;
type FormKind = "discord" | "telegram";

export function NotificationsSection({
  onSubscribe = subscribeThisBrowser,
  userAgent = navigator.userAgent,
}: {
  onSubscribe?: (publicKey: string) => Promise<BrowserSubscribeOutcome>;
  userAgent?: string;
} = {}) {
  const {
    locale,
    api,
    showToast,
    noticeHidden,
    setNoticeHidden,
    refreshSummary,
  } = useApp();
  const [targets, setTargets] = useState<ScreenNotificationTarget[] | null>(
    null,
  );
  const [webPushKey, setWebPushKey] = useState<string | null>(null);
  /** A Discord or Telegram target waiting for the removal confirm (C14). */
  const [removing, setRemoving] = useState<ScreenNotificationTarget | null>(
    null,
  );
  const [loadError, setLoadError] = useState(false);
  const [browserNote, setBrowserNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<FormKind | null>(null);

  const load = useCallback(async () => {
    const outcome = await api.call("list_notification_targets", {});
    if (outcome.kind !== "result" || outcome.result.data === undefined) {
      setLoadError(true);
      return;
    }
    setLoadError(false);
    setTargets(outcome.result.data.targets);
    setWebPushKey(outcome.result.data.web_push_key);
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Add a target. Null when it was added, else the text to show. */
  async function add(input: AddInput): Promise<string | null> {
    const outcome = await api.call("add_notification_target", input);
    if (outcome.kind !== "result") return msg(locale, "E02");
    const { status, message_params: params } = outcome.result;
    if (status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await Promise.all([load(), refreshSummary()]);
      return null;
    }
    if (status === "not_available") return t(locale, "notifications.noKey");
    if (status === "invalid_input" && params?.field === "target_count")
      return t(locale, "notifications.tooMany", {
        max: MAX_NOTIFICATION_TARGETS,
      });
    if (status === "invalid_input") return t(locale, "notifications.invalid");
    return msg(locale, "E02");
  }

  async function addBrowser() {
    if (webPushKey === null) return;
    setBusy(true);
    setBrowserNote(null);
    const subscribed = await onSubscribe(webPushKey);
    if (subscribed.kind !== "subscribed") {
      setBusy(false);
      setBrowserNote(
        t(
          locale,
          subscribed.kind === "needs_home_screen"
            ? "notifications.homeScreen"
            : subscribed.kind === "unsupported"
              ? "notifications.unsupported"
              : subscribed.kind === "denied"
                ? "notifications.denied"
                : "notifications.browserFailed",
        ),
      );
      return;
    }
    const error = await add({
      kind: "web_push",
      label: deviceLabel(userAgent).slice(0, 60),
      subscription: subscribed.subscription,
    });
    setBusy(false);
    setBrowserNote(error);
  }

  async function test(target: ScreenNotificationTarget) {
    const outcome = await api.call("test_notification", {
      target_id: target.target_id,
    });
    const testOk = outcome.kind === "result" && outcome.result.status === "ok";
    showToast({
      message:
        outcome.kind !== "result"
          ? msg(locale, "E02")
          : testOk
            ? t(locale, "notifications.testSent")
            : t(locale, "notifications.testFailed"),
      tone: testOk ? "success" : "danger",
    });
  }

  async function remove(target: ScreenNotificationTarget) {
    const outcome = await api.call("remove_notification_target", {
      target_id: target.target_id,
    });
    if (outcome.kind === "result" && outcome.result.status === "ok") {
      showToast({ message: msg(locale, outcome.result.message_id) });
      await Promise.all([load(), refreshSummary()]);
    } else {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
    }
  }

  const full = (targets?.length ?? 0) >= MAX_NOTIFICATION_TARGETS;

  return (
    <div className={styles.section}>
      {targets !== null && targets.length === 0 && (
        <WarningBanner message={msg(locale, "W01")} />
      )}

      <section className={styles.block}>
        <Text variant="sectionTitle">
          {t(locale, "notifications.listTitle")}
        </Text>
        {targets === null ? (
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
        ) : targets.length === 0 ? (
          <EmptyState title={t(locale, "notifications.empty")} />
        ) : (
          <ul className={styles.list}>
            {targets.map((target) => (
              <li key={target.target_id} className={styles.row}>
                <div className={styles.rowIdentity}>
                  <ServiceIcon
                    brand={target.kind === "web_push" ? "browser" : target.kind}
                    size="md"
                  />
                  <div className={styles.rowText}>
                    <Text variant="body">{target.label}</Text>
                    <Text variant="secondary" tone="muted">
                      {codeLabel(
                        locale,
                        "notification_target_kind",
                        target.kind,
                      )}
                      {" · "}
                      {formatDateTime(target.created_at)}
                    </Text>
                  </div>
                </div>
                <div className={styles.actions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Send size={14} strokeWidth={1.75} />}
                    onClick={() => void test(target)}
                  >
                    {t(locale, "notifications.test")}
                  </Button>
                  <Button
                    variant="danger-ghost"
                    size="sm"
                    icon={<Trash2 size={14} strokeWidth={1.75} />}
                    onClick={() =>
                      // Discord and Telegram need their secret again to come
                      // back, so they are confirmed. A browser comes back
                      // with one press on that browser.
                      target.kind === "web_push"
                        ? void remove(target)
                        : setRemoving(target)
                    }
                  >
                    {t(locale, "notifications.remove")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {targets !== null && (
        <section className={styles.block}>
          <Text variant="sectionTitle">
            {t(locale, "notifications.addTitle")}
          </Text>
          {full ? (
            <Text variant="secondary" tone="secondary">
              {t(locale, "notifications.tooMany", {
                max: MAX_NOTIFICATION_TARGETS,
              })}
            </Text>
          ) : (
            <>
              {webPushKey === null && (
                <Text variant="secondary" tone="secondary">
                  {t(locale, "notifications.noKey")}
                </Text>
              )}
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  icon={<Bell size={14} strokeWidth={1.75} />}
                  disabled={webPushKey === null}
                  isLoading={busy}
                  onClick={() => void addBrowser()}
                >
                  {t(locale, "notifications.addBrowser")}
                </Button>
                <Button
                  variant="secondary"
                  icon={<ServiceIcon brand="discord" bare size="sm" />}
                  onClick={() => setForm("discord")}
                >
                  {t(locale, "notifications.addDiscord")}
                </Button>
                <Button
                  variant="secondary"
                  icon={<ServiceIcon brand="telegram" bare size="sm" />}
                  onClick={() => setForm("telegram")}
                >
                  {t(locale, "notifications.addTelegram")}
                </Button>
              </div>
              {browserNote !== null && <ErrorMessage message={browserNote} />}
            </>
          )}
        </section>
      )}

      {noticeHidden && targets?.length === 0 && (
        <button
          type="button"
          className={styles.restore}
          onClick={() => setNoticeHidden(false)}
        >
          {t(locale, "notifications.restore")}
        </button>
      )}
      <AddTargetPopup
        kind={form}
        onClose={() => setForm(null)}
        onAdd={async (input) => {
          const error = await add(input);
          if (error === null) setForm(null);
          return error;
        }}
      />
      <ConfirmPopup
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target !== null) void remove(target);
        }}
        title={t(locale, "notifications.removeTitle", {
          label: removing?.label ?? "",
        })}
        message={msg(locale, "C14")}
        confirmLabel={msg(locale, "C14", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
      />
    </div>
  );
}

/** The form for Discord or Telegram. */
function AddTargetPopup({
  kind,
  onClose,
  onAdd,
}: {
  kind: FormKind | null;
  onClose: () => void;
  onAdd: (input: AddInput) => Promise<string | null>;
}) {
  const { locale } = useApp();
  const [label, setLabel] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [botToken, setBotToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function close() {
    setLabel("");
    setWebhookUrl("");
    setBotToken("");
    setChatId("");
    setError(null);
    onClose();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (kind === null) return;
    const name =
      label.trim() === ""
        ? codeLabel(locale, "notification_target_kind", kind)
        : label.trim().slice(0, 60);
    const input =
      kind === "discord"
        ? { kind, label: name, webhook_url: webhookUrl.trim() }
        : {
            kind,
            label: name,
            bot_token: botToken.trim(),
            chat_id: chatId.trim(),
          };
    // Checked here first, so a wrong value is said plainly.
    const parsed = SCREEN_API.add_notification_target.input.safeParse(input);
    if (!parsed.success) {
      setError(
        t(
          locale,
          kind === "discord"
            ? "notifications.invalidWebhook"
            : "notifications.invalidTelegram",
        ),
      );
      return;
    }
    setBusy(true);
    const failed = await onAdd(parsed.data);
    setBusy(false);
    if (failed === null) close();
    else setError(failed);
  }

  const formId = "add-notification-target";
  return (
    <Popup
      open={kind !== null}
      onClose={close}
      title={t(
        locale,
        kind === "telegram"
          ? "notifications.addTelegram"
          : "notifications.addDiscord",
      )}
      closeLabel={t(locale, "common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {t(locale, "common.cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            isLoading={busy}
          >
            {t(locale, "notifications.add")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.form}
        onSubmit={(event) => void onSubmit(event)}
      >
        <Text
          variant="secondary"
          tone="secondary"
          className={styles.help ?? ""}
        >
          {t(
            locale,
            kind === "telegram"
              ? "notifications.telegramHelp"
              : "notifications.discordHelp",
          )}
        </Text>
        <Input
          id="target-label"
          label={t(locale, "notifications.label")}
          value={label}
          placeholder={
            kind === null
              ? ""
              : codeLabel(locale, "notification_target_kind", kind)
          }
          onChange={(e) => setLabel(e.target.value)}
        />
        {kind === "discord" ? (
          <Input
            id="target-webhook"
            label={t(locale, "notifications.webhookUrl")}
            value={webhookUrl}
            placeholder="https://discord.com/api/webhooks/…"
            mono
            onChange={(e) => {
              setWebhookUrl(e.target.value);
              setError(null);
            }}
          />
        ) : (
          <>
            <Input
              id="target-token"
              label={t(locale, "notifications.botToken")}
              type="password"
              value={botToken}
              mono
              onChange={(e) => {
                setBotToken(e.target.value);
                setError(null);
              }}
            />
            <Input
              id="target-chat"
              label={t(locale, "notifications.chatId")}
              value={chatId}
              mono
              onChange={(e) => {
                setChatId(e.target.value);
                setError(null);
              }}
            />
          </>
        )}
        {error !== null && <ErrorMessage message={error} />}
      </form>
    </Popup>
  );
}
