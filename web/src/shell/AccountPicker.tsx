import { ArrowLeft, Check, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";
import { AgentAvatar } from "../components/AgentAvatar";
import { GoogleIcon, GitHubIcon } from "../hosted/ProviderIcons";
import {
  request,
  confirmBrowserSelection,
  withBrowserSelection,
} from "../hosted/client";
import { msg, t } from "../lib/i18n";
import { useApp } from "./AppContext";
import s from "./AppShell.module.css";

const accounts = z.object({
  accounts: z.array(
    z.object({
      slot: z.string(),
      name: z.string(),
      email: z.string(),
      provider: z.string(),
      current: z.boolean(),
    }),
  ),
  canAdd: z.boolean(),
});
const endpoint = "/auth/accounts";

export function AccountPicker({ back }: { back: () => void }) {
  const { locale, summary } = useApp();
  const [list, setList] = useState<z.infer<typeof accounts>>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void request(accounts, endpoint, "list")
      .then((data) => {
        if (live) setList(data);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [attempt]);
  async function select(slot: string) {
    setBusy(true);
    try {
      await withBrowserSelection(() =>
        request(z.object({ url: z.literal("/") }), endpoint, slot),
      );
      window.location.replace("/");
    } catch {
      void confirmBrowserSelection();
      setBusy(false);
      setFailed(true);
      setList(undefined);
    }
  }
  return (
    <div className={s.picker}>
      <div className={s.pickerHead}>
        <button
          type="button"
          role="menuitem"
          className={s.iconBtn}
          aria-label={t(locale, "account.back")}
          onClick={() => (adding ? setAdding(false) : back())}
        >
          <ArrowLeft size={15} />
        </button>
        {t(locale, adding ? "account.add" : "account.switch")}
      </div>
      {adding ? (
        <div className={s.providerOptions}>
          {["Google", "GitHub"].map((provider) => (
            <a
              role="menuitem"
              key={provider}
              href={
                "/auth/start/" + provider.toLowerCase() + "?mode=signup&add=1"
              }
            >
              {provider === "Google" ? <GoogleIcon /> : <GitHubIcon />}
              {t(locale, "hostedAuth.continue", { provider })}
            </a>
          ))}
        </div>
      ) : failed ? (
        <button
          role="menuitem"
          type="button"
          className={s.menuItem}
          onClick={() => {
            setFailed(false);
            setAttempt((v) => v + 1);
          }}
        >
          {msg(locale, "E02")} · {t(locale, "common.retry")}
        </button>
      ) : !list ? (
        <div role="status" className={s.accountWho}>
          {t(locale, "common.loading")}
        </div>
      ) : (
        <>
          {list.accounts.map((a) => (
            <button
              key={a.slot}
              type="button"
              role="menuitemradio"
              aria-checked={a.current}
              className={s.choice}
              disabled={busy}
              onClick={() => (a.current ? back() : void select(a.slot))}
            >
              <span className={s.identityIcon}>
                <AgentAvatar
                  size="sm"
                  name={a.name}
                  seed={a.email}
                  avatar={a.current ? (summary?.profile.avatar ?? null) : null}
                />
                <span>
                  {a.provider === "google" ? <GoogleIcon /> : <GitHubIcon />}
                </span>
              </span>
              <span className={s.accountWhoText}>
                <span className={s.accountName}>{a.name}</span>
                <span className={s.accountSub} title={a.email}>
                  {a.email}
                </span>
              </span>
              {a.current && (
                <span className={s.checked}>
                  <Check size={12} strokeWidth={2.5} />
                </span>
              )}
            </button>
          ))}
          <div className={s.menuDivider} />
          {list.canAdd ? (
            <button
              type="button"
              role="menuitem"
              className={s.choice}
              disabled={busy}
              onClick={() => setAdding(true)}
            >
              <span className={s.addIcon}>
                <Plus size={15} />
              </span>
              {t(locale, "account.add")}
            </button>
          ) : (
            <div className={s.accountWho}>{t(locale, "account.full")}</div>
          )}
        </>
      )}
    </div>
  );
}
