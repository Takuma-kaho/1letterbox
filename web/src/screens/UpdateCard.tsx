// The version card of Settings > General: the version, [Update] for a newer
// release, how far a running update got, and the GitHub key it uses.
// Built from the shared Button, StatusTag, WarningBanner, Input, and
// MatrixLoader, inside the section's existing card.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  ChevronDown,
  Server,
  SlidersHorizontal,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { UPDATE_STEPS, type UpdateStep } from "../../../src/shared/codes";
import { REPO_PATTERN } from "../../../src/shared/inputs";
import type { ScreenOutput } from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { MatrixLoader } from "../components/MatrixLoader";
import { StatusTag } from "../components/StatusTag";
import { WarningBanner } from "../components/WarningBanner";
import { cx } from "../components/cx";
import { msg, t } from "../lib/i18n";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import general from "./GeneralSection.module.css";
import styles from "./UpdateCard.module.css";
// A copy of .github/workflows/update.yml kept with the screen: copies made
// before v2 have no update.yml, and the build must not need one.
import UPDATE_WORKFLOW from "../lib/update-workflow.yml?raw";

type Status = ScreenOutput<"get_update_status">;

/** How often the screen asks again while an update runs. */
const POLL_MS = 5_000;

/**
 * GitHub's page to create the key, filled in: its name, a year, and only
 * Actions (read and write). The repository is chosen on that page.
 */
export function updateKeyUrl(repo: string): string {
  const params = new URLSearchParams({
    name: "1LetterBox update",
    description:
      "Starts the update workflow of 1LetterBox. It cannot change code.",
    expires_in: "365",
    actions: "write",
  });
  const owner = repo.trim().split("/")[0] ?? "";
  if (REPO_PATTERN.test(repo.trim())) params.set("target_name", owner);
  return `https://github.com/settings/personal-access-tokens/new?${params.toString()}`;
}

/**
 * GitHub's page to add update.yml to the user's copy, filled in. The app's
 * workflows cannot add it (GitHub refuses workflow files from them), so the
 * user commits it once.
 */
export function addWorkflowUrl(repo: string): string {
  const params = new URLSearchParams({
    filename: ".github/workflows/update.yml",
    value: UPDATE_WORKFLOW,
  });
  return `https://github.com/${repo.trim()}/new/main?${params.toString()}`;
}

/**
 * GitHub's page to delete the sync workflow of copies made before v2. It
 * takes upstream in without checking a signature, and the update key could
 * start it.
 */
export function deleteLegacySyncUrl(repo: string): string {
  return `https://github.com/${repo.trim()}/delete/main/.github/workflows/sync-upstream.yml`;
}

