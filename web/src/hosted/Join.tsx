import { useState, useEffect, type ReactNode } from "react";
import { z } from "zod";
import { Check, Fingerprint, ArrowRight, ShieldCheck } from "lucide-react";
import type { Plan } from "../../../src/shared/contract";
import { request, Outcome, passkey } from "./client";
import styles from "./Join.module.css";

const Pending = z.object({
  email: z.string().nullable(),
  verified: z.boolean(),
  paid: z.boolean(),
  site: z.string().optional(),
});
type Pending = z.infer<typeof Pending>;
function Brand({ children }: { children: ReactNode }) {
  return (
    <main className={styles.page}>
      <div className={styles.wrap}>
        <div className={styles.brand}>
          <img src="/logo.png" width="34" height="34" alt="" />
          1LetterBox
        </div>
        {children}
      </div>
    </main>
  );
}
export function Backup({
  code,
  done,
  ja,
}: {
  code: string;
  done: () => void;
  ja: boolean;
}) {
  const [saved, setSaved] = useState(false);
  return (
    <div className={styles.backup}>
      <ShieldCheck size={24} />
      <h2>{ja ? "復旧コードを保存" : "Save your recovery code"}</h2>
      <p>
        {ja
          ? "パスキーが使えないときに必要です。以前のコードは使えません。端末を紛失しても確認できる場所に保管してください。"
          : "Save this single-use code somewhere safe, away from your device. It replaces any previous code."}
      </p>
      <code>{code}</code>
      <label>
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        {ja ? "復旧コードを保存しました" : "I saved this code"}
      </label>
      <button className={styles.primary} disabled={!saved} onClick={done}>
        {ja ? "完了" : "Done"}
      </button>
    </div>
  );
}
export function Join() {
  const { pathname, search } = window.location;
  const signup = pathname === "/signup",
    join = pathname === "/join",
    verify = pathname === "/verify";
  const ja = navigator.language.startsWith("ja");
  const tr = (jp: string, en: string) => (ja ? jp : en);
  const params = new URLSearchParams(search);
  const back = "?return=" + encodeURIComponent(params.get("return") ?? "/");
  const [data, setData] = useState<Pending>();
  const [email, setEmail] = useState("");
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState("");
  const [terms, setTerms] = useState(false);
  const [plans, setPlans] = useState(false);
  const [annual, setAnnual] = useState(false);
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
  const site = data?.site ?? "https://1letterbox.com";
  const [withdrawn, setWithdrawn] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem("withdrawn") === "1") {
        setWithdrawn(true);
        sessionStorage.removeItem("withdrawn");
      }
    } catch {
      /* Storage is optional. */
    }
  }, []);
  const title = signup
    ? tr("アカウントを作成", "Create your account")
    : tr("ログイン", "Sign in");
  return (
    <Brand>
      <section className={plans ? styles.wide : styles.card}>
        {saved ? (
          <Backup
            ja={ja}
            code={saved.code}
            done={() => window.location.assign(saved.url)}
          />
        ) : verify ? (
          <>
            <Fingerprint size={32} />
            <h1>
              {recovery
                ? tr("パスキーを再登録", "Replace passkey")
                : tr("新しい端末でのログイン", "Sign in on a new device")}
            </h1>
            {recovery ? (
              <label>
                {tr("復旧コード", "Recovery code")}
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            ) : (
              <p>
                {tr(
                  "登録したパスキーで本人確認を行います。",
                  "Verify your identity with your passkey.",
                )}
              </p>
            )}
            <button
              className={styles.primary}
              disabled={busy || (recovery && !code)}
              onClick={() => void run(() => submit("free"))}
            >
              {recovery
                ? tr("新しいパスキーを登録", "Register new passkey")
                : tr("パスキーで確認", "Verify with passkey")}
            </button>
            <button disabled={busy} onClick={() => setRecovery(!recovery)}>
              {recovery
                ? tr("戻る", "Back")
                : tr("復旧コードを使う", "Use recovery code")}
            </button>
          </>
        ) : !join ? (
          <>
            <h1>{title}</h1>
            {withdrawn && (
              <p role="status">
                {tr(
                  "退会を受け付けました。全端末からログアウトし、データの削除を開始しました。",
                  "You’re signed out on all devices. Account deletion has started.",
                )}
              </p>
            )}
            {["Google", "GitHub"].map((provider) => (
              <a
                className={styles.provider}
                key={provider}
                href={`/auth/start/${provider.toLowerCase()}${back}&mode=${signup ? "signup" : "login"}`}
              >
                {ja ? provider + " で続ける" : "Continue with " + provider}
                <ArrowRight size={16} />
              </a>
            ))}
            {error !== "missing" && (
              <p>
                {signup
                  ? tr("すでに登録済みですか？", "Already registered?")
                  : tr("初めてですか？", "New here?")}{" "}
                <a href={(signup ? "/login" : "/signup") + back}>
                  {signup
                    ? tr("ログイン", "Sign in")
                    : tr("新規作成", "Sign up")}
                </a>
              </p>
            )}
          </>
        ) : !data ? (
          <p>
            {error
              ? tr("登録をやり直してください。", "Restart registration.")
              : tr("確認中…", "Loading…")}
          </p>
        ) : !plans ? (
          <>
            <h1>{tr("登録内容を確認", "Review your account")}</h1>
            {editing ? (
              <>
                <label>
                  {tr("連絡先メールアドレス", "Contact email")}
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <button
                  disabled={busy || !email}
                  onClick={() => void run(send)}
                >
                  {tr("確認コードを送る", "Send a code")}
                </button>
              </>
            ) : (
              <>
                <div className={styles.row}>
                  {data.email}
                  <button onClick={() => setEditing(true)}>
                    {tr("変更", "Change")}
                  </button>
                </div>
                {!data.verified && (
                  <label>
                    {tr(
                      "届いた確認コード（10分間有効）",
                      "Email code (valid for 10 minutes)",
                    )}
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
                  {tr("利用規約", "Terms")}
                </a>{" "}
                ·{" "}
                <a href={site + "/privacy/"} target="_blank" rel="noreferrer">
                  {tr("プライバシーポリシー", "Privacy")}
                </a>
                <br />
                {tr(
                  "規約と、メールの保存・認証コードなどの自動抽出に同意します。",
                  "I agree to the terms, mail storage and automated extraction of verification codes.",
                )}
              </span>
            </label>
            <button
              className={styles.primary}
              disabled={
                editing || !terms || (!data.verified && !code.trim()) || busy
              }
              onClick={() => setPlans(true)}
            >
              {tr("プランを選択", "Choose a plan")}
            </button>
          </>
        ) : (
          <>
            <h1>{tr("プランを選択", "Choose a plan")}</h1>
            <div className={styles.toggle}>
              {[false, true].map((y) => (
                <button
                  key={String(y)}
                  aria-pressed={annual === y}
                  onClick={() => setAnnual(y)}
                >
                  {y ? tr("年払い", "Yearly") : tr("月払い", "Monthly")}
                </button>
              ))}
            </div>
            <div className={styles.columns}>
              {[false, true].map((paid) => (
                <div key={String(paid)}>
                  <strong>{paid ? "Standard" : "Free"}</strong>
                  <h2>
                    {paid
                      ? annual
                        ? tr("US$70 / 年", "US$70 / year")
                        : tr("US$7 / 月", "US$7 / month")
                      : "US$0"}
                  </h2>
                  {(paid
                    ? [
                        tr("エージェント数に上限なし", "Unlimited agents"),
                        tr(
                          "専用アドレスは1体50件まで",
                          "50 addresses per agent",
                        ),
                        tr("月1,000通まで送信", "1,000 sends / month"),
                        tr("メール保存は最長1年", "365 days of mail"),
                        tr("外部メールを複数連携", "Multiple mailboxes"),
                      ]
                    : [
                        tr("エージェント2体まで", "2 agents"),
                        tr("専用アドレスは合計5件", "5 addresses total"),
                        tr("月100通まで送信", "100 sends / month"),
                        tr("メール保存は最長30日", "30 days of mail"),
                        tr("外部メールは1件", "1 mailbox"),
                      ]
                  ).map((item) => (
                    <div className={styles.feature} key={item}>
                      <Check size={14} />
                      {item}
                    </div>
                  ))}
                  <button
                    className={styles.primary}
                    disabled={busy || (paid && !data.paid)}
                    onClick={() =>
                      void run(() =>
                        submit(paid ? (annual ? "year" : "month") : "free"),
                      )
                    }
                  >
                    {paid
                      ? data.paid
                        ? tr(
                            "テストで開始（請求なし）",
                            "Start trial simulation",
                          )
                        : tr("準備中", "Coming soon")
                      : tr("無料ではじめる", "Start free")}
                  </button>
                </div>
              ))}
            </div>
            <button disabled={busy} onClick={() => setPlans(false)}>
              {tr("戻る", "Back")}
            </button>
          </>
        )}
        {error && (
          <p role="alert">
            {error === "missing"
              ? tr(
                  "未登録です。新規作成から始めてください。",
                  "No account yet. Sign up first.",
                )
              : tr(
                  "確認できませんでした。入力内容を確認するか、ログインからやり直してください。",
                  "Verification failed. Check the details or sign in again.",
                )}{" "}
            {error === "missing" ? (
              <a href={"/signup" + back}>{tr("新規作成", "Sign up")}</a>
            ) : (
              <a href={"/login" + back}>{tr("ログインへ", "Sign in")}</a>
            )}
          </p>
        )}
      </section>
    </Brand>
  );
}
