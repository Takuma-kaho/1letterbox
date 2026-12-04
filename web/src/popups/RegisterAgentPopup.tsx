// Register Agent popup: OAuth tab shows connection instructions only (agents
// register on /oauth/authorize); Key tab calls register_agent and shows the
// issued key once with I06.
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import { useState } from "react";
import { Button } from "../components/Button";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { Popup } from "../components/Popup";
import { Tabs } from "../components/Tabs";
import { Text } from "../components/Text";
import { WarningBanner } from "../components/WarningBanner";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";

export type RegisterAgentPopupProps = {
  open: boolean;
  onClose: () => void;
};

export function RegisterAgentPopup({ open, onClose }: RegisterAgentPopupProps) {
  const { locale, api, refreshSummary, showToast } = useApp();
  const [method, setMethod] = useState("oauth");
  const [name, setName] = useState("");
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mcpUrl = `${window.location.origin}/mcp`;

  function handleClose() {
    setName("");
    setIssuedKey(null);
    setError(null);
    onClose();
  }

  async function handleIssueKey() {
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > 50) return;
    setBusy(true);
    setError(null);
    const outcome = await api.call("register_agent", { name: trimmed });
    setBusy(false);
    if (
      outcome.kind === "result" &&
      outcome.result.status === "ok" &&
      outcome.result.data !== undefined
    ) {
      setIssuedKey(outcome.result.data.key);
      await refreshSummary();
    } else {
      setError(msg(locale, "E02"));
    }
  }

  async function copyText(text: string) {
    await navigator.clipboard?.writeText(text);
    showToast({ message: t(locale, "common.copied") });
  }

  return (
    <Popup
      open={open}
      onClose={handleClose}
      title={t(locale, "register.title")}
      size="md"
      closeLabel={t(locale, "common.close")}
      footer={
        method === "key" && issuedKey === null ? (
          <Button
            variant="primary"
            isLoading={busy}
            disabled={name.trim().length === 0}
            onClick={() => void handleIssueKey()}
          >
            {t(locale, "register.submit")}
          </Button>
        ) : (
          <Button variant="secondary" onClick={handleClose}>
            {t(locale, "common.close")}
          </Button>
        )
      }
    >
      <Tabs
        ariaLabel={t(locale, "register.title")}
        activeId={method}
        onChange={(next) => {
          setMethod(next);
          setIssuedKey(null);
          setError(null);
        }}
        items={[
          { id: "oauth", label: t(locale, "register.methodOauth") },
          { id: "key", label: t(locale, "register.methodKey") },
        ]}
      />

      {error !== null && <ErrorMessage message={error} />}

      {method === "oauth" ? (
        <>
          <Text variant="secondary" tone="secondary">
            {t(locale, "register.oauthGuide")}
          </Text>
          <Input
            label={t(locale, "register.mcpUrl")}
            value={mcpUrl}
            mono
            onChange={() => undefined}
          />
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyText(mcpUrl)}
            >
              {t(locale, "common.copy")}
            </Button>
          </div>
        </>
      ) : issuedKey !== null ? (
        <>
          <WarningBanner message={msg(locale, "I06")} />
          <Input
            label={t(locale, "register.keyLabel")}
            value={issuedKey}
            mono
            onChange={() => undefined}
          />
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyText(issuedKey)}
            >
              {t(locale, "common.copy")}
            </Button>
          </div>
        </>
      ) : (
        <Input
          label={t(locale, "register.name")}
          value={name}
          placeholder={t(locale, "register.namePlaceholder")}
          onChange={(e) => setName(e.target.value)}
        />
      )}
    </Popup>
  );
}
