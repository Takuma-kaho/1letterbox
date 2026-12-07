// Register Agent popup: fixed-height modal with sliding OAuth / API Key tabs,
// read-only inline copy fields with instant feedback, and a progressive
// disclosure header snippet once a one-time API key is issued.
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import { AlertTriangle, Check, ChevronRight, Copy, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/Button";
import { ErrorMessage } from "../components/ErrorMessage";
import { SegmentedControl } from "../components/SegmentedControl";
import { cx } from "../components/cx";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./RegisterAgentPopup.module.css";

export type RegisterAgentPopupProps = {
  open: boolean;
  onClose: () => void;
};

type RegisterMethod = "oauth" | "key";
type CopySlot = "oauth_url" | "api_key" | "key_url" | "snippet";

export function RegisterAgentPopup({ open, onClose }: RegisterAgentPopupProps) {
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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setName("");
        setIssuedName("");
        setIssuedKey(null);
        setSnippetOpen(false);
        setCopiedSlot(null);
        setError(null);
        setMethod("oauth");
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function handleClose() {
    setName("");
    setIssuedName("");
    setIssuedKey(null);
    setSnippetOpen(false);
    setCopiedSlot(null);
    setError(null);
    setMethod("oauth");
    onClose();
  }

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
    await navigator.clipboard?.writeText(text);
    setCopiedSlot(slot);
    showToast({ message: t(locale, "common.copied") });
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedSlot((prev) => (prev === slot ? null : prev));
    }, 1500);
  }

  const authHeaderSnippet =
    issuedKey === null ? "" : `Authorization: Bearer ${issuedKey}`;

  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={styles.dialog}
      >
        <header className={styles.header}>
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

        <div className={styles.tabWrap}>
          <SegmentedControl
            ariaLabel={t(locale, "register.title")}
            variant="rect"
            fullWidth
            value={method}
            onChange={(next) => {
              setMethod(next);
              setError(null);
            }}
            options={[
              {
                value: "oauth",
                label: t(locale, "register.methodOauth"),
                badge: t(locale, "register.recommended"),
              },
              {
                value: "key",
                label: t(locale, "register.methodKey"),
              },
            ]}
          />
        </div>

        <div className={styles.viewport}>
          <div
            className={cx(
              styles.track,
              method === "key" ? styles.trackKey : styles.trackOauth,
            )}
          >
            {/* Panel 0: OAuth */}
            <div className={styles.panel}>
              <div className={styles.fieldBlock}>
                <span className={styles.fieldLabel}>
                  {t(locale, "register.mcpUrl")}
                </span>
                <div className={styles.copyBox}>
                  <code
                    aria-label={t(locale, "register.mcpUrl")}
                    className={styles.copyCode}
                  >
                    {mcpUrl}
                  </code>
                  <button
                    type="button"
                    className={cx(
                      styles.copyBtn,
                      copiedSlot === "oauth_url" && styles.copyBtnCopied,
                    )}
                    onClick={() => void copyValue(mcpUrl, "oauth_url")}
                  >
                    {copiedSlot === "oauth_url" ? (
                      <>
                        <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                        <span>{t(locale, "common.copied")}</span>
                      </>
                    ) : (
                      <>
                        <Copy size={12} strokeWidth={1.8} aria-hidden="true" />
                        <span>{t(locale, "common.copy")}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className={styles.stepCard}>
                <div className={styles.stepRow}>
                  <span className={styles.stepNum} aria-hidden="true">
                    1
                  </span>
                  <div className={styles.stepCopy}>
                    <div className={styles.stepTitle}>
                      {t(locale, "register.oauthStep1Title")}
                    </div>
                    <div className={styles.stepDesc}>
                      {t(locale, "register.oauthStep1Desc")}
                    </div>
                  </div>
                </div>
                <div className={styles.stepRow}>
                  <span className={styles.stepNum} aria-hidden="true">
                    2
                  </span>
                  <div className={styles.stepCopy}>
                    <div className={styles.stepTitle}>
                      {t(locale, "register.oauthStep2Title")}
                    </div>
                    <div className={styles.stepDesc}>
                      {t(locale, "register.oauthStep2Desc")}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Panel 1: API Key */}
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
                    <span className={styles.inputHint}>
                      {t(locale, "register.nameHint")}
                    </span>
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
                                copiedSlot === "snippet" &&
                                  styles.copyBtnCopied,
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
        </div>

        <footer className={styles.footer}>
          {method === "key" && issuedKey === null ? (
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
      </div>
    </div>
  );
}