export function UpdateCard({ children }: { children: ReactNode }) {
  const { locale, api, showToast } = useApp();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [repo, setRepo] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsWorkflow, setNeedsWorkflow] = useState(false);
  /** The key comes back only by making a new one on GitHub (C15). */
  const [confirmRemoveKey, setConfirmRemoveKey] = useState(false);

  const load = useCallback(async () => {
    const outcome = await api.call("get_update_status", {});
    const data =
      outcome.kind === "result" && outcome.result.status === "ok"
        ? outcome.result.data
        : null;
    setLoadFailed(!data);
    if (data) setStatus(data);
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const running = status?.run?.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, load]);

  async function startUpdate() {
    setBusy(true);
    setError(null);
    const outcome = await api.call("start_update", {});
    setBusy(false);
    if (outcome.kind !== "result") {
      setError(msg(locale, "E02"));
      return;
    }
    if (outcome.result.status !== "ok") {
      setError(msg(locale, outcome.result.message_id));
      return;
    }
    await load();
  }

  async function saveKey() {
    setBusy(true);
    setError(null);
    const outcome = await api.call("set_update_key", {
      repo: repo.trim(),
      token: token.trim(),
    });
    setBusy(false);
    if (outcome.kind !== "result") {
      setError(msg(locale, "E02"));
      return;
    }
    if (outcome.result.status !== "ok") {
      setNeedsWorkflow(outcome.result.message_id === "E09");
      setError(msg(locale, outcome.result.message_id));
      return;
    }
    setNeedsWorkflow(false);
    setToken("");
    setEditingKey(false);
    showToast({ message: msg(locale, "I05") });
    await load();
  }

  async function removeKey() {
    const outcome = await api.call("remove_update_key", {});
    if (outcome.kind === "result" && outcome.result.status === "ok") {
      showToast({ message: msg(locale, "I05") });
      await load();
    }
  }

  if (status === null)
    return (
      <>
        <div className={general.settingRow}>
          {loadFailed ? (
            <>
              <ErrorMessage message={msg(locale, "E02")} />
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                {t(locale, "common.retry")}
              </Button>
            </>
          ) : (
            <MatrixLoader label={t(locale, "common.loading")} />
          )}
        </div>
        {children}
      </>
    );
  const { run, latest, key } = status;
  const target = run?.state === "running" ? run.target_version : null;
  const showSteps = run !== null && run.state !== "done";
  const done =
    run?.state === "done" && run.target_version === status.current_version;
  const askKey = key === null || editingKey;

  return (
    <>
      <div className={styles.instance}>
        <span className={styles.server}>
          <Server size={19} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div className={styles.identity}>
          <strong>1LetterBox</strong>
          <span>{t(locale, "common.selfHosted")}</span>
        </div>
        <div className={general.versionLine}>
          <span className={general.versionValue}>
            v{status.current_version}
          </span>
          {target !== null ? (
            <>
              <span className={styles.arrow} aria-hidden="true">
                →
              </span>
              <span className={general.versionValue}>v{target}</span>
            </>
          ) : latest !== null ? (
            <StatusTag
              pill
              tone="accent"
              icon={<ArrowUpCircle size={12} strokeWidth={1.75} />}
              label={`v${latest.version}`}
            />
          ) : (
            !loadFailed &&
            run?.state !== "failed" && (
              <span className={general.upToDate}>
                {t(locale, "general.upToDate")}
              </span>
            )
          )}
        </div>
      </div>
      {loadFailed && (
        <div className={styles.notice}>
          <ErrorMessage message={msg(locale, "E02")} />
        </div>
      )}
      {(running || done || latest !== null) && (
        <div className={general.settingRow}>
          <div className={general.settingCopy}>
            {running ? (
              <p className={general.rowDesc}>
                {t(locale, "general.updateRunning")}
              </p>
            ) : done ? (
              <p className={cx(general.rowDesc, styles.done)}>
                <CheckCircle2 size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>
                  {msg(locale, "I17", { version: status.current_version })}
                </span>
              </p>
            ) : (
              latest !== null && (
                <p className={general.rowDesc}>{msg(locale, "I07")}</p>
              )
            )}
            {latest !== null && !running && (
              <a
                href={latest.release_url}
                target="_blank"
                rel="noopener noreferrer"
                className={general.releaseLink}
              >
                <span>{t(locale, "general.viewRelease")}</span>
                <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
              </a>
            )}
          </div>
          {running ? (
            <Button variant="secondary" size="sm" disabled>
              <span className={styles.busyLabel}>
                <MatrixLoader label={t(locale, "general.updating")} dot={2} />
                <span>{t(locale, "general.updating")}</span>
              </span>
            </Button>
          ) : (
            latest !== null &&
            run?.state !== "failed" && (
              <Button
                variant="primary"
                size="sm"
                disabled={key === null || busy}
                onClick={() => void startUpdate()}
              >
                {msg(locale, "I07", undefined, "action")}
              </Button>
            )
          )}
        </div>
      )}

      {showSteps && (
        <ol className={cx(styles.steps, general.rowDivider)}>
          {UPDATE_STEPS.map((step) => {
            const state = stepState(step, run);
            return (
              <li key={step} className={styles.step}>
                <span className={styles.stepIcon}>
                  {state === "done" ? (
                    <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                  ) : state === "running" ? (
                    <MatrixLoader label={t(locale, "general.update.running")} />
                  ) : state === "failed" ? (
                    <AlertTriangle
                      size={13}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className={styles.pendingDot} />
                  )}
                </span>
                <span className={styles.stepName}>
                  {t(locale, `general.update.step.${step}`)}
                </span>
                <span
                  className={cx(
                    styles.stepState,
                    state === "failed" && styles.stepFailed,
                  )}
                >
                  {t(locale, `general.update.${state}`)}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {run?.state === "failed" && (
        <div className={cx(styles.notice, general.rowDivider)}>
          <WarningBanner
            message={msg(locale, "E07", { version: status.current_version })}
            action={
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || key === null}
                onClick={() => void startUpdate()}
              >
                {msg(locale, "E07", undefined, "action")}
              </Button>
            }
          />
        </div>
      )}

      {children}
      <details
        className={styles.settings}
        open={
          (key === null && latest !== null) ||
          key?.legacy_sync === true ||
          run?.state === "failed"
        }
      >
        <summary>
          <SlidersHorizontal size={14} aria-hidden="true" />
          {t(locale, "general.updateSettings")}
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className={cx(general.settingRow, general.rowDivider)}>
          <div className={general.settingCopy}>
            <h3 className={general.rowTitle}>
              {t(locale, "general.updateKey")}
            </h3>
            {key !== null && !editingKey ? (
              <p className={general.rowDesc}>
                <span className={styles.mono}>{key.repo}</span>
                {" · "}
                {key.expires_at === null
                  ? t(locale, "general.updateKeyNoExpiry")
                  : t(locale, "general.updateKeyExpires", {
                      date: formatDateTime(key.expires_at).slice(0, 10),
                    })}
              </p>
            ) : (
              <p className={general.rowDesc}>
                {latest !== null && key === null
                  ? t(locale, "general.updateKeyNeeded")
                  : t(locale, "general.updateKeyDesc")}
              </p>
            )}
          </div>
          {key !== null && !editingKey && (
            <div className={styles.keyActions}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setRepo(key.repo);
                  setEditingKey(true);
                }}
              >
                {t(locale, "general.updateKeyReplace")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmRemoveKey(true)}
              >
                {t(locale, "common.remove")}
              </Button>
            </div>
          )}
        </div>

        {key?.legacy_sync === true && !editingKey && (
          <div className={styles.notice}>
            <WarningBanner
              message={t(locale, "general.legacySyncWarning")}
              action={
                <a
                  href={deleteLegacySyncUrl(key.repo)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={general.releaseLink}
                >
                  <span>{t(locale, "general.legacySyncDelete")}</span>
                  <ExternalLink
                    size={12}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </a>
              }
            />
          </div>
        )}

        {askKey && (
          <div className={styles.keyForm}>
            {key === null && (
              <p className={general.rowDesc}>
                {t(locale, "general.updateKeyDesc")}
              </p>
            )}
            <a
              href={updateKeyUrl(repo)}
              target="_blank"
              rel="noopener noreferrer"
              className={general.releaseLink}
            >
              <span>{t(locale, "general.updateKeyCreate")}</span>
              <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
            </a>
            <p className={general.rowDesc}>
              {t(locale, "general.updateKeyRepoNote")}
            </p>
            <Input
              label={t(locale, "general.updateKeyRepo")}
              value={repo}
              mono
              placeholder="owner/1letterbox"
              onChange={(e) => setRepo(e.target.value)}
            />
            <Input
              label={t(locale, "general.updateKeyToken")}
              type="password"
              value={token}
              mono
              placeholder="github_pat_…"
              onChange={(e) => setToken(e.target.value)}
            />
            <div className={styles.keyActions}>
              <Button
                variant="primary"
                size="sm"
                disabled={
                  busy ||
                  !REPO_PATTERN.test(repo.trim()) ||
                  token.trim().length < 20
                }
                onClick={() => void saveKey()}
              >
                {t(locale, "common.save")}
              </Button>
              {editingKey && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditingKey(false);
                    setError(null);
                  }}
                >
                  {t(locale, "common.cancel")}
                </Button>
              )}
            </div>
          </div>
        )}
      </details>
      {error !== null && (
        <div className={styles.notice}>
          <ErrorMessage message={error} />
          {needsWorkflow && REPO_PATTERN.test(repo.trim()) && (
            <a
              href={addWorkflowUrl(repo)}
              target="_blank"
              rel="noopener noreferrer"
              className={general.releaseLink}
            >
              <span>{t(locale, "general.addUpdateWorkflow")}</span>
              <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
            </a>
          )}
        </div>
      )}
      <ConfirmPopup
        open={confirmRemoveKey}
        onClose={() => setConfirmRemoveKey(false)}
        onConfirm={() => {
          setConfirmRemoveKey(false);
          void removeKey();
        }}
        title={t(locale, "general.removeKeyTitle")}
        message={msg(locale, "C15")}
        confirmLabel={msg(locale, "C15", undefined, "confirm")}
        cancelLabel={t(locale, "common.cancel")}
      />
    </>
  );
}

type StepState = "done" | "running" | "failed" | "waiting";

function stepState(step: UpdateStep, run: Status["run"]): StepState {
  if (run === null) return "waiting";
  const at = UPDATE_STEPS.indexOf(run.step);
  const index = UPDATE_STEPS.indexOf(step);
  if (index < at) return "done";
  if (index > at) return "waiting";
  if (run.state === "failed") return "failed";
  return run.state === "done" ? "done" : "running";
}
