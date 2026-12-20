// Registration by application or one-time API key.
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import {
  KeyRound,
  Plug,
  ShieldCheck,
  ArrowLeft,
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/Button";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModalShell } from "../components/ModalShell";
import { GuideFrame } from "./Onboarding";
import { ProviderVector } from "../components/brand-icons";
import ui from "./Onboarding.module.css";
import { cx } from "../components/cx";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./RegisterAgentPopup.module.css";

export type RegisterAgentPopupProps = {
  open: boolean;
  onClose: () => void;
  onHelp?: () => void;
};

type RegisterMethod = "oauth" | "key";
type CopySlot = "oauth_url" | "api_key" | "key_url" | "snippet";

export function RegisterAgentPopup({
  open,
  onClose,
  onHelp,
}: RegisterAgentPopupProps) {
  const { locale, api, refreshSummary, showToast } = useApp();
  const titleId = useId();
  const nameInputId = useId();
  const [method, setMethod] = useState<RegisterMethod>("oauth");
  const [name, setName] = useState("");
  const [issuedName, setIssuedName] = useState("");
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [snippetOpen, setSnippetOpen] = useState(false);
  const [copiedSlot, setCopiedSlot] = useState<CopySlot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mcpUrl = `${window.location.origin}/mcp`;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleClose = useCallback(() => {
    setName("");
    setIssuedName("");
    setIssuedKey(null);
    setSnippetOpen(false);
    setCopiedSlot(null);
    setError(null);
    setMethod("oauth");
    onClose();
  }, [onClose]);

  if (!open) return null;

  async function handleIssueKey() {
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > 50 || busy) return;
    setBusy(true);
    setError(null);
    const outcome = await api.call("register_agent", { name: trimmed });
    setBusy(false);
    if (
      outcome.kind === "result" &&
      outcome.result.status === "ok" &&
      outcome.result.data !== undefined
    ) {
      setIssuedName(trimmed);
      setIssuedKey(outcome.result.data.key);
      setSnippetOpen(false);
      await refreshSummary();
    } else {
      setError(msg(locale, "E02"));
    }
  }

  async function copyValue(text: string, slot: CopySlot) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      showToast({ message: t(locale, "guide.manual"), tone: "danger" });
      return;
    }
    setCopiedSlot(slot);
    showToast({ message: t(locale, "common.copied") });
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedSlot((prev) => (prev === slot ? null : prev));
    }, 1500);
  }

  if (method === "oauth")
    return (
      <AppPicker
        url={mcpUrl}
        onClose={handleClose}
        onHelp={onHelp}
        onKey={() => setMethod("key")}
        copy={(text) => void copyValue(text, "oauth_url")}
        copied={copiedSlot === "oauth_url"}
      />
    );
  const authHeaderSnippet =
    issuedKey === null ? "" : `Authorization: Bearer ${issuedKey}`;

  return (
    <ModalShell
      open={open}
      onClose={handleClose}
      size="compact"
      ariaLabelledBy={titleId}
    >
      <header data-setup-dialog className={styles.header}>
        {!issuedKey && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            ariaLabel={t(locale, "common.prev")}
            onClick={() => {
              setError(null);
              setMethod("oauth");
            }}
          >
            <ArrowLeft size={16} />
          </Button>
        )}
        <div className={styles.headerCopy}>
          <h2 id={titleId} className={styles.title}>
            {t(locale, "register.title")}
          </h2>
          <p className={styles.subtitle}>{t(locale, "register.subtitle")}</p>
        </div>
        <button
          type="button"
          aria-label={t(locale, "common.close")}
          className={styles.closeBtn}
          onClick={handleClose}
        >
          <X size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </header>

      <div className={styles.viewport}>
        <div className={styles.panel}>
          {error !== null && <ErrorMessage message={error} />}

          {issuedKey === null ? (
            <>
              <p className={styles.keyGuide}>
                {t(locale, "register.keyGuide")}
              </p>
              <div className={styles.inputCard}>
                <label htmlFor={nameInputId} className={styles.fieldLabel}>
                  {t(locale, "register.name")}
                </label>
                <input
                  id={nameInputId}
                  type="text"
                  maxLength={50}
                  value={name}
                  placeholder={t(locale, "register.namePlaceholder")}
                  className={styles.nameInput}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleIssueKey();
                    }
                  }}
                />
              </div>
            </>
          ) : (
            <>
              <div className={styles.noticeBar} role="note">
                <AlertTriangle
                  size={14}
                  strokeWidth={2}
                  className={styles.noticeIcon}
                  aria-hidden="true"
                />
                <span>{msg(locale, "I06")}</span>
              </div>

              <div className={styles.issuedCard}>
                <div className={styles.issuedRow}>
                  <div className={styles.issuedMeta}>
                    <span>{t(locale, "register.keyLabel")}</span>
                    {issuedName !== "" && (
                      <span className={styles.issuedAgent}>
                        （{issuedName}）
                      </span>
                    )}
                  </div>
                  <div className={styles.issuedLine}>
                    <code
                      aria-label={t(locale, "register.keyLabel")}
                      className={styles.issuedCode}
                    >
                      {issuedKey}
                    </code>
                    <button
                      type="button"
                      className={cx(
                        styles.copyBtn,
                        copiedSlot === "api_key" && styles.copyBtnCopied,
                      )}
                      onClick={() => void copyValue(issuedKey, "api_key")}
                    >
                      {copiedSlot === "api_key" ? (
                        <>
                          <Check
                            size={12}
                            strokeWidth={2.2}
                            aria-hidden="true"
                          />
                          <span>{t(locale, "common.copied")}</span>
                        </>
                      ) : (
                        <>
                          <Copy
                            size={12}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span>{t(locale, "common.copy")}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className={styles.issuedRow}>
                  <div className={styles.issuedMeta}>
                    {t(locale, "register.mcpUrl")}
                  </div>
                  <div className={styles.issuedLine}>
                    <code className={styles.issuedCodeMuted}>{mcpUrl}</code>
                    <button
                      type="button"
                      className={cx(
                        styles.copyBtn,
                        copiedSlot === "key_url" && styles.copyBtnCopied,
                      )}
                      onClick={() => void copyValue(mcpUrl, "key_url")}
                    >
                      {copiedSlot === "key_url" ? (
                        <>
                          <Check
                            size={12}
                            strokeWidth={2.2}
                            aria-hidden="true"
                          />
                          <span>{t(locale, "common.copied")}</span>
                        </>
                      ) : (
                        <>
                          <Copy
                            size={12}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span>{t(locale, "common.copy")}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className={styles.snippetSection}>
                  <button
                    type="button"
                    aria-expanded={snippetOpen}
                    className={styles.snippetToggle}
                    onClick={() => setSnippetOpen((prev) => !prev)}
                  >
                    <span>{t(locale, "register.headerExample")}</span>
                    <ChevronRight
                      size={13}
                      strokeWidth={1.8}
                      aria-hidden="true"
                      className={cx(
                        styles.snippetChevron,
                        snippetOpen && styles.snippetChevronOpen,
                      )}
                    />
                  </button>
                  <div
                    className={cx(
                      styles.collapsible,
                      snippetOpen && styles.collapsibleOpen,
                    )}
                  >
                    <div className={styles.collapsibleInner}>
                      <div className={styles.snippetTray}>
                        <code className={styles.snippetCode}>
                          {authHeaderSnippet}
                        </code>
                        <button
                          type="button"
                          className={cx(
                            styles.snippetCopyBtn,
                            copiedSlot === "snippet" && styles.copyBtnCopied,
                          )}
                          onClick={() =>
                            void copyValue(authHeaderSnippet, "snippet")
                          }
                        >
                          {copiedSlot === "snippet"
                            ? t(locale, "common.copied")
                            : t(locale, "common.copy")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <footer className={styles.footer}>
        {issuedKey === null ? (
          <>
            <Button variant="secondary" size="sm" onClick={handleClose}>
              {t(locale, "common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={busy}
              disabled={name.trim().length === 0}
              onClick={() => void handleIssueKey()}
            >
              {t(locale, "register.submit")}
            </Button>
          </>
        ) : (
          <Button variant="secondary" size="sm" onClick={handleClose}>
            {t(locale, "common.close")}
          </Button>
        )}
      </footer>
    </ModalShell>
  );
}

const providers = [
  { id: "openai", name: "Codex", command: "codex mcp add 1letterbox --url " },
  {
    id: "claudecode",
    name: "Claude Code",
    command: "claude mcp add --transport http 1letterbox ",
  },
  { id: "muse", name: "Muse", command: "" },
  { id: "other", name: "", command: "" },
] as const;
type Provider = (typeof providers)[number];
function AppMark({ id }: { id: Provider["id"] }) {
  return (
    <span className={ui.mark}>
      {id === "other" ? <Plug size={21} /> : <ProviderVector provider={id} />}
    </span>
  );
}
function AppPicker({
  url,
  onKey,
  onHelp,
  onClose,
  copy,
  copied,
}: {
  url: string;
  onKey: () => void;
  onHelp: (() => void) | undefined;
  onClose: () => void;
  copy: (value: string) => void;
  copied: boolean;
}) {
  const { locale, summary, api, showToast, refreshSummary } = useApp();
  const [app, select] = useState<Provider | null>(null);
  const [known, setKnown] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const g = (key: string) => t(locale, "guide." + key);
  const name = (a: Provider) => a.name || g("other");
  async function check() {
    if (!known || checking) return;
    setChecking(true);
    const out = await api.call("get_home_summary", {});
    setChecking(false);
    if (
      out.kind !== "result" ||
      out.result.status !== "ok" ||
      !out.result.data
    ) {
      setFeedback(msg(locale, "E02"));
      return;
    }
    const agent = out.result.data.agents.find(
      (a) =>
        a.status === "active" &&
        a.credential_method === "oauth" &&
        !known.includes(a.agent_id),
    );
    if (!agent) {
      setFeedback(g("pending"));
      return;
    }
    await refreshSummary();
    showToast({ message: agent.name + " · " + g("connected") });
    onClose();
  }
  const help = onHelp && (
    <Button size="sm" variant="ghost" onClick={onHelp}>
      {g("help")}
      <ChevronRight size={14} />
    </Button>
  );
  if (!app)
    return (
      <GuideFrame
        title={t(locale, "register.title")}
        onClose={onClose}
        onHelp={onHelp}
        footer={
          <>
            {help}
            <Button
              variant="ghost"
              size="sm"
              icon={<KeyRound size={14} />}
              onClick={onKey}
            >
              {t(locale, "register.methodKey")}
            </Button>
          </>
        }
      >
        <div className={ui.stack}>
          <div>
            <h2>{g("which")}</h2>
            <p>{g("how")}</p>
          </div>
          <div className={ui.grid}>
            {providers.map((a) => (
              <button
                key={a.id}
                type="button"
                className={ui.provider}
                onClick={() => {
                  setKnown(summary?.agents.map((v) => v.agent_id) ?? null);
                  select(a);
                  setFeedback("");
                }}
              >
                <AppMark id={a.id} />
                <span className={ui.grow}>
                  <strong>{name(a)}</strong>
                  <small>
                    {a.command
                      ? g("terminal")
                      : a.id === "other"
                        ? "MCP"
                        : "URL"}
                  </small>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
          <div className={ui.info}>
            <ShieldCheck size={17} />
            <p>{g("rights")}</p>
          </div>
        </div>
      </GuideFrame>
    );
  const value = app.command + url;
  return (
    <GuideFrame
      title={t(locale, "register.title")}
      onBack={() => select(null)}
      onClose={onClose}
      onHelp={onHelp}
      footer={
        <>
          {help}
          <Button
            size="sm"
            variant="primary"
            isLoading={checking}
            onClick={() => (known ? void check() : onClose())}
          >
            {known ? g("check") : t(locale, "common.close")}
          </Button>
        </>
      }
    >
      <div className={ui.stack}>
        <div className={ui.row}>
          <AppMark id={app.id} />
          <h2>{name(app)}</h2>
          <small>OAuth</small>
        </div>
        <div className={ui.row}>
          <span className={ui.number}>1</span>
          <strong>
            {app.command ? g("run") : t(locale, "register.oauthStep1Title")}
          </strong>
        </div>
        <div className={ui.field}>
          <code className={ui.grow} aria-label={t(locale, "register.mcpUrl")}>
            {value}
          </code>
          <Button
            size="sm"
            variant="ghost"
            ariaLabel={t(locale, "common.copy")}
            onClick={() => copy(value)}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </Button>
        </div>
        <div className={ui.row}>
          <span className={ui.number}>2</span>
          <div>
            <strong>{t(locale, "register.oauthStep2Title")}</strong>
            <p>{g(app.id === "other" ? "generic" : app.id)}</p>
          </div>
        </div>
        <div className={ui.row}>
          <span className={ui.number}>3</span>
          <div>
            <strong>{g("return")}</strong>
            <p>{g("verify")}</p>
          </div>
        </div>
        {feedback && <p role="status">{feedback}</p>}
      </div>
    </GuideFrame>
  );
}
