// The account section of Settings: the user's own name and icon, the GitHub
// login they sign in with, and the logins in use. The name and icon use the
// same header form as the agent detail, so changing them looks the same.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（固定高さ2ペインポップアップ：アカウント・一般・データ管理＋S06・S08・S09を統合）」
import { hosted } from "../hosted/client";
import { Subscription } from "../hosted/Subscription";
import { Camera, CheckCircle2, LogOut, Pencil } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type {
  AgentAvatarInput,
  ScreenOutput,
} from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import { Button } from "../components/Button";
import { ErrorMessage } from "../components/ErrorMessage";
import { StatusTag } from "../components/StatusTag";
import { cx } from "../components/cx";
import { deviceLabel } from "../lib/device";
import { msg, t } from "../lib/i18n";
import { formatDateTime } from "../lib/time";
import { AgentAvatarPicker } from "../popups/AgentAvatarPicker";
import { useApp } from "../shell/AppContext";
import general from "./GeneralSection.module.css";
import styles from "./AccountSection.module.css";

type Session = ScreenOutput<"list_sessions">["sessions"][number];

/** Where a signed-out screen goes. A full page load: it is served by the Worker. */
export function goToSignedOut(): void {
  window.location.assign("/logged-out");
}

export function AccountSection({
  onSignedOut = goToSignedOut,
}: {
  onSignedOut?: () => void;
} = {}) {
  const { navigate, locale, api, summary, refreshSummary, showToast } =
    useApp();
  const profile = summary?.profile ?? null;
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  const loadSessions = useCallback(async () => {
    const outcome = await api.call("list_sessions", {});
    if (outcome.kind !== "result" || outcome.result.data === undefined) {
      setError(true);
      return;
    }
    setSessions(outcome.result.data.sessions);
  }, [api]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  function startEditing() {
    setNameInput(profile?.name ?? "");
    setEditingName(true);
  }

  async function saveName() {
    if (profile === null) return;
    const trimmed = nameInput.trim();
    if (trimmed === profile.name) {
      setEditingName(false);
      return;
    }
    // An empty name goes back to the GitHub login.
    const outcome = await api.call("rename_profile", { name: trimmed });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    setEditingName(false);
    showToast({ message: msg(locale, outcome.result.message_id) });
    await refreshSummary();
  }

  async function saveAvatar(next: AgentAvatarInput) {
    // A person has no brand icon; the picker does not offer one.
    if (next !== null && next.kind === "provider") return;
    setSavingAvatar(true);
    const outcome = await api.call("set_profile_avatar", { avatar: next });
    setSavingAvatar(false);
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    showToast({ message: msg(locale, outcome.result.message_id) });
    await refreshSummary();
  }

  async function revoke(session: Session) {
    if (hosted() && !window.confirm(t(locale, "hostedAccount.forgetDevice")))
      return;
    const outcome = await api.call("revoke_session", {
      session_id: session.session_id,
    });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      setError(true);
      return;
    }
    if (session.current) {
      onSignedOut();
      return;
    }
    await loadSessions();
  }

  return (
    <div className={general.section}>
      {error && <ErrorMessage message={msg(locale, "E02")} />}

      <section className={general.group}>
        <div className={general.groupLabel}>
          {t(locale, "settings.section.account")}
        </div>
        <div className={cx(general.card, styles.profileCard)}>
          {profile !== null && (
            <div className={styles.identity}>
              <button
                type="button"
                aria-label={t(locale, "agent.avatar.title")}
                title={t(locale, "agent.avatar.title")}
                className={styles.avatarBtn}
                onClick={() => setPickerOpen(true)}
              >
                <AgentAvatar
                  name={profile.name}
                  seed={profile.github_login}
                  avatar={profile.avatar}
                  size="md"
                />
                <span className={styles.avatarScrim} aria-hidden="true">
                  <Camera size={15} strokeWidth={1.8} />
                </span>
                <span className={styles.avatarCornerBadge} aria-hidden="true">
                  <Pencil size={10} strokeWidth={1.9} />
                </span>
              </button>
              <div className={styles.identityCopy}>
                <div className={styles.nameRow}>
                  {editingName ? (
                    <>
                      <input
                        type="text"
                        aria-label={t(locale, "account.name")}
                        value={nameInput}
                        maxLength={50}
                        placeholder={profile.github_login}
                        className={styles.nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void saveName();
                          } else if (e.key === "Escape") {
                            setEditingName(false);
                          }
                        }}
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void saveName()}
                      >
                        {t(locale, "common.save")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingName(false)}
                      >
                        {t(locale, "common.cancel")}
                      </Button>
                    </>
                  ) : (
                    <button
                      type="button"
                      title={t(locale, "account.rename")}
                      className={styles.nameBtn}
                      onClick={startEditing}
                    >
                      <span className={styles.name}>{profile.name}</span>
                      <Pencil
                        size={12}
                        strokeWidth={1.8}
                        className={styles.nameEditIcon}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                </div>
                <div className={styles.metaLine}>
                  {hosted()
                    ? profile.github_login
                    : t(locale, "account.signedInWith", {
                        login: profile.github_login,
                      })}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {hosted() && (
        <Subscription security locale={locale} navigate={navigate} />
      )}
      <section className={general.group}>
        <h3 className={general.groupHeading}>
          {t(locale, "general.sessions")}
        </h3>
        <div className={general.card}>
          {sessions?.map((session, index) => (
            <div
              key={session.session_id}
              className={cx(
                general.sessionRow,
                index > 0 && general.rowDivider,
              )}
            >
              <div className={general.sessionText}>
                <div className={general.deviceLine}>
                  <span className={general.device}>
                    {deviceLabel(session.device_name)}
                  </span>
                  {session.current && (
                    <StatusTag
                      pill
                      tone="accent"
                      icon={<CheckCircle2 size={12} strokeWidth={1.75} />}
                      label={t(locale, "general.thisDevice")}
                    />
                  )}
                </div>
                <span className={general.lastUsed}>
                  {t(locale, "general.lastUsed", {
                    at: hosted()
                      ? new Date(session.last_used_at).toLocaleString(locale, {
                          dateStyle: "short",
                          timeStyle: "short",
                        })
                      : formatDateTime(session.last_used_at),
                  })}
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon={<LogOut size={14} strokeWidth={1.75} />}
                onClick={() => void revoke(session)}
              >
                {t(locale, "general.signOut")}
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* The settings popup clips what is inside it, so the picker covers
          the whole screen from the page root. */}
      {profile !== null &&
        createPortal(
          <AgentAvatarPicker
            open={pickerOpen}
            agentName={profile.name}
            agentSeed={profile.github_login}
            currentAvatar={profile.avatar}
            saving={savingAvatar}
            withProviders={false}
            floating
            onClose={() => setPickerOpen(false)}
            onSave={saveAvatar}
          />,
          document.body,
        )}
    </div>
  );
}
