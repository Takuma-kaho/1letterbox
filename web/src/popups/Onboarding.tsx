import envelope from "./onboarding.svg?no-inline";
import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  ChevronRight,
  CircleHelp,
  CirclePlay,
  Copy,
  Link2,
  Mail,
  Plug,
  Search,
  X,
} from "lucide-react";
import type {
  AgentSummary,
  ScreenAddress,
} from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { ErrorMessage } from "../components/ErrorMessage";
import { ModalShell } from "../components/ModalShell";
import { msg, t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import s from "./Onboarding.module.css";

type Action = () => void;
export function GuideFrame({
  title,
  onBack,
  onHelp,
  onClose,
  children,
  footer,
}: {
  title: string;
  onBack?: Action | undefined;
  onHelp?: Action | undefined;
  onClose: Action;
  children: ReactNode;
  footer: ReactNode;
}) {
  const { locale } = useApp();
  return (
    <ModalShell
      open
      size="command"
      ariaLabel={title}
      dialogClassName={s.dialog}
      onClose={onClose}
    >
      <header data-setup-dialog className={s.bar}>
        {onBack ? (
          <Button
            size="sm"
            variant="ghost"
            ariaLabel={t(locale, "common.prev")}
            onClick={onBack}
          >
            <ArrowLeft size={16} />
          </Button>
        ) : (
          <img width="24" height="24" src="/logo.png" alt="" />
        )}
        <strong>{title}</strong>
        {onHelp && (
          <Button
            variant="ghost"
            size="sm"
            ariaLabel={t(locale, "guide.help")}
            onClick={onHelp}
          >
            <CircleHelp size={16} />
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={onClose}
          ariaLabel={t(locale, "common.close")}
        >
          <X size={16} />
        </Button>
      </header>
      <div className={s.body}>{children}</div>
      <footer className={s.footer}>{footer}</footer>
    </ModalShell>
  );
}

function seen(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function GettingStarted({
  visible,
  requested,
  onClose,
  onHelp,
  onRegister,
}: {
  visible: boolean;
  requested: boolean;
  onClose: Action;
  onHelp: Action;
  onRegister: Action;
}) {
  const { summary } = useApp();
  const setup = summary?.setup;
  if (!visible || !summary || (!requested && !setup?.firstAgent)) return null;
  const key = "1lb:guide:" + String(setup?.accountCreatedAt);
  if (!requested && seen(key)) return null;
  function dismiss() {
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* Storage is optional. */
    }
    onClose();
  }
  return (
    <Checklist
      key={key}
      agents={summary.agents.filter((a) => a.status === "active")}
      onClose={dismiss}
      onHelp={onHelp}
      onRegister={onRegister}
    />
  );
}

type Mailbox = Pick<ScreenAddress, "address_id" | "address">;
function Checklist({
  agents,
  onClose,
  onHelp,
  onRegister,
}: {
  agents: AgentSummary[];
  onClose: Action;
  onHelp: Action;
  onRegister: Action;
}) {
  const { api, locale, navigate, refreshSummary, showToast } = useApp();
  const [choice, setChoice] = useState("");
  const agent = agents.find((a) => a.agent_id === choice) ?? agents[0];
  const id = agent?.agent_id;
  const addressCount = agent?.address_count;
  const [mailbox, setMailbox] = useState<Mailbox | null | undefined>(undefined);
  const [received, setReceived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const g = (key: string) => t(locale, "guide." + key);
  useEffect(() => {
    setMailbox(undefined);
    setReceived(false);
    setError("");
    if (!id) return;
    let active = true;
    void api
      .call("list_addresses", { agent_id: id, include_personal: false })
      .then((out) => {
        if (!active) return;
        if (
          out.kind === "result" &&
          out.result.status === "ok" &&
          out.result.data
        ) {
          setMailbox(
            out.result.data.addresses.find(
              (a) => a.owner_agent_id === id && a.status === "active",
            ) ?? null,
          );
        } else setError(msg(locale, "E02"));
      });
    return () => {
      active = false;
    };
  }, [api, id, locale, retry, addressCount]);
  useEffect(() => {
    if (!mailbox || received) return;
    let active = true;
    const check = async () => {
      const out = await api.call("list_all_mails", {
        address_id: mailbox.address_id,
        tab: "inbox",
        limit: 1,
      });
      if (!active) return;
      if (
        out.kind === "result" &&
        out.result.status === "ok" &&
        out.result.data
      ) {
        setError("");
        setReceived(
          out.result.data.mails.some(
            (mail) =>
              mail.direction === "received" &&
              mail.address_id === mailbox.address_id,
          ),
        );
      } else setError(msg(locale, "E02"));
    };
    void check();
    const timer = window.setInterval(() => {
      if (!document.hidden) void check();
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [api, mailbox, received, locale]);
  async function issue() {
    if (!id || busy || mailbox !== null) return;
    setBusy(true);
    setError("");
    const out = await api.call("create_agent_address", { agent_id: id });
    if (
      out.kind === "result" &&
      out.result.status === "ok" &&
      out.result.data
    ) {
      setMailbox(out.result.data);
      void refreshSummary();
    } else {
      setError(
        out.kind === "result" && out.result.status === "address_limit"
          ? t(locale, "agent.address.limit")
          : msg(locale, "E02"),
      );
      setMailbox(undefined);
    }
    setBusy(false);
  }
  async function copy() {
    if (!mailbox) return;
    try {
      await navigator.clipboard.writeText(mailbox.address);
      showToast({ message: t(locale, "common.copied") });
    } catch {
      showToast({ message: g("manual"), tone: "danger" });
    }
  }
  const stage = !agent ? 0 : !mailbox ? 1 : received ? 3 : 2;
  return (
    <GuideFrame
      title={g("start")}
      onClose={onClose}
      onHelp={onHelp}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onHelp}>
            {g("help")} <ChevronRight size={14} />
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {stage === 3 ? t(locale, "nav.home") : g("later")}
          </Button>
        </>
      }
    >
      <section className={s.hero}>
        <img src={envelope} alt="" />
        <h2>{stage === 3 ? g("ready") : g("title")}</h2>
        <p>{stage === 3 ? mailbox?.address : g("intro")}</p>
        <div className={s.row}>
          <progress max={3} value={stage} aria-label={g("start")} />
          <small>{stage} / 3</small>
        </div>
      </section>
      {agents.length > 1 && (
        <select
          className={s.field}
          aria-label={t(locale, "register.name")}
          value={id}
          disabled={busy}
          onChange={(e) => {
            setMailbox(undefined);
            setReceived(false);
            setChoice(e.target.value);
          }}
        >
          {agents.map((a) => (
            <option key={a.agent_id} value={a.agent_id}>
              {a.name}
            </option>
          ))}
        </select>
      )}
      {[g("agent"), t(locale, "agent.address.issue"), g("receive")].map(
        (title, i) => (
          <div
            key={title}
            className={s.line}
            aria-current={i === stage ? "step" : undefined}
          >
            <span className={s.number} data-done={i < stage}>
              {i < stage ? <Check size={14} /> : i + 1}
            </span>
            <div className={s.grow}>
              <strong>{title}</strong>
              {i === stage && <p>{[g("apps"), g("noGmail"), g("test")][i]}</p>}
              {i === 0 && agent && <p>{agent.name}</p>}
              {i === 1 && mailbox && <code>{mailbox.address}</code>}
            </div>
            {i === 0 && !agent && (
              <Button size="sm" variant="primary" onClick={onRegister}>
                {g("choose")}
                <ArrowRight size={14} />
              </Button>
            )}
            {i === 1 &&
              agent &&
              !mailbox &&
              (mailbox === undefined && error ? (
                <Button size="sm" onClick={() => setRetry((r) => r + 1)}>
                  {t(locale, "common.retry")}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={busy || mailbox === undefined}
                  onClick={() => void issue()}
                >
                  {g("issue")}
                </Button>
              ))}
            {i === 1 && mailbox && (
              <Button
                size="sm"
                onClick={() => void copy()}
                icon={<Copy size={13} />}
              >
                {t(locale, "common.copy")}
              </Button>
            )}
            {i === 2 && mailbox && (
              <Button
                size="sm"
                variant={received ? "primary" : "secondary"}
                onClick={() => {
                  onClose();
                  navigate("/mail?tab=inbox&address=" + mailbox.address_id);
                }}
              >
                {t(locale, "nav.mail")}
                <ArrowRight size={14} />
              </Button>
            )}
          </div>
        ),
      )}
      {error && <ErrorMessage message={error} />}
      <div className={s.line}>
        <Bell size={17} />
        <div className={s.grow}>
          {g("notifications")} <small>{g("optional")}</small>
        </div>
        <Button
          size="sm"
          onClick={() => {
            onClose();
            navigate("/settings?tab=notifications");
          }}
        >
          {t(locale, "nav.settings")}
        </Button>
      </div>
    </GuideFrame>
  );
}

export function HelpCenter({
  connection,
  onClose,
  onStart,
  onRegister,
}: {
  connection: boolean;
  onClose: Action;
  onStart: Action;
  onRegister: Action;
}) {
  const { locale, navigate } = useApp();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<number | null>(connection ? 0 : null);
  const g = (key: string) => t(locale, "guide." + key);
  const open = (tab: string) => {
    onClose();
    navigate("/settings?tab=" + tab);
  };
  const articles = [
    {
      icon: Plug,
      title: g("agent"),
      text: g("agentHelp"),
      label: g("choose"),
      action: onRegister,
    },
    {
      icon: Mail,
      title: t(locale, "agent.address.issue"),
      text: g("addressHelp"),
      label: g("start"),
      action: onStart,
    },
    {
      icon: Link2,
      title: g("gmail"),
      text: g("gmailHelp"),
      label: t(locale, "connections.open"),
      action: () => open("connections"),
    },
    {
      icon: Bell,
      title: g("notifications"),
      text: g("noticeHelp"),
      label: t(locale, "settings.section.notifications"),
      action: () => open("notifications"),
    },
  ];
  const current = index === null ? undefined : articles[index];
  const results = articles.filter((a) =>
    (a.title + " " + a.text).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <GuideFrame
      title={g("help")}
      onBack={current ? () => setIndex(null) : undefined}
      onClose={onClose}
      footer={
        <Button
          variant="ghost"
          size="sm"
          icon={<CirclePlay size={15} />}
          onClick={onStart}
        >
          {g("start")}
        </Button>
      }
    >
      {current ? (
        <article className={s.stack}>
          <current.icon size={22} />
          <h2>{current.title}</h2>
          <p>{current.text}</p>
          <div>
            <Button variant="primary" onClick={current.action}>
              {current.label}
              <ArrowRight size={15} />
            </Button>
          </div>
        </article>
      ) : (
        <>
          <label className={s.field}>
            <Search size={16} />
            <input
              type="search"
              value={query}
              placeholder={g("search")}
              aria-label={g("search")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className={s.results}>
            {results.map((a) => (
              <button
                key={a.title}
                type="button"
                className={s.item}
                onClick={() => setIndex(articles.indexOf(a))}
              >
                <a.icon size={16} />
                <span className={s.grow}>{a.title}</span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
          {!results.length && <p>{t(locale, "search.empty")}</p>}
        </>
      )}
    </GuideFrame>
  );
}
