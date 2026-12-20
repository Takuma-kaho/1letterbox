import { planRate, planPrice } from "./prices";
import { Button } from "../components/Button";
import { t, type Locale } from "../lib/i18n";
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
function label(plan: Plan, locale: Locale) {
  if (plan === "free") return "Free";
  return "Standard · " + planRate(locale, plan === "year");
}
function date(stamp: number, locale: Locale) {
  return new Date(stamp).toLocaleDateString(locale, {
    dateStyle: "long",
  });
}
function Change({
  account: a,
  to,
  locale,
  close,
  apply,
  exportData,
}: {
  account: Account;
  to: Plan | null;
  locale: Locale;
  close: () => void;
  apply: (keep?: Keep) => Promise<void>;
  exportData: () => void;
}) {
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
  const price = planPrice(locale, to === "year");
  const down = to === "free";
  const valid =
    !down ||
    (confirmed &&
      groups.every((k) => keep[k].length === Math.min(a[k].length, caps[k])));
  const names = {
    agents: t(locale, "search.tab.agents"),
    addresses: t(locale, "agent.address.dedicated"),
    connections: t(locale, "hostedPlan.gmail"),
  };
  const heading = down
    ? t(locale, "hostedAccount.confirmFree")
    : to === null
      ? t(locale, "hostedAccount.confirmUndo")
      : t(locale, "hostedAccount.confirmChange");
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
              <dt>{t(locale, "hostedPlan.after")}</dt>
              <dd>Standard · {t(locale, "hostedPlan." + to)}</dd>
            </div>
            <div>
              <dt>{t(locale, "hostedAccount.today")}</dt>
              <dd>
                {price}
                {t(locale, "hostedAccount.tax")}
              </dd>
            </div>
            <div>
              <dt>{t(locale, "hostedAccount.estimate")}</dt>
              <dd>{date(nextCycle(start, to === "year", start), locale)}</dd>
            </div>
          </dl>
          <p>
            {t(locale, "hostedAccount.renewalHint", {
              rate: planRate(locale, to === "year"),
            })}
          </p>
        </>
      ) : (
        <>
          <p>
            {label(a.plan, locale)} {to && " → " + label(to, locale)}
          </p>
          <strong>
            {to === null
              ? t(locale, "hostedAccount.keep")
              : a.renewal
                ? t(locale, "hostedAccount.scheduled", {
                    date: date(a.renewal, locale),
                  })
                : a.billing
                  ? t(locale, "hostedPlan.registration")
                  : t(locale, "hostedAccount.now")}
          </strong>
        </>
      )}
      {down && (
        <>
          <div className={styles.warning}>
            <strong>
              <TriangleAlert size={16} />
              {t(locale, "hostedAccount.paused")}
            </strong>
            <p>{t(locale, "hostedAccount.pausedHint")}</p>
            <p>{t(locale, "hostedAccount.sendLimit")}</p>
            <p>{t(locale, "hostedAccount.retentionWarning")}</p>
            <button onClick={exportData}>
              {t(locale, "hostedAccount.export")}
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
            {t(locale, "hostedAccount.acknowledge")}
          </label>
        </>
      )}
      {a.test && <p>{t(locale, "hostedAccount.testHint")}</p>}
      {error && <p role="alert">{t(locale, "hostedAccount.failedChange")}</p>}
      <footer>
        <button disabled={busy} onClick={close}>
          {checkout
            ? t(locale, "hostedAccount.backPlans")
            : t(locale, "common.cancel")}
        </button>
        <button
          className={checkout ? styles.upgrade : styles.primary}
          disabled={busy || !valid}
          onClick={() => void save()}
        >
          {to === null ? (
            t(locale, "hostedAccount.undo")
          ) : down ? (
            t(locale, "hostedAccount.scheduleFree")
          ) : checkout ? (
            <>
              {t(locale, "hostedAccount.pay")}
              <ArrowUpRight size={14} aria-hidden="true" />
            </>
          ) : (
            t(locale, "hostedAccount.confirm")
          )}
        </button>
      </footer>
      {checkout && (
        <p className={styles.secure}>
          <LockKeyhole size={13} aria-hidden="true" />
          {t(locale, "hostedAccount.noAccount")}
        </p>
      )}
    </dialog>
  );
}

