import { WithdrawalNotice } from "./WithdrawalNotice";
import { useState, useEffect, type ReactNode } from "react";
import { z } from "zod";
import { Fingerprint, ShieldCheck } from "lucide-react";
import type { Plan } from "../../../src/shared/contract";
import { t, type Locale, detectLocale } from "../lib/i18n";
import { request, Outcome, passkey } from "./client";
import { GoogleIcon, GitHubIcon } from "./ProviderIcons";
import { PlanOffer } from "./PlanOffer";
import styles from "./Join.module.css";

const Pending = z.object({
  email: z.string().nullable(),
  verified: z.boolean(),
  paid: z.boolean(),
  test: z.boolean().optional(),
  site: z.string().optional(),
});
type Pending = z.infer<typeof Pending>;
const PROVIDERS = [
  { name: "Google", Icon: GoogleIcon },
  { name: "GitHub", Icon: GitHubIcon },
];

export function AuthCard({
  backToPlan = false,
  children,
  wide,
  locale,
  site,
}: {
  backToPlan?: boolean;
  children: ReactNode;
  wide: boolean;
  locale: Locale;
  site: string;
}) {
  return (
    <main className={styles.page} lang={locale}>
      <div className={styles.sky} aria-hidden="true" />
      <a
        className={styles.home}
        href={backToPlan ? "/settings?tab=plan" : "/"}
        aria-label={t(locale, backToPlan ? "guide.plan" : "hostedAuth.home")}
      >
        <img src="/logo.png" width="18" height="18" alt="" />←{" "}
        {backToPlan ? t(locale, "guide.plan") : "1LetterBox"}
      </a>
      <div className={wide ? styles.wide : styles.card}>
        <section className={styles.body}>
          <a className={styles.brand} href="/">
            <img src="/logo.png" width="26" height="26" alt="" />
            1LetterBox
          </a>
          {children}
        </section>
        <footer className={styles.footer}>
          <span>© 1LetterBox</span>
          <a href={site + "/terms/"} target="_blank" rel="noreferrer">
            {t(locale, "hostedAuth.terms")}
          </a>
          <a href={site + "/privacy/"} target="_blank" rel="noreferrer">
            {t(locale, "hostedAuth.privacy")}
          </a>
        </footer>
      </div>
    </main>
  );
}
export function Backup({
  code,
  done,
  locale,
}: {
  code: string;
  done: () => void;
  locale: Locale;
}) {
  const [saved, setSaved] = useState(false);
  return (
    <div className={styles.backup}>
      <ShieldCheck size={24} />
      <h2>{t(locale, "hostedAccount.saveCode")}</h2>
      <p>{t(locale, "hostedAccount.codeHint")}</p>
      <code>{code}</code>
      <label>
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        {t(locale, "hostedAccount.savedCode")}
      </label>
      <button className={styles.primary} disabled={!saved} onClick={done}>
        {t(locale, "general.update.done")}
      </button>
    </div>
  );
}
export function Join() {
  const { pathname, search } = window.location;
  const signup = pathname === "/signup",
    join = pathname === "/join",
    verify = pathname === "/verify";
  const locale = detectLocale();
  const params = new URLSearchParams(search);
  const back = "?return=" + encodeURIComponent(params.get("return") ?? "/");
  const [data, setData] = useState<Pending>();
  const [email, setEmail] = useState("");
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState("");
  const [terms, setTerms] = useState(false);
  const [plans, setPlans] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [saved, setSaved] = useState<{ code: string; url: string }>();
  const [error, setError] = useState(params.get("error"));
  useEffect(() => {
    if (join)
      void request(Pending, "/auth/pending")
        .then((info) => {
          setData(info);
          setEmail(info.email ?? "");
          setEditing(!info.email);
        })
        .catch(() => setError("expired"));
  }, [join]);
  async function run(work: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    await request(Outcome, "/auth/contact", { email });
    setData(await request(Pending, "/auth/pending"));
    setCode("");
    setEditing(false);
  }
  async function submit(plan: Plan) {
    const result = verify
      ? await passkey(
          recovery ? "replace" : "login",
          recovery ? code.trim() : undefined,
        )
      : await request(Outcome, "/auth/enroll", {
          accepted: terms,
          plan,
          code: code.trim(),
        });
    if (result.backup)
      setSaved({ code: result.backup, url: result.url ?? "/" });
    else window.location.assign(result.url ?? "/");
  }
  const site = data?.site ?? "";
  const title = signup
    ? t(locale, "hostedAccount.signup")
    : t(locale, "hostedAccount.login");
  return (
    <AuthCard wide={plans} locale={locale} site={site}>
      {saved ? (
        <Backup
          locale={locale}
          code={saved.code}
          done={() => window.location.assign(saved.url)}
        />
      ) : verify ? (
        <>
          <h1>
            {recovery
              ? t(locale, "hostedAccount.replaceKey")
              : t(locale, "hostedAccount.newDevice")}
          </h1>
          {recovery ? (
            <label>
              {t(locale, "hostedAccount.code")}
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          ) : (
            <p>{t(locale, "hostedAccount.verifyHint")}</p>
          )}
          <button
            className={styles.primary}
            disabled={busy || (recovery && !code)}
            onClick={() => void run(() => submit("free"))}
          >
            {!recovery && <Fingerprint size={19} aria-hidden="true" />}
            {recovery
              ? t(locale, "hostedAccount.newKey")
              : t(locale, "hostedAccount.verifyKey")}
          </button>
          <button disabled={busy} onClick={() => setRecovery(!recovery)}>
            {recovery
              ? t(locale, "account.back")
              : t(locale, "hostedAccount.useCode")}
          </button>
        </>
      ) : !join ? (
        <>
          <h1>{title}</h1>
          <p className={styles.subtitle}>
            {t(
              locale,
              signup ? "hostedAuth.signupSubtitle" : "hostedAuth.loginSubtitle",
            )}
          </p>
          <WithdrawalNotice locale={locale} />
          <div className={styles.providers}>
            {PROVIDERS.map(({ name: provider, Icon }) => (
              <a
                className={styles.provider}
                key={provider}
                href={`/auth/start/${provider.toLowerCase()}${back}&mode=${signup ? "signup" : "login"}`}
              >
                <Icon />
                {t(locale, "hostedAuth.continue", { provider })}
              </a>
            ))}
          </div>
          {error !== "missing" && (
            <p>
              {signup
                ? t(locale, "hostedAccount.registered")
                : t(locale, "hostedAccount.newHere")}{" "}
              <a href={(signup ? "/login" : "/signup") + back}>
                {signup
                  ? t(locale, "hostedAccount.login")
                  : t(locale, "hostedAccount.register")}
              </a>
            </p>
          )}
        </>
      ) : !data ? (
        <p>
          {error
            ? t(locale, "hostedAccount.restart")
            : t(locale, "hostedAccount.checking")}
        </p>
      ) : !plans ? (
        <>
          <h1>{t(locale, "hostedAccount.review")}</h1>
          {editing ? (
            <>
              <label>
                {t(locale, "hostedAuth.contact")}
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <button disabled={busy || !email} onClick={() => void run(send)}>
                {t(locale, "hostedAccount.sendCode")}
              </button>
            </>
          ) : (
            <>
              <div className={styles.row}>
                <div>
                  <span className={styles.caption}>
                    {t(locale, "hostedAuth.contact")}
                  </span>
                  <strong>{data.email}</strong>
                </div>
                <button onClick={() => setEditing(true)}>
                  {t(locale, "hostedAccount.change")}
                </button>
              </div>
              {!data.verified && (
                <label>
                  {t(locale, "hostedAccount.emailCode")}
                  <input
                    type="text"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          <label>
            <input
              type="checkbox"
              checked={terms}
              onChange={(e) => setTerms(e.target.checked)}
            />
            <span>
              <a href={site + "/terms/"} target="_blank" rel="noreferrer">
                {t(locale, "hostedAuth.terms")}
              </a>{" "}
              ·{" "}
              <a href={site + "/privacy/"} target="_blank" rel="noreferrer">
                {t(locale, "hostedAuth.privacy")}
              </a>
              <br />
              {t(locale, "hostedAccount.agree")}
            </span>
          </label>
          <button
            className={styles.primary}
            disabled={
              editing || !terms || (!data.verified && !code.trim()) || busy
            }
            onClick={() => setPlans(true)}
          >
            {t(locale, "hostedAccount.choose")}
          </button>
        </>
      ) : (
        <PlanOffer
          locale={locale}
          busy={busy}
          available={data.paid}
          test={data.test}
          submit={(plan) => void run(() => submit(plan))}
          back={() => setPlans(false)}
        />
      )}
      {error && (
        <p role="alert">
          {error === "missing"
            ? t(locale, "hostedAccount.notRegistered")
            : t(locale, "hostedAccount.verificationFailed")}{" "}
          {error === "missing" ? (
            <a href={"/signup" + back}>{t(locale, "hostedAccount.register")}</a>
          ) : (
            <a href={"/login" + back}>{t(locale, "hostedAccount.backLogin")}</a>
          )}
        </p>
      )}
    </AuthCard>
  );
}
