import { Button } from "../components/Button";
import { t as text } from "../lib/i18n";
import general from "../screens/GeneralSection.module.css";
import { Payments } from "./Payments";
import { PlanOffer } from "./PlanOffer";
import { Withdrawal } from "./Withdrawal";
import { useEffect, useState, useRef } from "react";
import { z } from "zod";
import {
  TriangleAlert,
  Clock3,
  CircleCheck,
  LockKeyhole,
  ArrowUpRight,
  Fingerprint,
  ChevronRight,
  Sparkles,
  ArrowRight,
} from "lucide-react";
import { Plan, nextCycle } from "../../../src/shared/contract";
import { systemClock } from "../../../src/shared/clock";
import { HostedLimits } from "../../../src/shared/limits";
import { passkey, request } from "./client";
import { AuthCard, Backup } from "./Join";
import styles from "./Subscription.module.css";

const Items = z.array(
  z.object({
    id: z.string(),
    label: z.string(),
    paused: z.boolean().optional(),
    ready: z.boolean().optional(),
  }),
);
const Account = z.object({
  plan: Plan,
  provider: z.enum(["github", "google"]).optional(),
  email: z.string(),
  test: z.boolean(),
  billing: z.boolean().optional(),
  hasCustomer: z.boolean().optional(),
  processing: z.boolean().optional(),
  stale: z.boolean().optional(),
  paymentAction: z.boolean().optional(),
  url: z.string().optional(),
  passkey: z.boolean(),
  limits: HostedLimits,
  renewal: z.number().nullable(),
  pending: z.object({ plan: Plan, at: z.number() }).nullable(),
  agents: Items,
  addresses: Items,
  connections: Items,
  sends: z.number(),
});
type Account = z.infer<typeof Account>;
const groups = ["agents", "addresses", "connections"] as const;
const caps = { agents: 2, addresses: 5, connections: 1 };
type Keep = Record<(typeof groups)[number], string[]>;
function label(plan: Plan, ja: boolean) {
  if (plan === "free") return "Free";
  return plan === "month"
    ? ja
      ? "Standard · 月払い US$7"
      : "Standard · US$7/month"
    : ja
      ? "Standard · 年払い US$70"
      : "Standard · US$70/year";
}
function date(stamp: number, ja: boolean) {
  return new Date(stamp).toLocaleDateString(ja ? "ja-JP" : "en-US", {
    dateStyle: "long",
  });
}
function Change({
  account: a,
  to,
  ja,
  close,
  apply,
  exportData,
}: {
  account: Account;
  to: Plan | null;
  ja: boolean;
  close: () => void;
  apply: (keep?: Keep) => Promise<void>;
  exportData: () => void;
}) {
  const t = (jp: string, en: string) => (ja ? jp : en);
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [keep, setKeep] = useState<Keep>(() => {
    const initial: Keep = { agents: [], addresses: [], connections: [] };
    for (const group of groups)
      if (a[group].length <= caps[group])
        initial[group] = a[group].map((x) => x.id);
    return initial;
  });
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const checkout =
    a.billing &&
    !a.test &&
    a.plan === "free" &&
    (to === "year" || to === "month");
  const [start] = useState(() => systemClock.now());
  const price = to === "year" ? "US$70" : "US$7";
  const down = to === "free";
  const valid =
    !down ||
    (confirmed &&
      groups.every((k) => keep[k].length === Math.min(a[k].length, caps[k])));
  const names = {
    agents: t("エージェント", "Agents"),
    addresses: t("専用アドレス", "Dedicated addresses"),
    connections: text(ja ? "ja" : "en", "hostedPlan.gmail"),
  };
  const heading = down
    ? t("フリーに変更しますか？", "Switch to Free?")
    : to === null
      ? t("変更予約を取り消しますか？", "Cancel this scheduled change?")
      : t("プラン変更の確認", "Confirm plan change");
  async function save() {
    setBusy(true);
    setError(false);
    try {
      await apply(down ? keep : undefined);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="confirm-plan"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <h2 id="confirm-plan">{heading}</h2>
      {checkout ? (
        <>
          <dl className={styles.review}>
            <div>
              <dt>{t("変更後のプラン", "New plan")}</dt>
              <dd>Standard · {text(ja ? "ja" : "en", "hostedPlan." + to)}</dd>
            </div>
            <div>
              <dt>{t("本日のお支払い", "Due today")}</dt>
              <dd>
                {price}
                {t("（税込）", " incl. tax")}
              </dd>
            </div>
            <div>
              <dt>{t("次回更新日（目安）", "Estimated renewal")}</dt>
              <dd>{date(nextCycle(start, to === "year", start), ja)}</dd>
            </div>
          </dl>
          <p>
            {t(
              "次の画面でカード情報を入力し、支払いが完了すると Standard に切り替わります。以後は解約するまで" +
                (to === "year" ? "毎年" : "毎月") +
                " " +
                price +
                " で自動更新されます。",
              "Enter your card details on the next screen. Standard starts after payment and renews at " +
                price +
                (to === "year" ? " per year" : " per month") +
                " until canceled.",
            )}
          </p>
        </>
      ) : (
        <>
          <p>
            {label(a.plan, ja)} {to && " → " + label(to, ja)}
          </p>
          <strong>
            {to === null
              ? t("現在の契約を継続します。", "Keep your current plan.")
              : a.renewal
                ? t("変更予定日　", "Scheduled for ") + date(a.renewal, ja)
                : a.billing
                  ? text(ja ? "ja" : "en", "hostedPlan.registration")
                  : t("今すぐ変更", "Effective now")}
          </strong>
        </>
      )}
      {down && (
        <>
          <div className={styles.warning}>
            <strong>
              <TriangleAlert size={16} />
              {t(
                "上限を超えた分は利用停止になります",
                "Items over the limit will be paused",
              )}
            </strong>
            <p>
              {t(
                "選択したものだけ継続します。残りは削除せず、再アップグレード後に再開できます。",
                "Only selected items stay active. Upgrade again to resume paused items.",
              )}
            </p>
            <p>
              {t(
                "専用アドレスからの送信が月100通に達している場合、翌月まで送信できません。",
                "Once you reach 100 dedicated sends, sending pauses until next month.",
              )}
            </p>
            <p>
              {t(
                "メールの保存期間は30日になります。30日を過ぎたメールは、元の保存期限と変更日から30日後の早い方で削除されます。必要なメールは事前に書き出してください。",
                "Mail retention drops to 30 days. Older mail expires at the earlier of its original deadline or 30 days after the change. Export important messages first.",
              )}
            </p>
            <button onClick={exportData}>
              {t("データの書き出しへ", "Export data")}
            </button>
          </div>
          {groups.map((k) =>
            a[k].length > caps[k] ? (
              <fieldset key={k}>
                <legend>
                  {names[k]} · {keep[k].length} / {caps[k]}
                </legend>
                {a[k].map((item) => {
                  const checked = keep[k].includes(item.id);
                  return (
                    <label key={item.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && keep[k].length >= caps[k]}
                        onChange={() =>
                          setKeep({
                            ...keep,
                            [k]: checked
                              ? keep[k].filter((id) => id !== item.id)
                              : [...keep[k], item.id],
                          })
                        }
                      />
                      {item.label}
                    </label>
                  );
                })}
              </fieldset>
            ) : null,
          )}
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {t(
              "利用停止とメールの削除条件を確認しました",
              "I understand the suspension and deletion rules",
            )}
          </label>
        </>
      )}
      {a.test && (
        <p>
          {t(
            "テスト環境です。実際の請求・停止・削除は行いません。",
            "Test only. No charge, suspension or deletion.",
          )}
        </p>
      )}
      {error && (
        <p role="alert">
          {t(
            "反映できませんでした。利用状況を再確認してください。",
            "Could not apply. Check your usage again.",
          )}
        </p>
      )}
      <footer>
        <button disabled={busy} onClick={close}>
          {checkout
            ? t("プラン比較に戻る", "Back to plans")
            : t("キャンセル", "Cancel")}
        </button>
        <button
          className={checkout ? styles.upgrade : styles.primary}
          disabled={busy || !valid}
          onClick={() => void save()}
        >
          {to === null ? (
            t("予約を取り消す", "Undo change")
          ) : down ? (
            t("フリーへの変更を予約", "Schedule downgrade")
          ) : checkout ? (
            <>
              {t("Stripe で支払いに進む", "Continue to Stripe")}
              <ArrowUpRight size={14} aria-hidden="true" />
            </>
          ) : (
            t("変更を確定", "Confirm")
          )}
        </button>
      </footer>
      {checkout && (
        <p className={styles.secure}>
          <LockKeyhole size={13} aria-hidden="true" />
          {t("Stripe アカウントは不要です。", "No Stripe account required.")}
        </p>
      )}
    </dialog>
  );
}

export function Subscription({
  ja,
  security = false,
  comparing = false,
  navigate,
}: {
  ja: boolean;
  security?: boolean;
  comparing?: boolean;
  navigate: (url: string) => void;
}) {
  const t = (jp: string, en: string) => (ja ? jp : en);
  const [a, set] = useState<Account>();
  const [target, select] = useState<Plan | null>();
  const [backup, save] = useState<string>();
  const [failure, fail] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void request(Account, "/api/account")
      .then(set)
      .catch(() => fail(true));
  }, []);
  async function enroll(account: Account) {
    setBusy(true);
    fail(false);
    try {
      const result = await passkey(account.passkey ? "disable" : "enable");
      set({ ...account, passkey: !account.passkey });
      if (result.backup) save(result.backup);
    } catch {
      fail(true);
    } finally {
      setBusy(false);
    }
  }
  if (!a) {
    const message = (
      <p>
        {failure
          ? t(
              "アカウントを取得できませんでした。",
              "Could not load your account.",
            )
          : t("読み込み中…", "Loading…")}
      </p>
    );
    return comparing ? (
      <AuthCard wide backToPlan locale={ja ? "ja" : "en"} site="">
        {message}
      </AuthCard>
    ) : (
      message
    );
  }
  const limit = a.limits;
  const locale = ja ? "ja" : "en";
  if (security)
    return (
      <>
        <section className={general.group}>
          <h3 className={general.groupHeading}>
            {text(locale, "hostedPlan.account")}
          </h3>
          <div className={general.card}>
            <div className={general.settingRow}>
              <span className={general.rowTitle}>
                {text(locale, "hostedAuth.contact")}
              </span>
              <span className={styles.email}>{a.email}</span>
            </div>
            <div className={styles.divided}>
              <span className={general.rowTitle}>
                {t("現在のプラン", "Your plan")}
              </span>
              <div className={styles.actions}>
                <strong className={styles.badge}>{label(a.plan, ja)}</strong>
                <Button
                  size="sm"
                  onClick={() => navigate("/settings?tab=plan")}
                >
                  {text(locale, "hostedPlan.view")}{" "}
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>
        </section>
        <section className={general.group}>
          <h3 className={general.groupHeading}>
            {text(locale, "hostedPlan.security")}
          </h3>
          <div className={general.card}>
            {backup ? (
              <div className={styles.backup}>
                <Backup ja={ja} code={backup} done={() => save(undefined)} />
              </div>
            ) : (
              <div className={general.settingRow}>
                <div className={general.settingCopy}>
                  <h3 className={general.rowTitle}>
                    {t("パスキー", "Passkey")} ·{" "}
                    {a.passkey ? t("有効", "On") : t("任意", "Optional")}
                  </h3>
                  <p className={general.rowDesc}>
                    {t(
                      "登録すると、新しい端末でのログイン時に顔認証・指紋認証・PINで確認します。",
                      "Verify new devices with your face, fingerprint or PIN.",
                    )}
                  </p>
                </div>
                <Button
                  size="sm"
                  icon={<Fingerprint size={15} />}
                  disabled={busy}
                  onClick={() => void enroll(a)}
                >
                  {a.passkey
                    ? t("追加認証を解除", "Disable passkey")
                    : t("パスキーを登録", "Register a passkey")}
                </Button>
                {failure && (
                  <p role="alert">
                    {t(
                      "本人確認が完了しませんでした。",
                      "Could not verify identity.",
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
        {a.provider && (
          <Withdrawal ja={ja} provider={a.provider} navigate={navigate} />
        )}
      </>
    );
  const copy = (key: string) => text(locale, "hostedPlan." + key);
  const free = a.plan === "free";
  const canChange =
    a.test || (a.billing && !a.stale && !a.processing && !a.paymentAction);
  const offer = free && canChange && !a.pending;
  const customer =
    !!a.billing && (!free || !!a.paymentAction || !!a.hasCustomer);
  const change = target !== undefined && (
    <Change
      account={a}
      to={target}
      ja={ja}
      close={() => select(undefined)}
      exportData={() => navigate("/settings?tab=data")}
      apply={async (keep) => {
        const updated = await request(Account, "/api/account", {
          from: a.plan,
          to: target,
          confirmed: true,
          keep,
        });
        if (updated.url) window.location.assign(updated.url);
        else if (comparing) navigate("/settings?tab=plan");
        else set(updated);
        select(undefined);
      }}
    />
  );
  if (comparing) {
    const back = () => navigate("/settings?tab=plan");
    return (
      <>
        <AuthCard wide backToPlan locale={locale} site="">
          {offer ? (
            <PlanOffer
              ja={ja}
              available
              changing
              busy={busy || target !== undefined}
              back={back}
              submit={(plan) => {
                if (plan !== "free") select(plan);
              }}
            />
          ) : (
            <>
              <p>
                {t(
                  "現在はプランを変更できません。",
                  "Plan changes are currently unavailable.",
                )}
              </p>
              <button onClick={back}>{text(locale, "guide.plan")}</button>
            </>
          )}
        </AuthCard>
        {change}
      </>
    );
  }
  const activeConnections = a.connections.filter((c) => !c.paused);
  const pending = activeConnections.filter((c) => c.ready === false).length;
  const available = activeConnections.some((c) => c.ready);
  function portal() {
    setBusy(true);
    fail(false);
    void request(z.object({ url: z.string() }), "/api/account", {
      portal: true,
    })
      .then((r) => window.location.assign(r.url))
      .catch(() => fail(true))
      .finally(() => setBusy(false));
  }
  return (
    <div className={styles.layout}>
      <section className={general.group}>
        <h3 className={general.groupHeading}>
          {t("現在のプラン", "Your plan")}
        </h3>
        <div className={styles.hero} data-free={free}>
          <div className={styles.head}>
            <div>
              <div className={styles.planName}>
                {!free && <Sparkles size={19} aria-hidden="true" />}
                <h2>{free ? "Free" : "Standard"}</h2>
                <span className={styles.period}>
                  {copy(free ? "free" : a.plan)}
                </span>
              </div>
              {free && !a.paymentAction && !a.processing && (
                <p>{copy("cardOptional")}</p>
              )}
            </div>
            {offer && (
              <button
                className={styles.upgrade}
                onClick={() => navigate("/settings?tab=compare")}
              >
                {t("プランを比較する", "Compare plans")}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
            {!free &&
              !a.stale &&
              !a.processing &&
              !a.paymentAction &&
              (a.pending ? (
                <span className={styles.status}>{copy("scheduled")}</span>
              ) : (
                <b>
                  {a.plan === "month" ? "US$7" : "US$70"}{" "}
                  {copy(a.plan === "month" ? "perMonth" : "perYear")}
                </b>
              ))}
          </div>
          {!free && !a.stale && !a.processing && !a.paymentAction && (
            <div className={styles.head}>
              <div>
                <p>{copy(a.pending ? "effective" : "renewal")}</p>
                <b>
                  {a.pending
                    ? date(a.pending.at, ja)
                    : a.renewal
                      ? date(a.renewal, ja)
                      : "—"}
                </b>
              </div>
              <div className={styles.amount}>
                <p>{copy(a.pending?.plan === "free" ? "after" : "amount")}</p>
                <strong>
                  {a.pending?.plan === "free"
                    ? "Free"
                    : (a.pending?.plan ?? a.plan) === "year"
                      ? "US$70"
                      : "US$7"}
                </strong>
              </div>
            </div>
          )}
          {!free && canChange && !a.pending && (
            <div className={styles.actions}>
              <Button
                size="sm"
                onClick={() => select(a.plan === "month" ? "year" : "month")}
              >
                {copy(a.plan === "month" ? "toYear" : "toMonth")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => select("free")}>
                {t("フリーに変更", "Switch to Free")}
              </Button>
            </div>
          )}
        </div>
        <div className={styles.current}>
          {a.test && (
            <p>{t("テスト契約 · 請求なし", "Test subscription · No charge")}</p>
          )}
          {failure && (
            <p role="alert">
              {t(
                "操作できませんでした。再度お試しください。",
                "Please try again.",
              )}
            </p>
          )}
          {a.stale && (
            <p role="alert">
              {t(
                "契約情報を更新できませんでした。再読み込みしてください。",
                "Could not refresh your plan. Reload to retry.",
              )}
            </p>
          )}
          {a.paymentAction && (
            <p role="alert">
              {t(
                "お支払い方法を確認してください。",
                "Check your payment method.",
              )}
            </p>
          )}
          {a.processing && (
            <p>
              {t("決済状況を確認中です。", "Waiting for payment confirmation.")}
            </p>
          )}
          {a.pending ? (
            <div className={styles.actions}>
              <span>
                {date(a.pending.at, ja)} → {label(a.pending.plan, ja)}
              </span>
              {(a.test || (a.billing && !a.stale)) && (
                <Button size="sm" onClick={() => select(null)}>
                  {t("変更予約を取り消す", "Undo change")}
                </Button>
              )}
            </div>
          ) : (
            !canChange &&
            !a.billing && (
              <p>
                {t(
                  "プラン変更とお支払い管理は準備中です。",
                  "Billing and plan changes are not available yet.",
                )}
              </p>
            )
          )}
        </div>
      </section>
      {!a.test && customer && (
        <Payments
          ja={ja}
          busy={busy}
          free={free}
          portal={portal}
          recovery={!!a.paymentAction}
        />
      )}
      <section className={general.group}>
        <h3 className={general.groupHeading}>{t("利用状況", "Usage")}</h3>
        <div className={general.card}>
          {(
            [
              [t("エージェント", "Agents"), a.agents.length, limit.agents],
              [
                t("専用アドレス", "Dedicated addresses"),
                a.addresses.length,
                limit.addresses,
              ],
              [
                text(ja ? "ja" : "en", "hostedPlan.gmail"),
                a.connections.length,
                limit.personal_connections,
                true,
              ],
              [
                t("今月の送信", "Sends this month"),
                a.sends,
                limit.monthly_dedicated_sends,
              ],
            ] as const
          ).map(([name, n, max, gmail]) => (
            <div className={styles.usage} key={name}>
              {gmail ? (
                <button
                  className={styles.connection}
                  onClick={() => navigate("/settings?tab=connections")}
                >
                  {name}
                  {pending > 0 ? (
                    <span className={styles.pending}>
                      <Clock3 size={12} aria-hidden="true" />
                      {a.connections.length > 1
                        ? t(pending + "件が設定途中", pending + " pending")
                        : t("設定途中", "Setup pending")}
                    </span>
                  ) : available ? (
                    <span className={styles.status}>
                      <CircleCheck size={12} aria-hidden="true" />
                      {t("利用可能", "Ready")}
                    </span>
                  ) : null}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              ) : (
                <span>{name}</span>
              )}
              {max !== null && max > 0 && (
                <progress
                  aria-label={name}
                  max={max}
                  value={Math.min(n, max)}
                />
              )}
              <span className={styles.count}>
                <strong>{n}</strong> /{" "}
                {max?.toLocaleString(locale) ?? copy("unlimited")}
              </span>
            </div>
          ))}
          <p className={styles.note}>
            {text(locale, "hostedPlan.retention", {
              days: limit.retention_days,
            })}
          </p>
          {limit.addresses === null && (
            <p className={styles.note}>
              {t("専用アドレスは1体あたり", "Addresses per agent · ")}
              {limit.addresses_per_agent}
              {ja && "件まで。"}
            </p>
          )}
        </div>
      </section>
      {groups.flatMap((group) =>
        a[group]
          .filter((item) => item.paused)
          .map((item) => (
            <div key={item.id} className={styles.row}>
              <span>
                {item.label} · {t("プラン上限で停止", "Paused by plan")}
              </span>
              {a.plan !== "free" && (
                <button
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    fail(false);
                    void request(Account, "/api/account", { resume: item.id })
                      .then(set)
                      .catch(() => fail(true))
                      .finally(() => setBusy(false));
                  }}
                >
                  {t("再開する", "Resume")}
                </button>
              )}
            </div>
          )),
      )}
      {change}
    </div>
  );
}