export function Subscription({
  locale,
  security = false,
  comparing = false,
  navigate,
}: {
  locale: Locale;
  security?: boolean;
  comparing?: boolean;
  navigate: (url: string) => void;
}) {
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
          ? t(locale, "hostedAccount.loadError")
          : t(locale, "common.loading")}
      </p>
    );
    return comparing ? (
      <AuthCard wide backToPlan locale={locale} site="">
        {message}
      </AuthCard>
    ) : (
      message
    );
  }
  const limit = a.limits;
  if (security)
    return (
      <>
        <section className={general.group}>
          <h3 className={general.groupHeading}>
            {t(locale, "hostedPlan.account")}
          </h3>
          <div className={general.card}>
            <div className={general.settingRow}>
              <span className={general.rowTitle}>
                {t(locale, "hostedAuth.contact")}
              </span>
              <span className={styles.email}>{a.email}</span>
            </div>
            <div className={styles.divided}>
              <span className={general.rowTitle}>
                {t(locale, "hostedAccount.current")}
              </span>
              <div className={styles.actions}>
                <strong className={styles.badge}>
                  {label(a.plan, locale)}
                </strong>
                <Button
                  size="sm"
                  onClick={() => navigate("/settings?tab=plan")}
                >
                  {t(locale, "hostedPlan.view")}{" "}
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>
        </section>
        <section className={general.group}>
          <h3 className={general.groupHeading}>
            {t(locale, "hostedPlan.security")}
          </h3>
          <div className={general.card}>
            {backup ? (
              <div className={styles.backup}>
                <Backup
                  locale={locale}
                  code={backup}
                  done={() => save(undefined)}
                />
              </div>
            ) : (
              <div className={general.settingRow}>
                <div className={general.settingCopy}>
                  <h3 className={general.rowTitle}>
                    {t(locale, "hostedAccount.passkey")} ·{" "}
                    {a.passkey
                      ? t(locale, "hostedAccount.enabled")
                      : t(locale, "guide.optional")}
                  </h3>
                  <p className={general.rowDesc}>
                    {t(locale, "hostedAccount.deviceHint")}
                  </p>
                </div>
                <Button
                  size="sm"
                  icon={<Fingerprint size={15} />}
                  disabled={busy}
                  onClick={() => void enroll(a)}
                >
                  {a.passkey
                    ? t(locale, "hostedAccount.disable")
                    : t(locale, "hostedAccount.enable")}
                </Button>
                {failure && (
                  <p role="alert">{t(locale, "hostedAccount.identityError")}</p>
                )}
              </div>
            )}
          </div>
        </section>
        {a.provider && (
          <Withdrawal
            locale={locale}
            provider={a.provider}
            navigate={navigate}
          />
        )}
      </>
    );
  const copy = (key: string) => t(locale, "hostedPlan." + key);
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
      locale={locale}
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
              locale={locale}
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
              <p>{t(locale, "hostedAccount.unavailable")}</p>
              <button onClick={back}>{t(locale, "guide.plan")}</button>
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
          {t(locale, "hostedAccount.current")}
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
                {t(locale, "hostedAccount.compare")}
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
                  {planPrice(locale, a.plan === "year")}{" "}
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
                    ? date(a.pending.at, locale)
                    : a.renewal
                      ? date(a.renewal, locale)
                      : "—"}
                </b>
              </div>
              <div className={styles.amount}>
                <p>{copy(a.pending?.plan === "free" ? "after" : "amount")}</p>
                <strong>
                  {a.pending?.plan === "free"
                    ? "Free"
                    : planPrice(locale, (a.pending?.plan ?? a.plan) === "year")}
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
                {t(locale, "hostedAccount.free")}
              </Button>
            </div>
          )}
        </div>
        <div className={styles.current}>
          {a.test && <p>{t(locale, "hostedAccount.test")}</p>}
          {failure && <p role="alert">{t(locale, "hostedAccount.retry")}</p>}
          {a.stale && <p role="alert">{t(locale, "hostedAccount.refresh")}</p>}
          {a.paymentAction && (
            <p role="alert">{t(locale, "hostedAccount.checkMethod")}</p>
          )}
          {a.processing && <p>{t(locale, "hostedAccount.waiting")}</p>}
          {a.pending ? (
            <div className={styles.actions}>
              <span>
                {date(a.pending.at, locale)} → {label(a.pending.plan, locale)}
              </span>
              {(a.test || (a.billing && !a.stale)) && (
                <Button size="sm" onClick={() => select(null)}>
                  {t(locale, "hostedAccount.cancelScheduled")}
                </Button>
              )}
            </div>
          ) : (
            !canChange &&
            !a.billing && <p>{t(locale, "hostedAccount.notReady")}</p>
          )}
        </div>
      </section>
      {!a.test && customer && (
        <Payments
          locale={locale}
          busy={busy}
          free={free}
          portal={portal}
          recovery={!!a.paymentAction}
        />
      )}
      <section className={general.group}>
        <h3 className={general.groupHeading}>
          {t(locale, "hostedAccount.usage")}
        </h3>
        <div className={general.card}>
          {(
            [
              [t(locale, "search.tab.agents"), a.agents.length, limit.agents],
              [
                t(locale, "agent.address.dedicated"),
                a.addresses.length,
                limit.addresses,
              ],
              [
                t(locale, "hostedPlan.gmail"),
                a.connections.length,
                limit.personal_connections,
                true,
              ],
              [
                t(locale, "hostedAccount.sends"),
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
                        ? t(locale, "hostedAccount.pendingCount", {
                            count: pending,
                          })
                        : t(locale, "hostedAccount.pending")}
                    </span>
                  ) : available ? (
                    <span className={styles.status}>
                      <CircleCheck size={12} aria-hidden="true" />
                      {t(locale, "hostedAccount.ready")}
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
            {t(locale, "hostedPlan.retention", {
              days: limit.retention_days,
            })}
          </p>
          {limit.addresses === null && (
            <p className={styles.note}>
              {t(locale, "hostedAccount.perAgent", {
                count: limit.addresses_per_agent,
              })}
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
                {item.label} · {t(locale, "hostedAccount.pausedPlan")}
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
                  {t(locale, "common.resume")}
                </button>
              )}
            </div>
          )),
      )}
      {change}
    </div>
  );
}
