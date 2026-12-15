import { Withdrawal } from "./Withdrawal";
import { useEffect, useState, useRef } from "react";
import { z } from "zod";
import { TriangleAlert, Fingerprint, ChevronRight } from "lucide-react";
import { Plan } from "../../../src/shared/contract";
import { HostedLimits } from "../../../src/shared/limits";
import { passkey, request } from "./client";
import { Backup } from "./Join";
import styles from "./Subscription.module.css";

const Items = z.array(
  z.object({
    id: z.string(),
    label: z.string(),
    paused: z.boolean().optional(),
  }),
);
const Account = z.object({
  plan: Plan,
  provider: z.enum(["github", "google"]).optional(),
  email: z.string(),
  test: z.boolean(),
  billing: z.boolean().optional(),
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
      ? "Standard · 月払い ¥980"
      : "Standard · ¥980/month"
    : ja
      ? "Standard · 年払い ¥9,800"
      : "Standard · ¥9,800/year";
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
  const down = to === "free";
  const valid =
    !down ||
    (confirmed &&
      groups.every((k) => keep[k].length === Math.min(a[k].length, caps[k])));
  const names = {
    agents: t("エージェント", "Agents"),
    addresses: t("専用アドレス", "Dedicated addresses"),
    connections: t("外部メール", "Mailboxes"),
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
      <p>
        {label(a.plan, ja)} {to && " → " + label(to, ja)}
      </p>
      <strong>
        {to === null
          ? t("現在の契約を継続します。", "Keep your current plan.")
          : a.renewal
            ? t("変更予定日　", "Scheduled for ") + date(a.renewal, ja)
            : a.billing
              ? t("Stripeでの支払い完了後に変更", "After payment on Stripe")
              : t("今すぐ変更", "Effective now")}
      </strong>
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
      <p>
        {t(
          "テスト環境です。実際の請求・停止・削除は行いません。",
          "Test only. No charge, suspension or deletion.",
        )}
      </p>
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
          {t("キャンセル", "Cancel")}
        </button>
        <button
          className={styles.primary}
          disabled={busy || !valid}
          onClick={() => void save()}
        >
          {to === null
            ? t("予約を取り消す", "Undo change")
            : down
              ? t("フリーへの変更を予約", "Schedule downgrade")
              : t("変更を確定", "Confirm")}
        </button>
      </footer>
    </dialog>
  );
}

export function Subscription({
  ja,
  security = false,
  navigate,
}: {
  ja: boolean;
  security?: boolean;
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
  if (!a)
    return (
      <p>
        {failure
          ? t(
              "アカウントを取得できませんでした。",
              "Could not load your account.",
            )
          : t("読み込み中…", "Loading…")}
      </p>
    );
  const limit = a.limits;
  if (security)
    return (
      <section className={styles.box}>
        <button
          className={styles.row}
          onClick={() => navigate("/settings?tab=plan")}
        >
          <strong>{label(a.plan, ja)}</strong>
          <ChevronRight size={15} />
        </button>
        <div className={styles.row}>{a.email}</div>
        {backup ? (
          <Backup ja={ja} code={backup} done={() => save(undefined)} />
        ) : (
          <>
            <h3>
              <Fingerprint size={16} />
              {t("パスキー", "Passkey")} ·{" "}
              {a.passkey ? t("有効", "On") : t("任意", "Optional")}
            </h3>
            <p>
              {t(
                "登録すると、新しい端末でのログイン時に顔認証・指紋認証・PINで確認します。",
                "Verify new devices with your face, fingerprint or PIN.",
              )}
            </p>
            <button disabled={busy} onClick={() => void enroll(a)}>
              {a.passkey
                ? t("追加認証を解除", "Disable passkey")
                : t("パスキーを登録", "Register a passkey")}
            </button>
            {failure && (
              <p role="alert">
                {t(
                  "本人確認が完了しませんでした。",
                  "Could not verify identity.",
                )}
              </p>
            )}
          </>
        )}
        {a.provider && (
          <Withdrawal ja={ja} provider={a.provider} navigate={navigate} />
        )}
      </section>
    );
  return (
    <div className={styles.layout}>
      <section className={styles.box}>
        <h3>{t("現在のプラン", "Your plan")}</h3>
        <h2>{label(a.plan, ja)}</h2>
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
        {a.billing && (a.plan !== "free" || a.paymentAction) && (
          <button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              fail(false);
              void request(z.object({ url: z.string() }), "/api/account", {
                portal: true,
              })
                .then((r) => window.location.assign(r.url))
                .catch(() => fail(true))
                .finally(() => setBusy(false));
            }}
          >
            {t("Stripeでお支払いを管理", "Manage billing on Stripe")}
          </button>
        )}
        {a.renewal && !a.pending && (
          <p>
            {t("次回更新日　", "Renews ")}
            {date(a.renewal, ja)}
          </p>
        )}
        {a.pending ? (
          <>
            <p>
              {date(a.pending.at, ja)} → {label(a.pending.plan, ja)}
            </p>
            {(a.test || (a.billing && !a.stale)) && (
              <button onClick={() => select(null)}>
                {t("変更予約を取り消す", "Undo change")}
              </button>
            )}
          </>
        ) : a.test ||
          (a.billing && !a.stale && !a.processing && !a.paymentAction) ? (
          <div className={styles.actions}>
            {Plan.options
              .filter((p) => p !== a.plan)
              .map((p) => (
                <button key={p} onClick={() => select(p)}>
                  {p === "free"
                    ? t("フリーに変更", "Switch to Free")
                    : label(p, ja)}
                </button>
              ))}
          </div>
        ) : a.billing ? null : (
          <p>
            {t(
              "プラン変更とお支払い管理は準備中です。",
              "Billing and plan changes are not available yet.",
            )}
          </p>
        )}
      </section>
      <section className={styles.box}>
        <h3>{t("利用状況", "Usage")}</h3>
        {[
          [t("エージェント", "Agents"), a.agents.length, limit.agents],
          [
            t("専用アドレス", "Dedicated addresses"),
            a.addresses.length,
            limit.addresses,
          ],
          [
            t("外部メール", "Mailboxes"),
            a.connections.length,
            limit.personal_connections,
          ],
          [
            t("今月の送信", "Sends this month"),
            a.sends,
            limit.monthly_dedicated_sends,
          ],
        ].map(([name, n, max]) => (
          <div className={styles.row} key={name}>
            {name}
            <strong>
              {n} / {max ?? "∞"}
            </strong>
          </div>
        ))}
        <p>
          {t("専用アドレスは1体あたり", "Addresses per agent · ")}
          {limit.addresses_per_agent}
          {t("件まで。メール保存は最長", " · Retention ")}
          {limit.retention_days}
          {t("日です。", " days.")}
        </p>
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
      {target !== undefined && (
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
            else set(updated);
            select(undefined);
          }}
        />
      )}
    </div>
  );
}
